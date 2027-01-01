// The first call after sign-up, with the API answered by the test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { chromium } from 'playwright';

const KEY = 'fixture-key-not-real';
const bundle = await build({ stdin: { contents: `import './src/scripts/signup'; import {initAnalytics} from './src/scripts/analytics'; initAnalytics();`, resolveDir: process.cwd() }, bundle: true, write: false, format: 'iife' });
const body = JSON.stringify({ capability_slug: 'iban-validate', inputs: { iban: 'SE45' }, max_price_cents: 1 });
const html = `<!doctype html><html><body>
<div data-signup data-api="https://api.strale.io" data-support="support@example.invalid" data-signup-tools='[]'>
<div data-signup-form-view><form data-signup-form><input id="signup-email" value="test@example.invalid"><input id="signup-name" value=""><button type="submit"><span data-spinner></span><span data-label>Get API key</span></button><div data-signup-error hidden><span></span></div></form></div>
<div data-signup-done hidden tabindex="-1"><span data-signup-key></span><span data-signup-balance></span><div data-signup-withheld hidden><p></p></div><button data-signup-copy><span></span><svg><use></use></svg></button><span data-signup-copy-status></span>
<section data-first-call data-slug="iban-validate" data-body='${body}'><button type="button" data-first-call-run><span data-spinner hidden></span><span data-label>Run it</span></button><div data-first-call-status hidden><svg><use></use></svg><p></p></div><div data-first-call-output hidden><pre><code></code></pre></div></section>
<pre id="copy">Authorization: Bearer <span>YOUR_API_KEY</span></pre></div>
</div><script>${bundle.outputFiles[0].text}</script></body></html>`;
const launch = () => chromium.launch(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {});

async function signedUp(browser, answer, key = KEY) {
  const page = await browser.newPage();
  const requests = [];
  page.on('request', (r) => requests.push(r));
  await page.route('https://strale.io/**', (r) => r.fulfill({ contentType: 'text/html', body: html }));
  await page.route('https://api.strale.io/**', (r) => r.request().url().endsWith('/v1/auth/register') ? r.fulfill({ json: { api_key: key, wallet_balance_cents: 200 } }) : r.fulfill({ json: {} }));
  await page.route('https://api.strale.io/v1/do', answer);
  await page.goto('https://strale.io/signup');
  await page.locator('[data-signup-form] button').click();
  await page.locator('[data-first-call-run]').waitFor({ state: 'visible' });
  return { page, requests, calls: () => requests.filter((r) => r.url().endsWith('/v1/do') && r.method() === 'POST') };
}

test('one click runs the free call with the new key, and the key goes nowhere else', async () => {
  const browser = await launch();
  try {
    const { page, requests, calls } = await signedUp(browser, (r) => r.fulfill({ json: { result: { status: 'completed', price_cents: 0, wallet_balance_cents: 200, output: { valid: true } } } }));
    assert.equal(calls().length, 0, 'nothing runs before the click');
    assert.equal(await page.locator('#copy').textContent(), `Authorization: Bearer ${KEY}`);
    await page.locator('[data-first-call-run]').dblclick();
    await page.locator('[data-first-call-output]').waitFor({ state: 'visible' });
    assert.equal(await page.locator('[data-first-call-status]').textContent(), 'It worked. The call was free. Your balance is €2.00.');
    assert.deepEqual(JSON.parse(await page.locator('[data-first-call-output] code').textContent()), { valid: true });
    const [call] = calls();
    assert.equal(call.headers().authorization, `Bearer ${KEY}`);
    assert.equal(call.postData(), body);
    for (const r of requests) {
      assert.ok(!r.url().includes(KEY), r.url());
      assert.ok(!(r.postData() ?? '').includes(KEY), r.url());
      if (!r.url().endsWith('/v1/do')) assert.ok(!JSON.stringify(r.headers()).includes(KEY), r.url());
    }
    assert.equal(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, location.href])).then((s) => s.includes(KEY)), false);
  } finally { await browser.close(); }
});

test('a second click while the call is running does not send a second call', async () => {
  const browser = await launch();
  try {
    let release; const gate = new Promise((r) => { release = r; });
    const { page, calls } = await signedUp(browser, async (r) => { await gate; await r.fulfill({ json: {} }); });
    await page.locator('[data-first-call-run]').click();
    await page.locator('[data-first-call-run][aria-busy=true]').waitFor();
    await page.locator('[data-first-call-run]').click({ force: true });
    release();
    await page.locator('[data-first-call-run]:not([aria-busy])').waitFor();
    assert.equal(calls().length, 1);
  } finally { await browser.close(); }
});

test('a failed call says so plainly, hides the old answer and can be run again', async () => {
  const browser = await launch();
  try {
    let n = 0;
    const { page } = await signedUp(browser, (r) => {
      n += 1;
      if (n === 1) return r.fulfill({ json: { result: { status: 'completed', price_cents: 0, wallet_balance_cents: 200, output: { valid: true } } } });
      if (n === 2) return r.abort();
      return r.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' });
    });
    const run = page.locator('[data-first-call-run]');
    const says = async (text) => page.locator('[data-first-call-status] p', { hasText: text }).waitFor({ state: 'visible' });
    await run.click(); await says('It worked.');
    await run.click(); await says('No answer came back.');
    assert.equal(await page.locator('[data-first-call-output]').isVisible(), false);
    await run.click(); await says('did not work this time');
    assert.equal(await run.textContent(), 'Run it again');
  } finally { await browser.close(); }
});
