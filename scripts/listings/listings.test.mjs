/** Saved example pages and made-up answers only: no test here reaches the network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { checkAll, checkPlace, tally } from './check.mjs';
import { truthFrom } from './compare.mjs';
import { createReader, isRefused, parseRobots, robotsAllow, USER_AGENT } from './fetch.mjs';
import { failed, merge, publish, readState, render, weekOf } from './issue.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const example = (name) => readFileSync(new URL(`./examples/${name}`, import.meta.url), 'utf8');
const facts = {
  capability_counts: { active_visible: 290, free_tier_slugs: Array(11).fill('x') }, solution_count_active: 90,
  price_floor_cents: 2, countries: { company_data_active_iso: Array(23).fill('SE') },
};
const catalogue = { capabilities: [{ slug: 'iban-validate', price_cents: 2, description: 'Checks an IBAN.' }, { slug: 'csv-check', price_cents: 5, description: 'Returns a quality score for each column.' }] };
const truth = truthFrom(root, facts, catalogue);
const ADDRESS = 'https://directory.example/strale';
const place = (watch = {}) => ({ id: 'example', surface: 'Example Directory', status_date: '2027-01-01',
  watch: { read: 'page', address: ADDRESS, shows: ['counts', 'sentences', 'prices', 'tool_names', 'links'], fix: 'person', how: 'Sign in.', ...watch } });

/** A reader over made-up sites: `answers` maps an address to text, a status, or a function. Unknown addresses answer 404. */
function site(answers, options = {}) {
  const asked = [];
  let clock = 0;
  const waits = [];
  const reader = createReader({ ...options, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; }, fetcher: async (url, init) => {
    asked.push({ url, at: clock, agent: init.headers['User-Agent'] });
    let answer = answers[url] ?? 404;
    if (typeof answer === 'function') answer = answer();
    if (answer instanceof Response) return answer;
    return typeof answer === 'number' ? new Response('', { status: answer }) : new Response(answer);
  } });
  return { reader, asked };
}
const DOCS = { 'https://strale.io/docs': 'docs' };
const run = (answers, watch, options) => checkPlace(place(watch), { root, truth, reader: site({ ...DOCS, ...answers }, options).reader });

test('a page with the right facts is right, whatever its scripts and menus say', async () => {
  const result = await run({ [ADDRESS]: example('right.html') });
  assert.deepEqual([result.state, result.findings, result.unfollowed], ['right', [], 0]);
});

test('a wrong price is told with the old words and the live price', async () => {
  const result = await run({ [ADDRESS]: example('wrong-price.html') });
  assert.equal(result.state, 'wrong');
  assert.deepEqual(result.findings, [{ says: 'iban-validate €0.05', truth: 'iban-validate costs €0.02' }]);
});

test('a wrong count and a retired sentence are told once, with the live number', async () => {
  const result = await run({ [ADDRESS]: example('wrong-count.html') });
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].says, 'The trust layer for AI agents: 225+ tools.');
  assert.match(result.findings[0].truth, /290 tools today.*no quality or trust score/);
});

test('an exact number must be the live one; "N+" may be a little low; other sites\' numbers are not ours', async () => {
  for (const [text, ok] of [['290 tools', true], ['271 tools', false], ['300 tools', false], ['270+ tools', true], ['250+ tools', false], ['300+ tools', false], ['8 tools on this server', true],
    ['company data in 23 countries', true], ['company data in 27 countries', false], ['VAT numbers in 27 countries, and company checks', true], ['5 free tools', false], ['11 free tools', true]]) {
    assert.equal((await run({ [ADDRESS]: `<p>Strale: ${text}</p>` })).state, ok ? 'right' : 'wrong', text);
  }
});

test('a page that is gone is gone', async () => {
  for (const status of [404, 410]) {
    const result = await run({ [ADDRESS]: status });
    assert.deepEqual([result.state, result.findings[0].says], ['gone', `the address answers ${status}`]);
  }
});

test('a place that could not be read is never right', async () => {
  const broken = () => { throw new Error('connection lost'); };
  const cases = {
    empty: example('empty.html'), 'bot check': example('bot-check.html'), 'no text': '',
    401: 401, 403: 403, 429: 429, 500: 500, 'a refusal with our name on it': () => new Response(example('right.html'), { status: 403 }), 503: 503, broken,
  };
  for (const [name, answer] of Object.entries(cases)) {
    const result = await run({ [ADDRESS]: answer });
    assert.equal(result.state, 'unread', name);
    assert.ok(result.why, name);
  }
  for (const robots of ['User-agent: *\nDisallow: /', 403, 503]) {
    assert.equal((await run({ 'https://directory.example/robots.txt': robots, [ADDRESS]: example('right.html') })).state, 'unread');
  }
  // Data that is not the data we expect, in every format that reads data.
  for (const read of ['search', 'articles', 'npm', 'pypi', 'mcp-registry', 'catalogue', 'list', 'text']) {
    for (const answer of ['', '{}', 'null', '<html>busy</html>']) assert.notEqual((await run({ [ADDRESS]: answer }, { read, shows: ['sentences'] })).state, 'right', `${read}: ${answer}`);
  }
});

