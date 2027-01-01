// WCAG 1.4.10 (no sideways page scroll on a phone) and 1.4.11 (a focus ring that shows on the
// deep-violet sections), against dist/. Both failed on the live site on 2026-12-23.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { chromium } from 'playwright';

const TYPES = { '.css': 'text/css', '.js': 'text/javascript', '.ttf': 'font/ttf', '.woff2': 'font/woff2', '.html': 'text/html' };

async function open(browser, path, width, colorScheme = 'light') {
  const page = await browser.newPage({ viewport: { width, height: 844 }, reducedMotion: 'reduce', colorScheme });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== 'https://fixture.invalid') return route.abort();
    const file = url.pathname === '/' ? '/index.html' : extname(url.pathname) ? url.pathname : `${url.pathname}.html`;
    try { await route.fulfill({ body: await readFile(resolve('dist', `.${file}`)), contentType: TYPES[extname(file)] ?? 'application/octet-stream' }); }
    catch { await route.fulfill({ status: 404, body: '' }); }
  });
  await page.goto(`https://fixture.invalid${path}`);
  await page.evaluate(() => document.fonts.ready);
  return page;
}

test('pages with tables do not scroll sideways at phone widths', async () => {
  const browser = await chromium.launch();
  try {
    for (const width of [320, 375, 390]) for (const path of ['/pricing', '/docs', '/docs/mcp', '/docs/n8n']) {
      const page = await open(browser, path, width);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 0, `${path} at ${width}px`);
      await page.close();
    }
  } finally { await browser.close(); }
});

test('the focus ring has 3:1 contrast on the deep-violet sections, in both themes', async () => {
  const browser = await chromium.launch();
  try {
    for (const scheme of ['light', 'dark']) for (const [path, sections] of [['/', ['.stage', '.cta']], ['/pricing', ['.cta-band']]]) {
      const page = await open(browser, path, 1280, scheme);
      for (const section of sections) {
        const ratios = await page.evaluate(sel => {
          const lum = c => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(v => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
          const root = document.querySelector(sel);
          // The ring sits outside the element, so it is seen against the nearest painted ancestor.
          const behind = el => { let n = el.parentElement; while (/, 0\)$|transparent/.test(getComputedStyle(n).backgroundColor)) n = n.parentElement; return lum(getComputedStyle(n).backgroundColor); };
          return [...root.querySelectorAll('a, button, input, select, textarea, [tabindex="0"]')].map(el => {
            el.focus({ focusVisible: true });
            const s = getComputedStyle(el);
            const ring = lum(s.outlineColor), bg = behind(el);
            return { el: el.className || el.tagName, style: s.outlineStyle, ratio: (Math.max(ring, bg) + 0.05) / (Math.min(ring, bg) + 0.05) };
          });
        }, section);
        assert.ok(ratios.length > 0, `${path} ${section}: nothing focusable found`);
        for (const r of ratios) assert.ok(r.style !== 'none' && r.ratio >= 3, `${path} ${section} ${scheme}: ${JSON.stringify(r)}`);
      }
      await page.close();
    }
  } finally { await browser.close(); }
});

test('every docs section sits in the docs layout, whatever the markup before it', async () => {
  const browser = await chromium.launch();
  try {
    for (const path of ['/docs', '/docs/mcp', '/docs/api', '/docs/x402', '/docs/sdks', '/docs/n8n']) {
      const page = await open(browser, path, 1280);
      const stray = await page.evaluate(() => [...document.querySelectorAll('main section[id]')].filter(s => !s.parentElement.classList.contains('docs-body')).map(s => s.id));
      assert.deepEqual(stray, [], path);
      await page.close();
    }
  } finally { await browser.close(); }
});
