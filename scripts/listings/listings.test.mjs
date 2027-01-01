/** Saved example pages and made-up answers only: no test here reaches the network. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { checkAll, checkPlace, say, tally } from './check.mjs';
import { truthFrom } from './compare.mjs';
import { createReader, isRefused, isSafe, parseRobots, robotsAllow, USER_AGENT } from './fetch.mjs';
import { limited, readHtml, readPlace } from './read.mjs';
import { failed, merge, publish, readState, render, weekOf } from './issue.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const example = (name) => readFileSync(new URL(`./examples/${name}`, import.meta.url), 'utf8');
/** A page with enough real text about us to be judged, and `html` in it. */
const about = (html) => example('right.html').replace(/<table>[\s\S]*<\/table>/, html);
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
  const fetcher = async (url, init) => {
    asked.push({ url, at: clock, agent: init.headers['User-Agent'] });
    let answer = answers[url] ?? 404;
    if (typeof answer === 'function') answer = answer((ms) => { clock += ms; });
    if (!(answer instanceof Response)) answer = typeof answer === 'number' ? new Response('', { status: answer }) : new Response(answer);
    // What the real one does unless it is told not to.
    return init.redirect !== 'manual' && answer.headers.has('location') ? fetcher(answer.headers.get('location'), init) : answer;
  };
  return { reader: createReader({ ...options, now: () => clock, sleep: async (ms) => { clock += ms; }, fetcher }), asked };
}
const redirect = (location, status = 302) => () => new Response('', { status, headers: { location } });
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
    assert.equal((await run({ [ADDRESS]: about(`<p>Strale: ${text}</p>`) })).state, ok ? 'right' : 'wrong', text);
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
    empty: example('empty.html'), 'a sign-in page': example('sign-in.html'),
    'a shell with our name': '<!DOCTYPE html><html><head><title>Strale</title></head><body><div id="root"></div><script>load("Strale: 290 tools")</script></body></html>',
    'our name and nothing else': '<html><body><h1>Strale</h1></body></html>', 'bot check': example('bot-check.html'), 'no text': '',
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
    for (const answer of ['', '{}', 'null', '<html>busy</html>', example('sign-in.html'), 'Strale']) assert.notEqual((await run({ [ADDRESS]: answer }, { read, shows: ['sentences'] })).state, 'right', `${read}: ${answer}`);
  }
});

