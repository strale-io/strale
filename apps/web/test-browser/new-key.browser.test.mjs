// /new-key in a browser: the page's own markup and script, with the API answered here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { chromium } from 'playwright';

// The page's own markup, without Astro: everything between the card's tags, with the values filled in.
const source = readFileSync('src/pages/new-key.astro', 'utf8');
const card = source.slice(source.indexOf('<div class="card panel" data-new-key'), source.indexOf('<div class="card panel stack">'))
  .replace('data-api={API_BASE}', 'data-api="https://api.strale.io"').replace('data-support={SUPPORT}', 'data-support="support@example.invalid"')
  .replace(/data-ttl=\{\w+\}/, 'data-ttl="30"').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/href=\{[^}]*\}[^>]*>/g, 'href="#">').replace(/\{\w+\}/g, '30');
const bundle = await build({ stdin: { contents: `import './src/scripts/new-key'; import {initAnalytics} from './src/scripts/analytics'; initAnalytics();`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'iife' });
const html = `<!doctype html><html><head><style>[hidden]{display:none!important}</style></head><body>${card}<script>${bundle.outputFiles[0].text}</script></body></html>`;
const KEY = 'fixture-key-not-real';
const CODE = 'fixturecode';

async function open(answers) {
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});
  const page = await browser.newPage();
  const calls = [], urls = [];
  page.on('request', (r) => urls.push(r.url()));
  await page.route('https://strale.io/**', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await page.route('https://api.strale.io/**', async (r) => {
    const path = new URL(r.request().url()).pathname;
    calls.push({ path, body: r.request().postDataJSON() });
    const answer = answers[path.endsWith('/confirm') ? 'confirm' : 'ask'];
    return answer === 'no answer' ? r.abort() : r.fulfill(answer);
  });
  await page.goto('https://strale.io/new-key');
  return { browser, page, calls, urls };
}
const ok = { json: { message: 'sent', expires_in_minutes: 30 } };

test('a code is asked for, used, and the new key is shown once, with nothing in the address or storage', async () => {
  const { browser, page, calls, urls } = await open({ ask: ok, confirm: { json: { api_key: KEY } } });
  try {
    await page.fill('#new-key-email', ' ada@example.org ');
    await page.locator('[data-ask-form] button[type=submit]').dblclick();
    await page.locator('[data-code-view]').waitFor({ state: 'visible' });
    assert.match(await page.locator('[data-sent]').innerText(), /^If ada@example\.org has a Strale account, a code is on its way\./);
    await page.fill('#new-key-code', ` ${CODE.slice(0, 4)} ${CODE.slice(4)} `);
    await page.locator('[data-code-form] button[type=submit]').dblclick();
    await page.locator('[data-done-view]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-key]').innerText(), KEY);
    assert.equal(await page.locator('[data-code-view]').isVisible(), false);
    assert.deepEqual(calls, [
      { path: '/v1/auth/recover', body: { email: 'ada@example.org' } },
      { path: '/v1/auth/recover/confirm', body: { email: 'ada@example.org', token: CODE } },
    ]);
    assert.equal(await page.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length), 0);
    assert.equal(page.url(), 'https://strale.io/new-key');
    assert.ok(!urls.some((u) => u.includes(KEY) || u.includes(CODE) || u.includes('ada')));
  } finally { await browser.close(); }
});

test('a code from an earlier visit can be used, and a refused one can be replaced', async () => {
  const { browser, page, calls } = await open({ ask: ok, confirm: { status: 401, json: {} } });
  try {
    await page.fill('#new-key-email', 'ada@example.org');
    await page.locator('[data-have-code]').click();
    assert.equal(await page.locator('[data-sent]').isVisible(), false, 'nothing was sent');
    assert.equal(await page.inputValue('#new-key-code-email'), 'ada@example.org');
    await page.fill('#new-key-code', CODE);
    await page.locator('#new-key-code').press('Enter');
    await page.getByText('That code did not work.').waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'new-key-code', 'focus stays in the field');
    assert.equal(calls.length, 1);
    await page.locator('[data-new-code]').click();
    assert.equal(await page.locator('[data-ask-view]').isVisible(), true);
    assert.equal(await page.inputValue('#new-key-email'), 'ada@example.org');
  } finally { await browser.close(); }
});

test('no answer: asking says try again; using the code says that the old key may be gone', async () => {
  for (const confirm of ['no answer', { body: 'not json' }, { json: {} }, { status: 502, body: '' }]) {
    const { browser, page } = await open({ ask: 'no answer', confirm });
    try {
      await page.fill('#new-key-email', 'ada@example.org');
      await page.locator('[data-ask-form] button[type=submit]').click();
      await page.getByText('Could not reach the server. Please try again.').waitFor();
      await page.locator('[data-have-code]').click();
      await page.fill('#new-key-code', CODE);
      await page.locator('[data-code-form] button[type=submit]').click();
      await page.getByText('your old one may have stopped working').waitFor();
      assert.equal(await page.locator('[data-code-form] button[type=submit]').isEnabled(), true);
      assert.equal(await page.locator('[data-done-view]').isVisible(), false);
    } finally { await browser.close(); }
  }
});
