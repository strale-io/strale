// Small page faults from a UX walk, against dist/ (build first): the try-it box, the sign-up success
// card, phone field sizes, tap targets, the 404 buttons, country links and two button labels.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright';

const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.webp': 'image/webp', '.html': 'text/html' };

/** `api` answers calls to the API, by path: [status, body]. */
async function open(browser, path, { width = 1366, api = () => [404, {}] } = {}) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  const sent = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.startsWith('/v1/')) {
      sent.push(route.request().postDataJSON());
      const [status, body] = api(url.pathname, sent.length);
      return route.fulfill({ status, json: body, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    }
    if (url.origin !== 'https://fixture.invalid') return route.abort();
    const file = url.pathname === '/' ? '/index.html' : extname(url.pathname) ? url.pathname : `${url.pathname}.html`;
    try { await route.fulfill({ body: await readFile(resolve('dist', `.${file}`)), contentType: TYPES[extname(file)] ?? 'application/octet-stream' }); }
    catch { await route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`https://fixture.invalid${path}`);
  return { page, sent };
}

const run = async (page, text) => {
  if (text !== undefined) await page.fill('#try-inputs', text);
  await page.click('[data-try] button[type="submit"]');
  await page.waitForFunction(() => !document.querySelector('[data-try] button[type="submit"]').hasAttribute('aria-busy'));
  return page.textContent('[data-try-status]');
};

test('try it: no stale answer, the example on bad JSON, curly quotes, and the fix as the headline', async () => {
  const browser = await chromium.launch();
  try {
    const answers = [[200, { result: { status: 'completed', output: { valid: true } } }], [200, { result: { status: 'completed' } }], [400, { message: 'Missing iban.', details: { fix: "Send 'iban' in inputs." } }], [400, { message: 'Missing iban.' }], [429, { message: 'Monthly free limit reached.', details: { fix: 'Retry next month.' } }], [400, { message: 'Too long.', details: { fix: 'Correct the request fields according to the validation message and resend the request.' } }]];
    const { page, sent } = await open(browser, '/tools/iban-validate', { api: (_p, n) => answers[n - 1] });
    const example = JSON.parse(await page.inputValue('#try-inputs'));
    await run(page);
    assert.equal(await page.isVisible('[data-try-output]'), true);

    const bad = await run(page, '{"iban": ');
    assert.equal(await page.isVisible('[data-try-output]'), false, 'the earlier answer is gone');
    assert.ok(bad.includes(`Example: ${JSON.stringify(example)}`), bad);
    assert.equal(await page.inputValue('#try-inputs'), '{"iban": ', 'typed text is kept');

    await run(page, '{\u201Ciban\u201D: \u201CSE123\u201D}');
    assert.deepEqual(sent.at(-1).inputs, { iban: 'SE123' });
    // Curly quotes inside a value that already parses are left alone.
    assert.equal(await run(page, '{"iban": "\u201CSE\u201D"}'), "Send 'iban' in inputs. Nothing was charged.");
    assert.deepEqual(sent.at(-1).inputs, { iban: '\u201CSE\u201D' });
    assert.equal(await run(page), 'The API answered 400: Missing iban. Nothing was charged.');
    assert.equal(await run(page), 'Monthly free limit reached. Retry next month. Nothing was charged.');
    assert.equal(await run(page), 'Too long. Correct the request fields according to the validation message and resend the request. Nothing was charged.');
    assert.equal(await page.getAttribute('#try-inputs', 'autocorrect'), 'off');
  } finally { await browser.close(); }
});

test('sign-up shows the account address and asks before leaving until the key is copied', async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await open(browser, '/signup', { api: () => [200, { email: 'typo@gmial.example', api_key: 'fixture-key-not-real', wallet_balance_cents: 200 }] });
    const asks = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
    assert.equal(await asks(), false, 'nothing to lose before sign-up');
    await page.fill('#signup-email', 'typo@gmial.example');
    await page.click('[data-signup-form] button');
    await page.locator('[data-signup-done]').waitFor({ state: 'visible' });
    assert.equal(await page.textContent('[data-signup-email]'), 'typo@gmial.example');
    assert.equal(await page.isVisible('[data-signup-account]'), true);
    assert.equal(await asks(), true);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://fixture.invalid' });
    await page.click('[data-signup-copy]');
    await page.waitForFunction(() => document.querySelector('[data-signup-copy] span').textContent === 'Copied');
    assert.equal(await asks(), false);
  } finally { await browser.close(); }
});

test('phone: 16px fields, a footer logo that can be tapped, and the buttons and links', async () => {
  const browser = await chromium.launch();
  try {
    for (const [path, fields] of [['/tools/iban-validate', ['#try-inputs']], ['/tools', ['#q', '#country']], ['/signup', ['#signup-email']]]) {
      const { page } = await open(browser, path, { width: 390 });
      for (const f of fields) assert.equal(await page.$eval(f, (e) => getComputedStyle(e).fontSize), '16px', `${path} ${f}`);
      const logo = await page.locator('.footer-brand .brand').boundingBox();
      assert.ok(logo.height >= 24 && logo.width < 200, `${path}: logo link ${logo.width} x ${logo.height}`);
      await page.close();
    }
    const { page: free } = await open(browser, '/tools/iban-validate', { width: 390 });
    assert.ok((await free.locator('.related-list a').first().boundingBox()).height >= 24);
    const { page: paid } = await open(browser, '/tools/eu-ai-act-classify');
    assert.equal(await paid.getByText('Copy the call').count(), 0);
    assert.equal(await paid.getByRole('link', { name: 'Already have a key? See the call' }).count(), 1);

    const { page: missing } = await open(browser, '/404', { width: 390 });
    const boxes = await missing.$$eval('.page-head a.btn', (els) => els.map((e) => e.getBoundingClientRect().toJSON()));
    assert.ok(boxes.every((b, i) => boxes.slice(i + 1).every((o) => o.left >= b.right + 8 || o.top >= b.bottom + 8 || b.top >= o.bottom + 8)), 'the buttons have space between them');

    const { page: company } = await open(browser, '/company-data', { width: 390 });
    const link = company.locator('.country-link').first();
    assert.match(await link.getAttribute('href'), /^\/company-data\/[a-z-]+$/);
    assert.ok((await link.boundingBox()).y < (await company.locator('.matrix-card').first().boundingBox()).y);
    assert.equal(await company.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  } finally { await browser.close(); }
});
