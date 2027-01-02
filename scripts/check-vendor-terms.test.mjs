import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { checkDowngrades, checkRecords, checkRepository, REGISTER } from './check-vendor-terms.mjs';

const root = resolve(import.meta.dirname, '..');
const all = JSON.parse(readFileSync(resolve(root, REGISTER), 'utf8'));
const serper = all.find(r => r.vendor === 'Serper.dev');
const read = path => readFileSync(resolve(root, path), 'utf8');

test('permission contract rejects each missing field, invalid acceptance, decision and evidence', () => {
  assert.deepEqual(checkRecords(all, read), []);
  for (const key of Object.keys(serper.permission)) {
    const row = structuredClone(serper);
    delete row.permission[key];
    assert.ok(checkRecords([row], read).length, key);
  }
  for (const [key, value] of [['accepted_by', 'someone-else'], ['accepted_on', '2026-02-30'],
    ['decision_ref', 'docs/company/DECISION-QUEUE.md DQ-999999'], ['evidence_path', '../outside.md'],
    ['from', 'Personal Name <support@serper.dev>']]) {
    const row = structuredClone(serper); row.permission[key] = value;
    assert.ok(checkRecords([row], read).length, key);
  }
  const row = structuredClone(serper); delete row.basis;
  assert.ok(checkRecords([row], read).length);
});

test('each settled permission downgrade fails, a documented reopening passes', () => {
  const changes = [rows => rows.splice(0, 1), rows => { rows[0].resale = 'unverified'; },
    rows => { rows[0].resale = 'prohibited'; }, rows => { delete rows[0].permission; },
    rows => { rows[0].permission.accepted_on = '2026-10-29'; },
    rows => { rows[0].permission.accepted_by = 'other'; },
    rows => { rows[0].basis = 'published_terms'; },
    rows => { rows[0].permission.reopen_only_if = ['anything']; },
    ...['condition', 'evidence_path', 'decision_ref', 'from', 'received_on'].map(key =>
      rows => { rows[0].permission[key] = 'quietly changed'; })];
  for (const change of changes) {
    const next = [structuredClone(serper)]; change(next);
    assert.equal(checkDowngrades([serper], next, read).length, 1);
  }
  const later = 'docs/operations/vendor-permissions/later.md';
  const withLater = path => (path === later ? 'New revocation evidence' : read(path));
  const next = structuredClone(serper); next.resale = 'prohibited';
  next.superseded = { decision_ref: 'new recorded decision', reason: serper.permission.reopen_only_if[0], evidence_path: later };
  assert.deepEqual(checkDowngrades([serper], [next], withLater), []);
  next.superseded.reason = 'new opinion';
  assert.equal(checkDowngrades([serper], [next], withLater).length, 1);
  next.superseded.reason = serper.permission.reopen_only_if[0];
  next.superseded.evidence_path = 'missing.md';
  assert.equal(checkDowngrades([serper], [next], withLater).length, 1);
  // Faked reopenings: reused original evidence, the archive README, evidence that
  // already existed at the base, or the original permission dropped.
  for (const path of [serper.permission.evidence_path, 'docs/operations/vendor-permissions/README.md']) {
    next.superseded.evidence_path = path;
    assert.equal(checkDowngrades([serper], [next], read).length, 1, path);
  }
  next.superseded.evidence_path = later;
  assert.equal(checkDowngrades([serper], [next], withLater, () => false).length, 1);
  const dropped = structuredClone(next); delete dropped.permission;
  assert.equal(checkDowngrades([serper], [dropped], withLater).length, 1);
});

