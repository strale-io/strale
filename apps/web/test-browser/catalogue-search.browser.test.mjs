// The /tools search box, against dist/ (build first). Plain phrases, plurals and typos find tools,
// best match first; nothing typed leaves the page; on a phone the result count is brought into view.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright';
import { build } from 'esbuild';

const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.webp': 'image/webp', '.html': 'text/html' };

async function open(browser, path, width = 1366) {
  const page = await browser.newPage({ viewport: { width, height: 700 }, reducedMotion: 'reduce' });
  const requests = [];
  page.on('request', (r) => requests.push(`${r.url()} ${r.postData() ?? ''}`));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://fixture.invalid') return route.abort();
    const file = url.pathname === '/' ? '/index.html' : extname(url.pathname) ? url.pathname : `${url.pathname}.html`;
    try { await route.fulfill({ body: await readFile(resolve('dist', `.${file}`)), contentType: TYPES[extname(file)] ?? 'application/octet-stream' }); }
    catch { await route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`https://fixture.invalid${path}`);
  return { page, requests };
}

// Visible tool cards, in the order they are on the page.
const shown = (page) => page.$$eval('[data-catalogue] li.card-tool', (els) => els.filter((e) => e.offsetParent).map((e) => e.querySelector('a').getAttribute('href').split('/').pop()));
const search = async (page, q) => { await page.fill('#q', q); await page.press('#q', 'Enter'); return shown(page); };

test('phrases, plurals, typos and slugs find the tool, best match first', async () => {
  const browser = await chromium.launch();
  try {
    const { page, requests } = await open(browser, '/tools');
    const all = await shown(page);
    for (const [q, first] of [['AI act', 'eu-ai-act-classify'], ['iban_validate', 'iban-validate'], ['iban validaton', 'iban-validate'], ['invoices', 'invoice-validate']]) {
      assert.equal((await search(page, q))[0], first, q);
    }
    assert.ok((await search(page, 'AI act')).length < 10, 'letters inside other words must not match');
    assert.ok((await search(page, 'email validation')).includes('email-validate-bulk'), 'a name with every word stays');
    assert.ok((await search(page, 'swed')).length > 0, 'a word still being typed');
    assert.deepEqual(await search(page, 'zzzqqq'), []);
    assert.equal(await page.isVisible('[data-empty]'), true);
    assert.match(page.url(), /\?q=zzzqqq$/);
    // Clearing puts every card back in its group, in the order it had.
    await page.click('[data-clear]');
    assert.deepEqual(await shown(page), all);
    assert.equal(await page.isVisible('[data-results]'), false);
    assert.equal(requests.some((r) => /zzzqqq|swed|emial|markdown\+|q=/.test(r)), false, 'typed text must not be sent');
  } finally { await browser.close(); }
});

test('filters still apply to a search, and a link with a search opens on it', async () => {
  const browser = await chromium.launch();
  try {
    const { page } = await open(browser, '/tools?q=validate&free=1');
    const free = await shown(page);
    assert.ok(free.length > 0);
    assert.equal(await page.$$eval('[data-results] li', (els) => els.every((e) => e.dataset.free === '1')), true);
    await page.uncheck('input[name="free"]');
    assert.ok((await shown(page)).length > free.length);
  } finally { await browser.close(); }
});

test('below two columns, submit, a job tap and arriving with a search bring the count into view', async () => {
  const browser = await chromium.launch();
  try {
    const top = (page) => page.$eval('[data-count]', (e) => e.getBoundingClientRect().top);
    const inView = async (page, what) => { const y = await top(page); assert.ok(y >= 56 && y < 200, `${what}: count at ${y}`); };

    const arrival = await open(browser, '/tools?q=iban', 390);
    await arrival.page.waitForFunction(() => scrollY > 0);
    await inView(arrival.page, 'arrival');
    // A reload keeps the reader's place instead of jumping.
    await arrival.page.evaluate(() => scrollTo(0, 0));
    await arrival.page.reload();
    assert.equal(await arrival.page.evaluate(() => scrollY), 0);

    const { page } = await open(browser, '/tools', 390);
    assert.equal(await page.evaluate(() => scrollY), 0);
    await page.fill('#q', 'iban');
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => scrollY), 0, 'typing alone does not scroll');
    await page.press('#q', 'Enter');
    await inView(page, 'submit');
    await page.evaluate(() => scrollTo(0, 0));
    await page.click('[data-job]:nth-of-type(2)');
    await inView(page, 'job tap');

    const wide = await open(browser, '/tools?q=iban', 1366);
    await wide.page.waitForLoadState('load');
    assert.equal(await wide.page.evaluate(() => scrollY), 0);
  } finally { await browser.close(); }
});

const bundle = await build({ entryPoints: ['src/lib/catalogue-search.ts'], bundle: true, write: false, format: 'esm' });
const { createCatalogueSearch } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const tool = (slug, name, description, geography = 'global') => ({ type: 'capability', slug, name, description, category: 'data', geography, search_tags: [], text: `${name} ${slug} ${description}`.toLowerCase() });

test('a country shows its own tools and literal matches, never every company tool', () => {
  const search = createCatalogueSearch([
    tool('company-enrich', 'Company Enrichment', 'Company data from a domain'),
    tool('company-news', 'Company News', 'News about a company, data included'),
    tool('german-company-data', 'German Company Data', 'Company data from the German register', 'DE'),
    tool('dutch-bsn-validate', 'BSN Validation', 'Check a Dutch citizen number', 'NL'),
    tool('vat-format-validate', 'VAT Format Validation', 'Formats for Dutch and Danish VAT numbers'),
    tool('code-review', 'Code Review', 'Review code for faults'),
  ]);
  const slugs = (q) => search(q).map((i) => i.slug);
  assert.deepEqual(slugs('dutch'), ['dutch-bsn-validate', 'vat-format-validate']);
  assert.deepEqual(slugs('denmark'), []);
  assert.deepEqual(slugs('germany'), ['german-company-data']);
  assert.equal(slugs('company info germany')[0], 'german-company-data');
  assert.equal(slugs('company data germany')[0], 'german-company-data');
  assert.deepEqual(slugs('c++'), []);
  assert.deepEqual(slugs('c#'), []);
});