test('a page that says our entry is not there is not read, however much text it has', async () => {
  // Nine different lines: equal lines count once, and then the page would be refused for being short.
  const menu = ['databases', 'files', 'search', 'finance', 'maps', 'mail', 'calendars', 'code', 'design']
    .map((topic) => `<p>Browse all servers for ${topic}, sorted by name, by date or by number of stars.</p>`).join('');
  const moved = '<p>Strale may have moved. Try a search for Strale tools, or go back to the list of all servers.</p>';
  // The rest of these pages is enough to be read: only the words that say it is missing keep them out.
  assert.equal((await run({ [ADDRESS]: `<html><title>Directory</title><body><h1>Strale</h1>${moved}${menu}</body></html>` })).state, 'right');
  const pages = {
    'the title says so': `<title>404: Page not found</title><body><h1>Strale</h1>${moved}${menu}</body>`,
    ...Object.fromEntries(['Page not found', 'Page not available', 'This page isn&rsquo;t available', 'This listing has been removed', '<span>404</span>'].flatMap((words) => [
      [`only the title says "${words}"`, `<title>${words.replace(/<.*?>/g, '')}</title><body><h1>Strale</h1>${moved}${menu}</body>`],
      [`only the heading says "${words}"`, `<title>Directory</title><body><h1>${words}</h1>${moved}${menu}</body>`],
    ])),
    'the second heading says so': `<title>Directory</title><body><h1>Directory</h1><h2>Page not found</h2>${moved}${menu}</body>`,
    'the text says it was removed': `<title>Directory</title><body><h1>Strale</h1><p>Strale has been removed by its owner. Please choose another server from the list below.</p>${menu}</body>`,
    'the text says so': `<title>Directory</title><body><p>We couldn’t find the server strale-io/strale. It may have been renamed by its owner, or it is private.</p>${menu}</body>`,
    'under our name': `<title>Directory</title><body><h1>Strale</h1><p>This server does not exist or was removed by its owner. Please choose another one from the list below.</p>${menu}</body>`,
  };
  for (const [name, html] of Object.entries(pages)) assert.equal((await run({ [ADDRESS]: `<html>${html}</html>` })).state, 'unread', name);
  assert.equal((await run({ [ADDRESS]: 'Strale: this entry was not found in the list any more' }, { read: 'list' })).state, 'unread');
  // One line about an answer "not found" does not make a real page a missing one.
  assert.equal((await run({ [ADDRESS]: about('<p>Strale answers 404 Not Found for a tool it does not have.</p>') })).state, 'right');
  // Nor do these words about something else, in the text or in a heading further down.
  for (const text of ['<p>Strale says which registry is not available, and personal data has been removed from its logs.</p>', '<h2>When a registry is unavailable</h2><p>Strale does not charge for the call.</p>', '<h3>404 Not Found</h3><p>Strale has no tool with that name.</p>']) {
    assert.equal((await run({ [ADDRESS]: about(text) })).state, 'right', text);
  }
  assert.equal((await run({ [ADDRESS]: `<html><h1>Directory</h1><p>Browse</p><h1>404 Page not found</h1>${moved}</html>` }, { read: 'list' })).state, 'unread');
  assert.equal((await run({ [ADDRESS]: '- Strale: company records, and a clear answer when a registry is not available' }, { read: 'list' })).state, 'right');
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

test('a refusal halfway through a search or a list of articles still goes to a person', async () => {
  const row = { name: 'Strale', url: 'https://api.strale.io/x402/iban-validate' };
  const search = { read: 'search', address: `${ADDRESS}?q=strale`, shows: ['prices'] };
  const articles = { read: 'articles', shows: ['sentences'] };
  for (const [status, refused] of [[403, true], [429, true], [503, false]]) {
    const halfway = await run({ [search.address]: JSON.stringify({ total: 2, items: [row] }), [`${search.address}&offset=1`]: status }, search);
    assert.deepEqual([halfway.state, halfway.refused], ['unread', refused], `search ${status}`);
    const article = await run({ [ADDRESS]: JSON.stringify([{ id: 7, title: 'Old' }]), 'https://directory.example/api/articles/7': status }, articles);
    assert.deepEqual([article.state, article.refused], ['unread', refused], `article ${status}`);
  }
});


test('old names, the old domain, dead links and a missing tool are found', async () => {
  const sold = new Set(truth.prices.keys());
  const old = [...truth.notSold][0];
  assert.ok(!sold.has(old));
  const page = about(`<p>Strale has ${old}.</p><a href="https://strale.dev/docs">a</a><a href="https://strale.io/old">b</a>`);
  const { findings } = await run({ [ADDRESS]: page });
  assert.deepEqual(findings.map((f) => f.says), [`Strale has ${old}.`, 'strale.dev/docs', 'https://strale.io/old']);
  const list = await run({ [ADDRESS]: JSON.stringify({ capabilities: [{ slug: 'iban-validate', price_cents: 2, name: 'IBAN', description: 'x' }] }) }, { read: 'catalogue', complete: true });
  assert.deepEqual(list.findings, [{ says: 'csv-check is missing', truth: 'csv-check is in the live catalogue' }]);
});

test('in a long list only our own entry counts, and an old address hidden in a script is still found', async () => {
  const list = '<html><li>Strale: 290 tools, paid for per call</li><li>Other: 50 tools, a trust layer</li><script>card({title:`Strale`,href:`https://strale.dev/docs`})</script></html>';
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
  const { findings } = await run({ [ADDRESS]: about('<p>Strale: 225+ tools</p><p>Over 226+ tools</p><p>Trust profile</p>') });
  assert.deepEqual(findings.map((f) => f.says), ['Strale: 225+ tools', 'Trust profile', 'Over 226+ tools']);
});

test('a long line is never cut through the middle of a character', async () => {
  for (const pad of [0, 1]) {
    const { findings } = await run({ [ADDRESS]: about(`<p>Strale has 225+ tools ${'x'.repeat(pad)}${'🧾'.repeat(200)}</p>`) });
    assert.equal(findings.length, 1);
    assert.ok(findings[0].says.isWellFormed(), `cut at ${pad}`);
  }
});


test('a place for a person says when somebody last looked, or that nobody knows', async () => {
  const look = async (status) => render({ places: [await checkPlace({ ...place({ read: 'person', why: 'Needs a sign-in.' }), surface: '@example SDK', status }, {})], corrected: [], broken: false }, MONDAY).body;
  assert.match(await look('listed'), /last looked at on 2027-01-01\. Needs a sign-in\./);
  assert.match(await look('unknown'), /\*\*what it says is not known\*\*/);
  assert.doesNotMatch(await look('listed'), /@example/, 'a name from the register mentions nobody either');
});

test('a tool whose own description speaks of a quality score is not an old sentence', async () => {
  assert.equal((await run({ [ADDRESS]: about('<p>csv-check: Returns a quality score for each column.</p>') })).state, 'right');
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
  const { reader, asked } = site({ [ADDRESS]: redirect('https://refused.example/strale') }, { refused });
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

test('places an agent can correct stand apart from those that need a person', () => {
  const at = (id, fix) => ({ ...wrong, id, name: id, fix });
  const { body } = week('', [at('Signed in', 'person'), at('Package', 'package-release'), at('List', 'pull-request'), at('Sync', 'platform-sync')], MONDAY);
  const order = ['## To correct: an agent can do this', '### [Package]', '### [List]', '### [Sync]', '## To correct: a person must sign in or ask', '### [Signed in]'].map((text) => body.indexOf(text));
  assert.ok(order.every((place, i) => place > (order[i - 1] ?? 0)), order.join(', '));
  const { body: one } = week('', [at('Signed in', 'person')], MONDAY);
  assert.doesNotMatch(one, /an agent can do this/, 'no empty part');
  assert.match(week('', [right], MONDAY).body, /## To correct\n\nNothing\./);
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
  const says = 'hi @someone `code` [x](http://bad.example) <!-- a --> <img src=x>\n# heading \u202e';
  const { body } = week('', [{ ...wrong, findings: [{ says, truth: 'x' }] }], MONDAY);
  const line = body.split('\n').find((l) => l.startsWith('- says'));
  assert.equal(line, '- says `hi @someone code [x](http://bad.example) <! -- a -- > <img src=x> # heading`; true: `x`');
  assert.equal(body.match(/<!--/g).length, 2, 'the first line and the record, and no other');
  assert.equal(readState(body).places.get('example').lines[0].says, says);
});

test('a very long result still fits in an issue', () => {
  const many = Array.from({ length: 90 }, (_, i) => ({ ...wrong, id: `p${i}`, findings: Array.from({ length: 12 }, (_x, n) => ({ says: `${n} ${'x'.repeat(170)}`, truth: 'y' })) }));
  const { body } = week('', many, MONDAY);
  assert.ok(body.length <= 60_000);
  assert.match(body, /and 1[01] more|and [0-9]+ more/);
});

test('a page cannot plant a record of its own: only the comment that ends the text is read', () => {
  const planted = { example: { read: 'x @someone [x](http://bad.example)', weeks: '@someone', week: 'x', total: 1, lines: [{ says: 'x', truth: 'y' }] } };
  for (const comment of [`<!-- listings-state:${JSON.stringify(planted)} -->`, '<!-- listings-state:null -->']) {
    const first = week('', [{ ...wrong, findings: [{ says: comment, truth: 'x' }] }], MONDAY);
    assert.equal(readState(first.body).places.get('example').read, '2027-01-04');
    const second = week(first.body, [unread], weeksLater(1));
    assert.match(second.body, /as read on 2027-01-04/);
    assert.doesNotMatch(second.body, /@someone[^`]*$/m);
    assert.doesNotMatch(second.body.replace(/<!-- listings-state:.*$/, '').replace(/`[^`]*`/g, ''), /@someone|bad\.example/);
  }
});

test('a damaged record starts again with a note, and the run after it is normal', () => {
  const { body } = week('', [wrong], MONDAY);
  const withRecord = (text) => body.replace(/<!-- listings-state:.*$/, () => `<!-- listings-state:${text} -->`);
  const damaged = ['null', '[]', '7', '{', '{"example":null}', '{"example":{"read":"2027-01-04","weeks":"@someone","week":"2027-01-04"}}',
    '{"example":{"read":"[x](http://bad.example)"}}', '{"example":{"read":"2027-01-04","total":"9"}}', '{"example":{"read":"2027-01-04","lines":[null]}}', '{"example":{"lines":[{"says":"a","truth":"b"}]}}'].map(withRecord);
  for (const text of [...damaged, body.slice(0, -20), `${body}\nA person wrote under it.`]) {
    const next = week(text, [unread], weeksLater(1));
    assert.match(next.body, /The record of earlier weeks was damaged/, text.slice(-120));
    assert.match(next.body, /Week 1\./);
    assert.doesNotMatch(week(next.body, [unread], weeksLater(2)).body, /was damaged/);
  }
  assert.doesNotMatch(body, /was damaged/);
  const other = week(withRecord(JSON.stringify({ gone: null, example: { read: '2027-01-04', total: 1, lines: [{ says: 'a', truth: 'b' }] } })), [unread], weeksLater(1));
  assert.match(other.body, /says `a`/, 'a good record next to a damaged one is kept');
});

test('a page that disappeared has corrected nothing', () => {
  const gone = { ...wrong, state: 'gone', findings: [{ says: 'the address answers 404', truth: 'we should be listed here' }] };
  const second = week(week('', [wrong], MONDAY).body, [gone], weeksLater(1));
  assert.doesNotMatch(second.body, /## Corrected/);
  assert.match(second.body, /the address answers 404/);
});

test('a site that said no goes to a person at once, not after three weeks', async () => {
  for (const answers of [{ [ADDRESS]: 403 }, { [ADDRESS]: 429 }, { 'https://directory.example/robots.txt': 'User-agent: *\nDisallow: /' }]) {
    const result = week('', [await run(answers)], MONDAY);
    assert.ok(result.open);
    assert.match(result.body, /A person must look\. The site does not want to be read/);
  }
  assert.equal(week('', [await run({ [ADDRESS]: 503 })], MONDAY).open, false);
});

test('robots.txt is followed through redirects, and one that cannot be read closes the site', async () => {
  const robots = 'https://directory.example/robots.txt';
  const read = async (answers) => { const s = site({ [ADDRESS]: example('right.html'), ...answers }, { refused: ['refused.example'] }); return { ...await s.reader.read(ADDRESS), asked: s.asked.map((a) => a.url) }; };
  assert.equal((await read({ [robots]: redirect('https://www.directory.example/robots.txt', 301), 'https://www.directory.example/robots.txt': 'User-agent: *\nDisallow: /strale' })).state, 'unread');
  assert.equal((await read({ [robots]: redirect('https://www.directory.example/robots.txt'), 'https://www.directory.example/robots.txt': 'User-agent: *\nDisallow: /other' })).state, 'ok');
  assert.equal((await read({ [robots]: redirect('https://www.directory.example/robots.txt') })).state, 'ok', 'none there');
  for (const target of ['http://directory.example/r', 'https://127.0.0.1/r', 'https://[::1]/r', 'https://localhost/r', 'https://metadata.internal/r', 'https://directory.example:8443/r', 'https://user:word@directory.example/r', 'https://api.strale.io/r', 'https://refused.example/r', robots]) {
    const result = await read({ [robots]: redirect(target) });
    assert.equal(result.state, 'unread', target);
    assert.ok(result.asked.every((url) => url === robots), target);
  }
  assert.equal((await read({ [robots]: () => new Response('', { status: 302 }) })).state, 'unread');
});

test('a page is never followed to an unsafe address', async () => {
  for (const target of ['http://directory.example/x', 'https://10.0.0.1/x', 'https://0x7f000001/x', 'https://api.strale.io/x402/iban-validate']) {
    const { reader, asked } = site({ [ADDRESS]: redirect(target), [target]: example('right.html') });
    assert.equal((await reader.read(ADDRESS)).state, 'unread', target);
    assert.deepEqual(asked.map((a) => a.url), ['https://directory.example/robots.txt', ADDRESS]);
  }
  assert.ok(isSafe(ADDRESS));
});

test('an answer larger than 8 MB is not read', async () => {
  assert.equal((await run({ [ADDRESS]: about(`<!--${'x'.repeat(7 * 1024 * 1024)}-->`) })).state !== 'unread', true);
  assert.match((await run({ [ADDRESS]: about(`<!--${'x'.repeat(9 * 1024 * 1024)}-->`) })).why, /larger than 8 MB/);
});

test('a page made to be slow is read in a time that grows with its length only', () => {
  const size = 800_000;
  for (const part of ['<script ', '<a "', '<a href="', '<a =\'"', '<!--', '<title>', '<tr>', '<', '&a', '<meta name=x ', '<svg/']) {
    const started = Date.now();
    readHtml(part.repeat(size / part.length));
    assert.ok(Date.now() - started < 3000, part);
  }
});

test('one slow or broken place cannot lose the others, and each result is saved at once', async () => {
  assert.throws(() => limited(() => /a+$/.test(`${'a'.repeat(400_000)}b`), 200), /took longer than 0.2 seconds/);
  assert.match((await readPlace({ watch: { read: 'nothing known', address: ADDRESS } }, site({ [ADDRESS]: 'x' }).reader)).why, /not a function/);

  const at = (name) => `https://${name}.example/strale`;
  const places = ['first', 'slow', 'broken', 'last'].map((id) => ({ ...place({ address: at(id) }), id }));
  places[2].watch.own_text = 'no/such/file.md';
  const hour = (pass) => { pass(3_600_000); return 503; };
  const { reader } = site({ ...DOCS, [at('first')]: example('right.html'), [at('slow')]: hour, 'https://broken.example/strale': example('right.html'), [at('last')]: example('right.html') });
  const saved = [];
  const results = await checkAll(places, { root, truth, reader }, (soFar) => saved.push(soFar.map((r) => r.state)));
  assert.deepEqual(results.map((r) => r.state), ['right', 'unread', 'unread', 'right']);
  assert.match(results[1].why, /the time for this place was up/);
  assert.deepEqual(saved, [['right', 'unread', 'unread', 'unread'], ['right', 'unread', 'unread', 'unread'], ['right', 'unread', 'unread', 'unread'], ['right', 'unread', 'unread', 'right']]);
});

test('a site that asks for a very long pause is left to a person, not read faster than it wants', async () => {
  const wait = (seconds) => ({ 'https://directory.example/robots.txt': `User-agent: *\nCrawl-delay: ${seconds}`, [ADDRESS]: example('right.html') });
  const long = site(wait(60));
  const answer = await long.reader.read(ADDRESS);
  assert.deepEqual([answer.state, answer.refused, long.asked.length], ['unread', true, 1]);
  const short = site(wait(20));
  assert.equal((await short.reader.read(ADDRESS)).state, 'ok');
  assert.ok(short.asked[1].at - short.asked[0].at >= 20_000);
});

test('rules for the documented name of our fetching tools count as well', async () => {
  const token = /STRALE_ROBOTS_TOKEN = "(\w+)"/.exec(readFileSync(join(root, 'apps/api/src/lib/site-access.ts'), 'utf8'))[1];
  for (const robots of [`User-agent: ${token}\nDisallow: /`, `User-agent: ${token}/1.0\nDisallow: /\n\nUser-agent: listing-check\nAllow: /`, `User-agent: *\nDisallow: /\n\nUser-agent: ${token}\nAllow: /`]) {
    assert.equal((await run({ 'https://directory.example/robots.txt': robots, [ADDRESS]: example('right.html') })).state, 'unread', robots);
  }
  assert.equal((await run({ 'https://directory.example/robots.txt': `User-agent: ${token}x\nDisallow: /`, [ADDRESS]: example('right.html') })).state, 'right');
});

test('sites that refused an automatic reading before are on the list, and only a person reads them', () => {
  const { refused_sites: refused, surfaces } = parse(readFileSync(join(root, 'docs/operations/distribution-registry.yaml'), 'utf8'));
  for (const url of ['https://mcpservers.org/servers/strale-io/strale', 'https://mcpmarket.com/', 'https://www.pulsemcp.com/servers', 'https://www.g2.com/']) assert.ok(isRefused(url, refused), url);
  for (const id of ['mcpservers-org-listing', 'mcpmarket-com-listing', 'pulsemcp-listing', 'g2-listing']) assert.equal(surfaces.find((s) => s.id === id).watch.read, 'person', id);
});

test('words from other sites cannot give commands to GitHub in the log', () => {
  const lines = [];
  say('says: ::error::x ##[group]y ###[z :::a\n::stop-commands::t', (line) => lines.push(line));
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /::|##\[|\n/);
});

function fakeGithub() {
  const issues = [];
  const github = { paginate: async (_f, query) => { assert.equal(query.creator, 'github-actions[bot]'); return query.labels ? issues.filter((i) => i.labels.includes(query.labels)) : issues; }, rest: { issues: {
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
    const [first, ...rest] = issues[0].body.split('\n');
    // Somebody renames it and takes its label off; it is still the same issue.
    Object.assign(issues[0], { title: 'Our listings', labels: [] });
    await failed(github, context, weeksLater(2));
    await failed(github, context, weeksLater(3));
    assert.equal(issues[0].state, 'open');
    assert.match(issues[0].body, /^<!-- weekly-listings-check -->\n<!-- listings-failure -->\n\*\*The check of 2027-01-25 did not run[\s\S]*actions\/runs\/7/);
    assert.equal(first, '<!-- weekly-listings-check -->');
    assert.ok(issues[0].body.endsWith(rest.join('\n')));
    assert.equal(issues[0].body.match(/did not run/g).length, 1);
    await save([right], weeksLater(4));
    assert.equal(issues[0].state, 'closed');
    assert.doesNotMatch(issues[0].body, /did not run/);
    assert.equal(issues.length, 1);
  } finally { rmSync(dir, { recursive: true }); }
});

test('a notice that ends the text is taken off again, because GitHub drops the empty lines after it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'listings-'));
  try {
    const { github, issues } = fakeGithub();
    const context = { repo: { owner: 'o', repo: 'r' }, runId: 7 };
    await failed(github, context, MONDAY);
    issues[0].body = issues[0].body.trim();
    await failed(github, context, MONDAY);
    assert.equal(issues[0].body.match(/did not run/g).length, 1);
    issues[0].body = issues[0].body.trim();
    const file = join(dir, 'r.json');
    writeFileSync(file, JSON.stringify({ checked: weeksLater(1).toISOString(), results: [wrong] }));
    await publish(github, context, file);
    assert.doesNotMatch(issues[0].body, /was damaged|did not run/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('the workflow has the least permissions, no secret, and says so when the check did not run', () => {
  const text = readFileSync(join(root, '.github/workflows/weekly-listings.yml'), 'utf8');
  const workflow = parse(text);
  assert.deepEqual(workflow.permissions, { contents: 'read', issues: 'write' });
  assert.ok(workflow.on.schedule.length === 1 && 'workflow_dispatch' in workflow.on);
  assert.doesNotMatch(text, /secrets\.|continue-on-error|\|\| true/);
  const { steps } = workflow.jobs.check;
  assert.equal(steps.at(-2).if, 'always()', 'a check that stopped halfway still shows what it read');
  assert.match(steps.at(-1).if, /failure\(\)/);
  assert.match(steps.at(-1).with.script, /failed\(github, context\)/);
});

test('the command ends in failure, with one clear line, for a place that does not exist', () => {
  assert.throws(() => execFileSync(process.execPath, [join(root, 'scripts/listings/check.mjs'), '--only', 'nowhere'], { stdio: 'pipe' }), (error) => error.status === 1 && /The listings check did not run: no such place: nowhere/.test(error.stderr));
});

test('counts add up to every place that was looked at', () => {
  assert.deepEqual(tally([right, wrong, unread, unread]), { right: 1, wrong: 1, gone: 0, unread: 2, person: 0 });
});