test('a search that stops halfway is not read; one without a row of ours is gone', async () => {
  const row = { name: 'Strale', url: 'https://api.strale.io/x402/iban-validate', price_usd: 0.05 };
  const watch = { read: 'search', address: `${ADDRESS}?q=strale`, shows: ['prices'] };
  const first = { [watch.address]: JSON.stringify({ total: 2, items: [row] }) };
  assert.equal((await run(first, watch)).state, 'unread');
  const whole = await run({ ...first, [`${watch.address}&offset=1`]: JSON.stringify({ total: 2, items: [{ ...row, url: 'https://api.strale.io/x402/csv-check' }] }) }, watch);
  assert.match(whole.findings[0].truth, /^iban-validate costs €0\.02 \(\$/);
  assert.equal((await run({ [watch.address]: JSON.stringify({ total: 1, items: [{ ...row, url: 'https://other.example' }] }) }, watch)).state, 'gone');
});

test('old names, the old domain, dead links and a missing tool are found', async () => {
  const sold = new Set(truth.prices.keys());
  const old = [...truth.notSold][0];
  assert.ok(!sold.has(old));
  const page = `<p>Strale has ${old}.</p><a href="https://strale.dev/docs">a</a><a href="https://strale.io/old">b</a>`;
  const { findings } = await run({ [ADDRESS]: page });
  assert.deepEqual(findings.map((f) => f.says), [`Strale has ${old}.`, 'strale.dev/docs', 'https://strale.io/old']);
  const list = await run({ [ADDRESS]: JSON.stringify({ capabilities: [{ slug: 'iban-validate', price_cents: 2, name: 'IBAN', description: 'x' }] }) }, { read: 'catalogue', complete: true });
  assert.deepEqual(list.findings, [{ says: 'csv-check is missing', truth: 'csv-check is in the live catalogue' }]);
});

test('in a long list only our own entry counts, and an old address hidden in a script is still found', async () => {
  const list = '<html><li>Strale: 290 tools</li><li>Other: 50 tools, a trust layer</li><script>card({title:`Strale`,href:`https://strale.dev/docs`})</script></html>';
  const { findings } = await run({ [ADDRESS]: list }, { read: 'list' });
  assert.deepEqual(findings.map((f) => f.says), ['strale.dev/docs']);
});

test('a link nobody could follow is counted, not taken for a good one', async () => {
  assert.equal((await run({ [ADDRESS]: example('right.html'), 'https://strale.io/docs': 403 })).unfollowed, 1);
});

test('package text and version are compared with our own files', async () => {
  const own = JSON.parse(readFileSync(join(root, 'packages/mcp-server/package.json'), 'utf8'));
  const readme = readFileSync(join(root, 'packages/mcp-server/README.md'), 'utf8');
  const watch = { read: 'npm', shows: ['version', 'own_text'], own_text: 'packages/mcp-server/README.md', version_file: 'packages/mcp-server/package.json' };
  const npm = (version, text) => ({ [ADDRESS]: JSON.stringify({ 'dist-tags': { latest: version }, readme: text }) });
  assert.equal((await run(npm(own.version, readme), watch)).state, 'right');
  const { findings } = await run(npm('0.0.1', `An old line.\n${readme}`), watch);
  assert.deepEqual(findings.map((f) => f.says), ['version 0.0.1', 'An old line.']);
});

test('different faults come before repeated ones, because the issue shows the first few', async () => {
  const { findings } = await run({ [ADDRESS]: '<p>Strale: 225+ tools</p><p>Over 226+ tools</p><p>Trust profile</p>' });
  assert.deepEqual(findings.map((f) => f.says), ['Strale: 225+ tools', 'Trust profile', 'Over 226+ tools']);
});

test('a place for a person says when somebody last looked, or that nobody knows', async () => {
  const look = async (status) => render({ places: [await checkPlace({ ...place({ read: 'person', why: 'Needs a sign-in.' }), surface: '@example SDK', status }, {})], corrected: [] }, MONDAY).body;
  assert.match(await look('listed'), /last looked at on 2027-01-01\. Needs a sign-in\./);
  assert.match(await look('unknown'), /\*\*what it says is not known\*\*/);
  assert.doesNotMatch(await look('listed'), /@example/, 'a name from the register mentions nobody either');
});

test('a tool whose own description speaks of a quality score is not an old sentence', async () => {
  assert.equal((await run({ [ADDRESS]: '<p>Strale</p><p>csv-check: Returns a quality score for each column.</p>' })).state, 'right');
});

test('reading is polite: robots.txt first, a pause between two requests, a plain name, one retry at most', async () => {
  const { reader, asked } = site({ [ADDRESS]: 503 });
  await Promise.all([reader.read(ADDRESS), reader.read('https://directory.example/other'), reader.read(ADDRESS)]);
  assert.deepEqual(asked.map((a) => new URL(a.url).pathname), ['/robots.txt', '/strale', '/strale', '/other']);
  for (let i = 1; i < asked.length; i += 1) assert.ok(asked[i].at - asked[i - 1].at >= 2000);
  assert.ok(asked.every((a) => a.agent === USER_AGENT));
  assert.doesNotMatch(USER_AGENT, /strale|@|http/i);
  const refusal = site({ [ADDRESS]: 403 });
  await refusal.reader.read(ADDRESS);
  assert.equal(refusal.asked.length, 2, 'a refusal is not tried again');
});

test('robots.txt: our own group wins, then the longest rule', () => {
  const rules = parseRobots('User-agent: *\nDisallow: /a\nAllow: /a/b\nDisallow: /*.json$\nCrawl-delay: 5\n\nUser-agent: other\nDisallow: /');
  assert.deepEqual(['/', '/a/c', '/a/b/c', '/x.json', '/x.json?y'].map((p) => robotsAllow(rules, p)), [true, false, true, false, true]);
  assert.equal(rules.delayMs, 5000);
  assert.equal(robotsAllow(parseRobots('User-agent: *\nAllow: /\n\nUser-agent: listing-check\nDisallow: /'), '/a'), false);
});

test('a site that refused us is never asked, not even through a redirect', async () => {
  const refused = ['refused.example', 'partly.example/search'];
  assert.deepEqual(['https://refused.example/', 'https://api.refused.example/x', 'https://notrefused.example/', 'https://partly.example/search?q=1', 'https://partly.example/page'].map((u) => isRefused(u, refused)), [true, true, false, true, false]);
  const { reader, asked } = site({ [ADDRESS]: () => new Response('', { status: 302, headers: { location: 'https://refused.example/strale' } }) }, { refused });
  assert.equal((await reader.read(ADDRESS)).state, 'unread');
  assert.ok(!asked.some((a) => a.url.includes('refused.example')));
});

test('the check itself fails when no place can be read or a live fact is missing', async () => {
  const other = { ...place(), id: 'other' };
  await assert.rejects(checkAll([place()], { root, truth, reader: site({ [ADDRESS]: 403 }).reader }), /none of the 1 places could be read/);
  await assert.rejects(checkAll([{ ...other, watch: { ...other.watch, read: 'person' } }], { root, truth, reader: site({}).reader }));
  assert.throws(() => truthFrom(root, { ...facts, price_floor_cents: undefined }, catalogue), /lowest price/);
  assert.throws(() => truthFrom(root, facts, { capabilities: [] }), /catalogue rows/);
});

const MONDAY = new Date('2027-01-04T05:23:00Z');
const weeksLater = (n) => new Date(MONDAY.getTime() + n * 7 * 86_400_000);
const wrong = { id: 'example', name: 'Example', address: ADDRESS, fix: 'person', how: 'Sign in.', state: 'wrong', findings: [{ says: '225+ tools', truth: '290 tools today' }, { says: 'strale.dev', truth: 'the address is strale.io' }] };
const unread = { ...wrong, state: 'unread', why: 'the site answered 503', findings: [] };
const right = { ...wrong, state: 'right', findings: [] };
const week = (body, results, now) => render(merge(readState(body), results, now), now);

test('the issue names place, old words, right fact and who can fix it, and drops a line once it is right', () => {
  const first = week('', [wrong], MONDAY);
  assert.ok(first.open);
  assert.match(first.body, /### \[Example\]\(https:\/\/directory\.example\/strale\)\nWho can fix it: a person must sign in or ask\. Sign in\.\n- says `225\+ tools`; true: `290 tools today`\n- says `strale\.dev`/);
  const second = week(first.body, [{ ...wrong, findings: wrong.findings.slice(1) }], weeksLater(1));
  assert.match(second.body, /## Corrected since the last check\n\n- Example: `225\+ tools`/);
  const third = week(second.body, [right], weeksLater(2));
  assert.equal(third.open, false);
  assert.match(third.body, /1 right, 0 wrong/);
});

test('an unread place keeps its old lines, and three weeks unread is itself something to act on', () => {
  let { body } = week('', [wrong], MONDAY);
  ({ body } = week(body, [unread], weeksLater(1)));
  assert.match(body, /Not readable this week; as read on 2027-01-04\.\n- says `225\+ tools`/);
  assert.match(body, /0 right, 0 wrong, 0 gone, 1 could not be read/);
  assert.doesNotMatch(body, /## Corrected/);

  let result = week('', [unread], MONDAY);
  assert.equal(result.open, false);
  result = week(result.body, [unread], new Date('2027-01-07T12:00:00Z'));
  result = week(result.body, [unread], weeksLater(1));
  assert.equal(result.open, false, 'two runs in one week count once');
  result = week(result.body, [unread], weeksLater(2));
  assert.ok(result.open);
  assert.match(result.body, /3 weeks in a row: a person must look/);
  assert.equal(weekOf(new Date('2027-01-10T23:59:00Z')), '2027-01-04');
});

test('words from another site cannot mention, link, add markup or end the hidden part', () => {
  const says = 'hi @someone `code` [x](http://bad.example) --> <img src=x>\n# heading \u202e';
  const { body } = week('', [{ ...wrong, findings: [{ says, truth: 'x' }] }], MONDAY);
  const line = body.split('\n').find((l) => l.startsWith('- says'));
  assert.equal(line, '- says `hi @someone code [x](http://bad.example) --> <img src=x> # heading`; true: `x`');
  assert.equal(body.match(/-->/g).length, 2, 'one in the quoted words, one that ends our own comment');
  assert.equal(readState(body).example.lines[0].says, says);
});

test('a very long result still fits in an issue', () => {
  const many = Array.from({ length: 90 }, (_, i) => ({ ...wrong, id: `p${i}`, findings: Array.from({ length: 12 }, (_x, n) => ({ says: `${n} ${'x'.repeat(170)}`, truth: 'y' })) }));
  const { body } = week('', many, MONDAY);
  assert.ok(body.length <= 60_000);
  assert.match(body, /and 1[01] more|and [0-9]+ more/);
});

function fakeGithub() {
  const issues = [];
  const github = { paginate: async (_f, query) => { assert.equal(query.creator, 'github-actions[bot]'); return issues; }, rest: { issues: {
    listForRepo() {}, getLabel: async () => {},
    create: async (data) => { const issue = { ...data, number: issues.length + 1, state: 'open' }; issues.push(issue); return { data: issue }; },
    update: async (data) => Object.assign(issues.find((i) => i.number === data.issue_number), data),
  } } };
  return { github, issues };
}
test('one issue is kept: updated, closed, opened again, and told when the check did not run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'listings-'));
  try {
    const { github, issues } = fakeGithub();
    const context = { repo: { owner: 'o', repo: 'r' }, runId: 7 };
    const save = (results, now) => { const file = join(dir, 'r.json'); writeFileSync(file, JSON.stringify({ checked: now.toISOString(), results })); return publish(github, context, file); };
    await save([wrong], MONDAY);
    await save([right], weeksLater(1));
    assert.deepEqual(issues.map((i) => [i.title, i.state]), [['Listings to correct', 'closed']]);
    const before = issues[0].body;
    await failed(github, context, weeksLater(2));
    await failed(github, context, weeksLater(3));
    assert.equal(issues[0].state, 'open');
    assert.match(issues[0].body, /^<!-- listings-failure -->\n\*\*The check of 2027-01-25 did not run[\s\S]*actions\/runs\/7/);
    assert.ok(issues[0].body.endsWith(before));
    await save([right], weeksLater(4));
    assert.equal(issues[0].state, 'closed');
    assert.doesNotMatch(issues[0].body, /did not run/);
    assert.equal(issues.length, 1);
  } finally { rmSync(dir, { recursive: true }); }
});

test('the workflow has the least permissions, no secret, and says so when the check did not run', () => {
  const text = readFileSync(join(root, '.github/workflows/weekly-listings.yml'), 'utf8');
  const workflow = parse(text);
  assert.deepEqual(workflow.permissions, { contents: 'read', issues: 'write' });
  assert.ok(workflow.on.schedule.length === 1 && 'workflow_dispatch' in workflow.on);
  assert.doesNotMatch(text, /secrets\.|continue-on-error|\|\| true/);
  const { steps } = workflow.jobs.check;
  assert.match(steps.at(-1).if, /failure\(\)/);
  assert.match(steps.at(-1).with.script, /failed\(github, context\)/);
});

test('the command ends in failure, with one clear line, for a place that does not exist', () => {
  assert.throws(() => execFileSync(process.execPath, [join(root, 'scripts/listings/check.mjs'), '--only', 'nowhere'], { stdio: 'pipe' }), (error) => error.status === 1 && /The listings check did not run: no such place: nowhere/.test(error.stderr));
});

test('counts add up to every place that was looked at', () => {
  assert.deepEqual(tally([right, wrong, unread, unread]), { right: 1, wrong: 1, gone: 0, unread: 2, person: 0 });
});