// Plant history changes in a throwaway repository inside this checkout. No
// mutations or commits are made to the author's working tree.
function fixture(t) {
  const dir = mkdtempSync(resolve(root, '.vendor-terms-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const put = (path, text) => { mkdirSync(dirname(resolve(dir, path)), { recursive: true }); writeFileSync(resolve(dir, path), text); };
  const save = row => put(REGISTER, JSON.stringify([row]));
  const commit = () => { git('add', '.'); git('commit', '-qm', 'fixture'); };
  git('init', '-q'); git('config', 'user.email', 'fixture@example.invalid'); git('config', 'user.name', 'Fixture');
  put(serper.permission.evidence_path, 'Original written permission');
  put('docs/company/DECISION-QUEUE.md', '**DQ-39** accepted');
  save(serper); commit(); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  return { dir, git, put, save, commit };
}

test('Git merge-base/HEAD detects a planted committed downgrade and accepts supersession', t => {
  const f = fixture(t);
  assert.deepEqual(checkRepository(f.dir).errors, []);
  const row = structuredClone(serper); row.resale = 'prohibited'; delete row.permission; delete row.basis;
  f.save(row); f.commit();
  assert.ok(checkRepository(f.dir).errors.some(e => e.includes('settled written permission changed')));
  row.permission = structuredClone(serper.permission); row.basis = serper.basis;
  row.superseded = { decision_ref: 'docs/company/DECISION-QUEUE.md DQ-39',
    reason: `${serper.permission.reopen_only_if[0]}: received revocation`, evidence_path: 'docs/operations/vendor-permissions/later.md' };
  f.put(row.superseded.evidence_path, 'New revocation evidence'); f.save(row); f.commit();
  assert.deepEqual(checkRepository(f.dir).errors, []);
});

test('working-copy downgrade and archive edits fail; absent origin/main reports HEAD-only', t => {
  const f = fixture(t);
  const row = structuredClone(serper); row.permission.accepted_on = '2026-10-29'; f.save(row);
  assert.ok(checkRepository(f.dir).errors.length);
  f.save(serper); f.put(serper.permission.evidence_path, 'quietly rewritten');
  assert.ok(checkRepository(f.dir).errors.some(e => e.includes('archived permission evidence was edited')));
  f.put(serper.permission.evidence_path, 'Original written permission');
  f.git('update-ref', '-d', 'refs/remotes/origin/main');
  const result = checkRepository(f.dir);
  assert.deepEqual(result.errors, []);
  assert.ok(result.warnings.some(w => w.includes('HEAD-only')));
});

test('malformed historical JSON fails closed', t => {
  const f = fixture(t);
  f.put(REGISTER, '{ invalid'); f.commit();
  assert.throws(() => checkRepository(f.dir), SyntaxError);
});


test('first JSON introduction bootstraps without parsing the legacy TypeScript', t => {
  const f = fixture(t);
  f.git('rm', REGISTER); f.commit();
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  f.save(serper); f.commit();
  const result = checkRepository(f.dir);
  assert.deepEqual(result.errors, []);
  assert.ok(result.warnings.some(w => w.includes('not yet introduced')));
});


test('archives remain immutable after supersession has merged and no row references them', t => {
  const f = fixture(t);
  const row = structuredClone(serper); row.resale = 'prohibited'; delete row.permission; delete row.basis;
  row.superseded = { decision_ref: 'docs/company/DECISION-QUEUE.md DQ-39',
    reason: serper.permission.reopen_only_if[0], evidence_path: 'docs/operations/vendor-permissions/later.md' };
  f.put(row.superseded.evidence_path, 'Revocation'); f.save(row); f.commit();
  f.git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.deepEqual(checkRepository(f.dir).errors, []);
  f.put(serper.permission.evidence_path, 'rewrite after supersession'); f.commit();
  assert.ok(checkRepository(f.dir).errors.some(e => e.includes('archived permission evidence was edited')));
  f.git('rm', serper.permission.evidence_path); f.commit();
  assert.ok(checkRepository(f.dir).errors.some(e => e.includes('archived permission evidence is missing')));
});

// ── a source Petter accepted although its terms leave resale open ──

const ACCEPT = 'DEC-20990101-A';
const entry = (over = {}) => {
  const e = { id: ACCEPT, head: 'feature: demo, active', title: 'The demo lookup may go on sale.', by: 'Decided by Petter in session on 2099-01-01.', body: 'The question named the demo register (DQ-901).', ...over };
  return `- **${e.id}** (${e.head}): **${e.title}** ${e.by} ${e.body}`;
};
const QUEUE_TEXT = '## OPEN\n\n**DQ-903** · `your_call` · owner Petter\n\n## DECIDED\n\n- **DQ-901**, `demo-lookup`: stays.\n- **DQ-902**, `other-lookup`: stays.\n- **DQ-903**, `demo-lookup`: asked.\n';
const acceptedRow = (over = {}) => ({
  vendor: 'Demo Register', hosts: ['register.example-gov.net'], capabilities: ['demo-lookup'], resale: 'unverified', accepted_in: ACCEPT,
  decision_ref: `${ACCEPT} (accepted by Petter on 2099-01-01); docs/company/DECISION-QUEUE.md DQ-901`, ...over,
});
const HOSTS = JSON.stringify({ [ACCEPT]: ['register.example-gov.net', 'api.llama.fi', 'api.linkedin.com'], 'DEC-20990101-B': ['later.example-gov.net'] });
const problems = (row, decisions = entry(), hosts = HOSTS) => checkRecords([row], path => {
  if (path === 'config/accepted-sources.json') return hosts;
  if (path === 'docs/decisions/ACTIVE.md') return `# Active\n\n${decisions}\n`;
  if (path === 'docs/company/DECISION-QUEUE.md') return QUEUE_TEXT;
  throw new Error('absent');
});

test('an unverified source counts when an active decision of Petter accepts selling it, by question, by tool name or as its feature', () => {
  assert.deepEqual(problems(acceptedRow()), []);
  const byName = { decision_ref: `${ACCEPT} (accepted by Petter on 2099-01-01)` };
  assert.deepEqual(problems(acceptedRow(byName), entry({ body: 'It covers `demo-lookup`.' })), []);
  assert.deepEqual(problems(acceptedRow(byName), entry({ head: 'feature: demo-lookup, active', body: '' })), []);
  for (const title of ['Four sources are accepted.', 'The demo lookup goes on sale at €0.03.', 'Demo data may be sold.']) assert.deepEqual(problems(acceptedRow(), entry({ title })), [], title);
});

const REFUSED = {
  'a decision that is not there': [{}, entry({ id: 'DEC-20990101-B' }), /is not an entry in docs\/decisions\/ACTIVE\.md/],
  'a decision written twice': [{}, `${entry()}\n${entry()}`, /2 entries/],
  'a superseded decision': [{}, entry({ head: 'global, superseded 2099-01-02 by DEC-20990102-A' }), /not active/],
  'an active decision marked as superseded in part': [{}, entry({ head: 'global, active; superseded in part by DEC-20990102-A' }), /not active/],
  'a decision that is not Petter\'s': [{}, entry({ by: 'Decided by a session on 2099-01-01.' }), /Decided by Petter/],
  'a decision that takes the tool off sale': [{}, entry({ title: 'The demo lookup comes off sale.' }), /accepts selling/],
  'a decision that stops some and keeps others': [{}, entry({ title: 'Demo lookups stop for two countries, and the rest goes on sale.' }), /accepts selling/],
  'a decision that says it may not be sold': [{}, entry({ title: 'The demo lookup may not be sold.' }), /accepts selling/],
  'a decision about another question': [{}, entry({ body: 'The question was DQ-902.' }), /names neither/],
  'a decision about another tool': [{}, entry({ body: 'It covers `other-lookup`.' }), /names neither/],
  'a tool whose name only starts the same': [{}, entry({ body: 'It covers `demo-lookup-extended`, and DQ-9011.' }), /names neither/],
  'a decision that names the tool only to leave it out': [{}, entry({ body: 'It covers `other-lookup`. Not covered: `demo-lookup` (DQ-901).' }), /names neither/],
  'the right question, for a tool it was not about': [{ capabilities: ['demo-lookup', 'new-lookup'] }, entry(), /names neither the tool "new-lookup"/],
  'a question that is still open': [{ decision_ref: `${ACCEPT}; DQ-901, DQ-903` }, entry(), /DQ-903 is still open/],
  'a row whose decision_ref does not name the decision': [{ decision_ref: 'docs/company/DECISION-QUEUE.md DQ-901' }, entry(), /decision_ref/],
  'something else in place of a decision': [{ accepted_in: 'Petter said yes' }, entry(), /number of the decision/],
  'terms that forbid resale': [{ resale: 'prohibited' }, entry(), /only to a row .*unverified/],
  'terms that allow resale': [{ resale: 'permitted', basis: 'published_terms' }, entry(), /only to a row .*unverified/],
  'a host the decision does not cover': [{ hosts: ['register.example-gov.net', 'later.example-gov.net'] }, entry(), /^Demo Register: later\.example-gov\.net is not among the hosts of DEC-20990101-A/],
  'another host under one it covers': [{ hosts: ['eu.register.example-gov.net'] }, entry(), /eu\.register\.example-gov\.net is not among/],
  'a decision with no hosts listed': [{ accepted_in: 'DEC-20990101-C', decision_ref: 'DEC-20990101-C; DQ-901' }, entry({ id: 'DEC-20990101-C' }), /is not among the hosts of DEC-20990101-C/],
  'a list of hosts that cannot be read': [{}, entry(), /accepted-sources\.json cannot be read/, '{'],
  'a host we may not use, also when it is listed': [{ hosts: ['register.example-gov.net', 'api.llama.fi'] }, entry(), /cannot open api\.llama\.fi/],
  'a host under a site on the blocklist': [{ hosts: ['api.linkedin.com'] }, entry(), /cannot open api\.linkedin\.com/],
  'a row that names no host': [{ hosts: [] }, entry(), /names no host/],
  'a row that names no tool': [{ capabilities: [] }, entry(), /names no tool/],
};
for (const [name, [row, decisions, expected, hosts]] of Object.entries(REFUSED)) {
  test(`an acceptance is refused: ${name}`, () => {
    const found = problems(acceptedRow(row), decisions, hosts);
    assert.ok(found.some(line => expected.test(line)), `${expected} not in ${JSON.stringify(found)}`);
  });
}

test('the decisions that stopped a source do not pass for an acceptance of it', () => {
  for (const [decision, question, slug] of [['DEC-20270102-G', 'DQ-60', 'hacker-news-search'], ['DEC-20270102-H', 'DQ-62', 'whois-lookup'], ['DEC-20270102-H', 'DQ-62', 'domain-age-check'], ['DEC-20270102-D', 'DQ-53', 'gas-price-check'], ['DEC-20270102-D', 'DQ-48', 'customs-duty-lookup']]) {
    const row = acceptedRow({ capabilities: [slug], accepted_in: decision, decision_ref: `${decision}; ${question}` });
    // The host is listed here, so that only the decision's own text can refuse the row.
    const listed = path => (path === 'config/accepted-sources.json' ? JSON.stringify({ [decision]: row.hosts }) : read(path));
    assert.notDeepEqual(checkRecords([row], listed), [], `${decision} for ${slug}`);
  }
});
