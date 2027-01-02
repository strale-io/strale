// /check-a-list in a browser: the page's own markup and script, with the API answered here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// The page's own markup, without Astro: the cards and the row template, with the values filled in.
const source = readFileSync('src/switched-off/check-a-list.astro', 'utf8');
const between = (from, to) => source.slice(source.indexOf(from), source.indexOf(to));
const radios = ['email', 'iban', 'website'].map((v, i) => `<label><input type="radio" name="check" value="${v}" ${i ? '' : 'checked'}>${v}</label>`).join('');
const cards = (between('<div class="container narrow stack" data-lists', '<section class="section-tight" aria-labelledby="list-api">') + between('<template id="list-row">', '<script>'))
  .replace('data-api={API_BASE}', 'data-api="https://api.strale.io"').replace('data-max-bytes={LIST_MAX_FILE_BYTES}', 'data-max-bytes="1048576"')
  .replace(/\{checks\.map[\s\S]*?\n {10}\)\)\}/, radios).replace(/\{\w+\}/g, '1');
const bundle = await build({ stdin: { contents: `import './src/scripts/check-a-list';`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'iife' });
const html = `<!doctype html><html><head><style>[hidden]{display:none!important}</style></head><body>${cards}<script>${bundle.outputFiles[0].text}</script></body></html>`;

const list = (over) => ({
  id: 'a', check: 'email', status: 'quoted', stop_reason: null, waiting: null, column: { name: 'Email', number: 2 }, rows: 2, rows_to_check: 2, checks: 2, calls: 2, checks_per_call: 1,
  price_cents: 3, free_calls: 0, max_total_price_cents: 6, checked: 0, failed: 0, left: 2, charged_cents: 0, created_at: '2027-01-01T10:00:00Z', deleted_after: '2027-01-08T10:00:00Z',
  file_url: null, ...over,
});
const file = { name: 'Kunder.csv', mimeType: 'text/csv', buffer: Buffer.from('Name,Email\nA,a@example.org\nB,b@example.org\n') };

/** `answer(method, path, body)` gives the reply; every call is recorded. */
async function open(answer, slowBalance = false, history = () => []) {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
  const page = await browser.newPage();
  const calls = [];
  await page.route('https://strale.io/**', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await page.route('https://api.strale.io/**', (r) => {
    const req = r.request(), url = new URL(req.url()), path = url.pathname.replace('/v1', '') + url.search;
    calls.push(`${req.method()} ${path}`);
    if (path === '/wallet/balance') {
      // Only the first balance, for the key, comes at once.
      if (slowBalance && calls.filter((c) => c.endsWith('/wallet/balance')).length > 1) return;
      return r.fulfill({ json: { balance_cents: 200 } });
    }
    if (path === '/lists' && req.method() === 'GET') return r.fulfill({ json: { lists: history() } });
    return r.fulfill(answer(req.method(), path, req.postData()));
  });
  await page.goto('https://strale.io/check-a-list');
  await page.fill('#list-key', 'fixture-key-not-real');
  await page.keyboard.press('Enter');
  await page.locator('[data-upload]').waitFor();
  await page.setInputFiles('#list-file', file);
  return { browser, page, calls };
}
const see = (page) => page.locator('[data-upload] button[type=submit]').click();

test('the most it can cost is shown first, and a double click starts the list once, with that maximum', async () => {
  const bodies = [];
  const { browser, page, calls } = await open((method, path, body) => {
    if (path.endsWith('/start')) { bodies.push(body); return { json: { list: list({ status: 'done', checked: 2, left: 0, charged_cents: 6, file_url: '/v1/lists/a/file' }) } }; }
    return { json: { list: list({ columns: ['<img src=x>', 'Email'] }) } };
  });
  try {
    await see(page);
    await page.locator('[data-quote]').waitFor();
    assert.equal(await page.locator('[data-current-body]').innerText(), '2 email addresses × €0.03 = €0.06 at most');
    assert.equal(await page.locator('[data-start]').innerText(), 'Start, pay at most €0.06');
    assert.equal(await page.locator('#list-column img').count(), 0);
    assert.equal(calls.some((c) => c.includes('/start')), false);
    await page.locator('[data-start]').dblclick();
    await page.locator('[data-download]').waitFor();
    assert.deepEqual(bodies, ['{"max_total_price_cents":6}']);
  } finally { await browser.close(); }
});

test('Start works at once, also while the page still fetches the balance', async () => {
  const { browser, page, calls } = await open((_method, path) => ({ json: { list: path.endsWith('/start') ? list({ status: 'done', checked: 2, left: 0 }) : list({ free_calls: 2, max_total_price_cents: 0 }) } }), true);
  try {
    await see(page);
    await page.locator('[data-quote]').waitFor();
    assert.equal(await page.locator('[data-start]').innerText(), 'Start, pay at most €0.00');
    await page.locator('[data-start]').click();
    await page.getByRole('heading', { name: 'Your file is ready' }).waitFor({ timeout: 5000 });
    assert.equal(calls.filter((c) => c.endsWith('/start')).length, 1);
  } finally { await browser.close(); }
});

test('a started list does not stay "Not started" under "Your lists"', async () => {
  let now = list();
  const { browser, page } = await open((_method, path) => {
    if (path.endsWith('/start')) now = list({ status: 'running' });
    return { json: { list: now } };
  }, false, () => [now]);
  try {
    await see(page);
    await page.locator('[data-history-rows]', { hasText: 'Not started' }).waitFor();
    await page.locator('[data-start]').click();
    await page.locator('[data-history-rows]', { hasText: 'Running' }).waitFor({ timeout: 2000 });
  } finally { await browser.close(); }
});

test('a call refused for coming too fast is sent again, not shown to the buyer', async () => {
  let refused = 0;
  const { browser, page } = await open(() => refused++ ? { json: { list: list() } } : { status: 429, json: { error_code: 'rate_limited', message: 'Rate limit exceeded', details: { retry_after_seconds: 1 } } });
  try {
    await see(page);
    await page.locator('[data-quote]').waitFor();
    assert.equal(refused, 2);
    assert.equal(await page.locator('[data-upload-error]').isVisible(), false);
  } finally { await browser.close(); }
});

test('pricing again with another column deletes the upload it replaces', async () => {
  let n = 0;
  const { browser, page, calls } = await open((method, path) => path.endsWith('/delete') ? { json: { deleted: true } } : { json: { list: list({ id: `q${++n}`, columns: ['Name', 'Email'] }) } });
  try {
    await see(page);
    await page.locator('[data-quote]').waitFor();
    await page.selectOption('#list-column', '1');
    assert.equal(await page.locator('[data-current]').isVisible(), false);
    await see(page);
    await page.locator('[data-quote]').waitFor();
    await page.waitForFunction(() => !document.querySelector('[data-upload] button').hasAttribute('aria-busy'));
    assert.ok(calls.includes('POST /lists?check=email&column=1'));
    assert.deepEqual(calls.filter((c) => c.endsWith('/delete')), ['POST /lists/q1/delete']);
  } finally { await browser.close(); }
});

test('too little balance: nothing starts, and topping up is one click away', async () => {
  const { browser, page } = await open((method, path) => path.endsWith('/start')
    ? { status: 402, json: { error_code: 'insufficient_balance', message: 'This list can cost up to €0.06 and your balance is €0.01. Nothing was charged.' } }
    : { json: { list: list() } });
  try {
    await see(page);
    await page.locator('[data-start]').click();
    await page.locator('[data-current-error]').waitFor();
    assert.match(await page.locator('[data-current-error]').innerText(), /Nothing was charged\.$/);
    assert.equal(await page.locator('[data-topup]').getAttribute('href'), '/topup');
    assert.equal(await page.locator('[data-topup]').isVisible(), true);
  } finally { await browser.close(); }
});

test('a list that has not been started can be deleted, once, and the page is ready for another file', async () => {
  let stored = [];
  const { browser, page, calls } = await open((_method, path) => {
    if (path.endsWith('/delete')) { stored = []; return { json: { id: 'a', deleted: true } }; }
    stored = [list({ columns: ['Name', 'Email'] })];
    return { json: { list: stored[0] } };
  }, false, () => stored);
  const asked = [];
  page.on('dialog', (d) => { asked.push(d.message()); return asked.length === 1 ? d.dismiss() : d.accept(); });
  try {
    await see(page);
    await page.locator('[data-history-rows]', { hasText: 'Not started' }).waitFor();
    await page.locator('[data-delete]').click(); // "Cancel" deletes nothing
    assert.equal(calls.some((c) => c.endsWith('/delete')), false);
    await page.locator('[data-delete]').click();
    await page.locator('[data-current]').waitFor({ state: 'hidden' });
    await page.locator('[data-history]').waitFor({ state: 'hidden' });
    assert.deepEqual(asked, Array(2).fill('Delete this file? This cannot be undone.'));
    assert.equal(await page.locator('#list-file').inputValue(), '');
    assert.equal(await page.locator('[data-column-field]').isVisible(), false);
    // Pricing another file does not ask for the deleted one to be deleted again.
    await page.setInputFiles('#list-file', file);
    await see(page);
    await page.locator('[data-quote]').waitFor();
    assert.deepEqual(calls.filter((c) => c.endsWith('/delete')), ['POST /lists/a/delete']);
  } finally { await browser.close(); }
});
