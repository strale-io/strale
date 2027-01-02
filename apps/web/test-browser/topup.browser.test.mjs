// Browser tests for /topup's wiring (src/scripts/topup.ts), against a built dist/ served locally.
// Every request leaving the page is intercepted: the Strale API is mocked with page.route and
// anything else is aborted, so nothing reaches production. Timers are driven with page.clock.
//
//   npm run build:preview-data            (or any build into dist/)
//   npm run test:browser                  (needs Chromium: npx playwright install chromium)
//   PLAYWRIGHT_PATH=/path/to/playwright npm run test:browser   to use another Playwright install
//
// Not part of `npm test`: that runs before any build and without a browser.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const web = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(web, "dist");
const require = createRequire(import.meta.url);
const { chromium } = process.env.PLAYWRIGHT_PATH ? require(resolve(process.env.PLAYWRIGHT_PATH)) : require("playwright");
const API = "https://api.strale.io"; // the build's API_BASE (STRALE_API_BASE unset)
const KEY_STORE = "strale_topup_api_key";
// The offers' launch switch, read from the source and not from the build: with the switch on, a build
// without the offers fails the test below instead of quietly skipping the offer tests.
const OFFERS_LIVE = /const TOPUP_OFFERS_LIVE = 1;/.test(readFileSync(join(web, "../api/src/lib/pricing-constants.ts"), "utf8"));
const offersOnly = { skip: OFFERS_LIVE ? false : "TOPUP_OFFERS_LIVE is off" };

const TYPES = { ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript", ".svg": "image/svg+xml", ".webp": "image/webp", ".woff2": "font/woff2", ".ico": "image/x-icon" };
let server;
let base;
let browser;

before(async () => {
  if (!existsSync(join(dist, "topup.html"))) throw new Error("dist/topup.html is missing: build the site first (npm run build:preview-data)");
  // The mocks answer for API; a build made with another STRALE_API_BASE would call a host they do not cover.
  const builtApi = readFileSync(join(dist, "topup.html"), "utf8").match(/data-api="([^"]+)"/)?.[1];
  if (builtApi !== API) throw new Error(`dist/ was built for API base ${builtApi ?? "(none found)"}, but these tests mock ${API}: rebuild with STRALE_API_BASE unset`);
  // Serves dist/ the way Cloudflare Pages does for build.format "file": /topup → topup.html.
  server = createServer((req, res) => {
    const clean = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const file = [clean.slice(1), `${clean.slice(1)}.html`].map((c) => join(dist, c)).find((p) => p.startsWith(dist) && existsSync(p) && statSync(p).isFile());
    if (!file) return res.writeHead(404).end("not found");
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  server?.close();
});

const AUTO_TOPUP_OFF = { enabled: false, threshold_cents: null, amount_cents: null, card: null, last_status: null, last_error: null };
const json = (body, status = 200) => ({ status, contentType: "application/json", body: JSON.stringify(body) });
const deferred = () => {
  let release;
  const promise = new Promise((r) => (release = r));
  return { promise, release };
};
const waitFor = async (fn, ms = 5000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("timed out waiting");
};

/**
 * A page whose API answers come from `handler({ method, path, key })`, which returns a route.fulfill
 * argument, or a promise of one. Requests are recorded; anything not local and not the API is aborted.
 */
async function openPage(handler, { storedKey, query = "", clock = false, contextOptions = {} } = {}) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, ...contextOptions });
  const page = await context.newPage();
  const calls = [];
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin === base) return route.continue();
    if (url.origin === API) {
      const key = (route.request().headers().authorization ?? "").replace(/^Bearer /, "");
      calls.push({ method: route.request().method(), path: url.pathname, key, body: route.request().postData() });
      // With the top-up offers switched on, the page also reads the auto top-up status. These tests
      // are about balance and activity, so it answers "off" here and never reaches their handlers.
      if (url.pathname === "/v1/wallet/auto-topup") return route.fulfill(json(AUTO_TOPUP_OFF)).catch(() => {});
      const answer = await handler({ method: route.request().method(), path: url.pathname, key });
      return route.fulfill(answer).catch(() => {});
    }
    if (url.hostname === "checkout.stripe.com") return route.fulfill({ status: 200, contentType: "text/html", body: "<title>checkout stub</title>" });
    return route.abort();
  });
  if (storedKey) await context.addInitScript(([k, v]) => { try { if (!sessionStorage.getItem("seeded")) { sessionStorage.setItem(k, v); sessionStorage.setItem("seeded", "1"); } } catch {} }, [KEY_STORE, storedKey]);
  if (clock) await page.clock.install();
  await page.goto(`${base}/topup${query}`);
  return { context, page, calls, errors };
}
const visible = (page, sel) => page.$eval(sel, (el) => !el.hidden && !el.closest("[hidden]"));
/** The balance a visitor sees: the amount's text only while its block is shown, else null. */
const balanceText = async (page) => ((await visible(page, "[data-balance-value]")) ? page.textContent("[data-balance-amount]") : null);
/** Neither balance error line is showing. */
const noBalanceError = async (page) => !(await visible(page, "[data-balance-error]")) && !(await visible(page, "[data-balance-unavailable]"));

test("a slow answer for the old key never overwrites the new key's balance (active-key guard)", async () => {
  const slowA = deferred();
  const { context, page, calls, errors } = await openPage(async ({ path, key }) => {
    if (path === "/v1/wallet/balance" && key === "sk_live_a") { await slowA.promise; return json({ balance_cents: 111, currency: "EUR" }); }
    if (path === "/v1/wallet/balance") return json({ balance_cents: 999, currency: "EUR" });
    return json({ transactions: [] });
  }, { storedKey: "sk_live_a" });
  try {
    await waitFor(() => calls.some((c) => c.key === "sk_live_a"));
    await page.click("[data-clear-key]");
    await page.fill("#topup-key", "sk_live_b");
    await page.click("[data-key-form] button");
    await page.waitForSelector("[data-balance-value]:not([hidden])");
    assert.equal(await balanceText(page), "€9.99");
    slowA.release();
    await waitFor(() => calls.filter((c) => c.path === "/v1/wallet/transactions" && c.key === "sk_live_b").length > 0);
    await page.waitForTimeout(300);
    assert.equal(await balanceText(page), "€9.99", "A's late answer was discarded");
    assert.equal(await page.evaluate((k) => sessionStorage.getItem(k), KEY_STORE), "sk_live_b");
    assert.equal(calls.filter((c) => c.path === "/v1/wallet/transactions" && c.key === "sk_live_a").length, 0, "no activity is loaded for the abandoned key");
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("an older balance request for the same key cannot overwrite a newer one", async () => {
  const first = deferred();
  let n = 0;
  const { context, page, calls } = await openPage(async ({ path }) => {
    if (path === "/v1/wallet/balance") {
      n += 1;
      if (n === 1) { await first.promise; return json({ balance_cents: 100, currency: "EUR" }); }
      return json({ balance_cents: 500, currency: "EUR" });
    }
    return json({ transactions: [] });
  }, { storedKey: "sk_live_k", query: "?status=success", clock: true });
  try {
    await waitFor(() => n === 1);
    await page.clock.runFor(2000); // the first poll tick sends a second balance request
    await waitFor(() => n === 2);
    await page.waitForSelector("[data-balance-value]:not([hidden])");
    assert.equal(await balanceText(page), "€5.00");
    first.release();
    await waitFor(() => calls.some((c) => c.path === "/v1/wallet/transactions"));
    await page.waitForTimeout(300);
    assert.equal(await balanceText(page), "€5.00", "the first, slower answer was discarded");
  } finally {
    await context.close();
  }
});

test("a 401 drops the restored key when it is the current answer", async () => {
  const { context, page } = await openPage(async ({ path }) => {
    if (path === "/v1/wallet/balance") return json({ error_code: "unauthorized", message: "Invalid API key." }, 401);
    return json({ transactions: [] });
  }, { storedKey: "sk_live_revoked" });
  try {
    await page.waitForSelector("[data-key-error]:not([hidden])");
    assert.equal(await page.textContent("[data-key-error] span"), "Your saved API key is no longer valid. Paste a current one to continue.");
    assert.equal(await visible(page, "[data-key-entry]"), true);
    assert.equal(await visible(page, "[data-amount-card]"), false);
    assert.equal(await page.evaluate((k) => sessionStorage.getItem(k), KEY_STORE), null);
  } finally {
    await context.close();
  }
});

test("a stale 401 for an abandoned key does not drop the key now in use", async () => {
  const slowA = deferred();
  const { context, page, calls } = await openPage(async ({ path, key }) => {
    if (path === "/v1/wallet/balance" && key === "sk_live_a") { await slowA.promise; return json({ error_code: "unauthorized", message: "Invalid API key." }, 401); }
    if (path === "/v1/wallet/balance") return json({ balance_cents: 999, currency: "EUR" });
    return json({ transactions: [] });
  }, { storedKey: "sk_live_a" });
  try {
    await waitFor(() => calls.some((c) => c.key === "sk_live_a"));
    await page.click("[data-clear-key]");
    await page.fill("#topup-key", "sk_live_b");
    await page.click("[data-key-form] button");
    await page.waitForSelector("[data-balance-value]:not([hidden])");
    slowA.release();
    await page.waitForTimeout(400);
    assert.equal(await visible(page, "[data-key-active]"), true, "B stays active");
    assert.equal(await visible(page, "[data-key-error]"), false);
    assert.equal(await balanceText(page), "€9.99", "B's balance is still shown, not wiped by A's 401");
    assert.equal(await noBalanceError(page), true);
    assert.equal(await page.evaluate((k) => sessionStorage.getItem(k), KEY_STORE), "sk_live_b");
  } finally {
    await context.close();
  }
});

test("a stale 401 for the same key is ignored when a newer request for it succeeds", async () => {
  const first = deferred();
  let n = 0;
  const { context, page, calls } = await openPage(async ({ path }) => {
    if (path !== "/v1/wallet/balance") return json({ transactions: [] });
    n += 1;
    if (n === 1) { await first.promise; return json({ error_code: "unauthorized", message: "Invalid API key." }, 401); }
    return json({ balance_cents: 500, currency: "EUR" });
  }, { storedKey: "sk_live_k", query: "?status=success", clock: true });
  try {
    await waitFor(() => n === 1);
    await page.clock.runFor(2000); // the first poll tick sends a newer balance request for the same key
    await waitFor(() => n === 2);
    await page.waitForSelector("[data-balance-value]:not([hidden])");
    first.release();
    await waitFor(() => calls.filter((c) => c.path === "/v1/wallet/transactions").length >= 2);
    await page.waitForTimeout(300);
    assert.equal(await visible(page, "[data-key-active]"), true, "the key is kept");
    assert.equal(await visible(page, "[data-key-error]"), false);
    assert.equal(await balanceText(page), "€5.00");
    assert.equal(await noBalanceError(page), true);
    assert.equal(await page.evaluate((k) => sessionStorage.getItem(k), KEY_STORE), "sk_live_k");
  } finally {
    await context.close();
  }
});

test("balance and activity requests have separate counters: a newer balance request does not void a slower activity answer", async () => {
  const gate = { balance: [], transactions: [] };
  const answer = { balance: [100, 200], transactions: ["first", "second"] };
  const { context, page } = await openPage(async ({ path }) => {
    const kind = path === "/v1/wallet/balance" ? "balance" : "transactions";
    const i = gate[kind].length;
    const d = deferred();
    gate[kind].push(d);
    // The first balance answers at once; every other request waits until the test releases it.
    if (!(kind === "balance" && i === 0)) await d.promise;
    return kind === "balance"
      ? json({ balance_cents: answer.balance[i], currency: "EUR" })
      : json({ transactions: [{ id: String(i), amount_cents: 100, type: "top_up", description: answer.transactions[i], created_at: "2026-11-01T10:00:00Z" }] });
  }, { storedKey: "sk_live_k", query: "?status=success", clock: true });
  try {
    await waitFor(() => gate.transactions.length === 1); // load: balance done, first activity still loading
    await page.clock.runFor(2000); // poll tick: a second balance request starts while the activity is pending
    await waitFor(() => gate.balance.length === 2);
    gate.transactions[0].release();
    await page.waitForSelector("[data-activity-list]:not([hidden])", { timeout: 5000 });
    assert.equal(await page.textContent("[data-activity-list] .activity-desc"), "first", "the activity answer landed despite the newer balance request");
    gate.balance[1].release();
    await waitFor(async () => (await balanceText(page)) === "€2.00");
    await waitFor(() => gate.transactions.length === 2);
    gate.transactions[1].release();
    await waitFor(async () => (await page.textContent("[data-activity-list] .activity-desc")) === "second");
    assert.equal(await visible(page, "[data-activity-loading]"), false);
  } finally {
    await context.close();
  }
});

test("checkout goes to the API's https checkout_url, and nowhere else", async () => {
  let checkoutUrl = "https://checkout.stripe.com/c/pay/cs_test_fixture";
  const { context, page, calls } = await openPage(async ({ path }) => {
    if (path === "/v1/wallet/balance") return json({ balance_cents: 1234, currency: "EUR" });
    if (path === "/v1/wallet/transactions") return json({ transactions: [] });
    if (path === "/v1/wallet/topup") return json({ checkout_url: checkoutUrl, session_id: "cs_test_fixture", amount_cents: 2500 });
    return json({}, 404);
  }, { storedKey: "sk_live_k" });
  try {
    await page.waitForSelector("[data-amount-card]:not([hidden])");
    // A non-https URL is refused: no navigation, an error instead.
    checkoutUrl = "http://evil.example/pay";
    await page.click("[data-continue]");
    await page.waitForSelector("[data-submit-error]:not([hidden])");
    assert.match(await page.textContent("[data-submit-error] span"), /not a secure address/);
    assert.equal(new URL(page.url()).pathname, "/topup");
    checkoutUrl = "javascript:alert(1)";
    await page.click("[data-continue]");
    await page.waitForTimeout(300);
    assert.equal(new URL(page.url()).pathname, "/topup");
    // The real shape: follow it.
    checkoutUrl = "https://checkout.stripe.com/c/pay/cs_test_fixture";
    await Promise.all([page.waitForURL("https://checkout.stripe.com/**"), page.click("[data-continue]")]);
    assert.equal(page.url(), "https://checkout.stripe.com/c/pay/cs_test_fixture");
    const posts = calls.filter((c) => c.path === "/v1/wallet/topup");
    assert.equal(posts.length, 3);
    for (const p of posts) {
      assert.equal(p.method, "POST");
      assert.equal(p.key, "sk_live_k");
      assert.deepEqual(JSON.parse(p.body), { amount_cents: 2500 });
    }
  } finally {
    await context.close();
  }
});

test("the page offers the bonus and auto top-up exactly when the launch switch is on", () => {
  const html = readFileSync(join(dist, "topup.html"), "utf8");
  for (const part of ["data-offers=", "data-bonus-now", "data-auto-enable", "data-auto-setup"]) {
    assert.equal(html.includes(part), OFFERS_LIVE, `${part} in dist/topup.html (rebuild the site if the switch changed)`);
  }
});

test("a suggested amount shows its bonus and is what checkout asks for; auto top-up is one press away", async () => {
  const { context, page, calls } = await openPage(async ({ path }) => {
    if (path === "/v1/wallet/balance") return json({ balance_cents: 1234, currency: "EUR" });
    if (path === "/v1/wallet/transactions") return json({ transactions: [] });
    if (path === "/v1/wallet/topup") return json({ checkout_url: "https://checkout.stripe.com/c/pay/cs_test_fixture", session_id: "cs_test_fixture" });
    return json({}, 404);
  }, { storedKey: "sk_live_k" });
  try {
    await page.waitForSelector("[data-amount-card]:not([hidden])");
    assert.equal(await page.textContent('[data-amount][aria-pressed="true"]'), "€25.00");
    for (const [cents, bonus] of [[2500, ""], [10000, "€10.00"], [25000, "€25.00"], [50000, "€75.00"]]) {
      await page.click(`[data-amount="${cents}"]`);
      assert.equal(await page.getAttribute(`[data-amount="${cents}"]`, "aria-pressed"), "true");
      if (OFFERS_LIVE) assert.equal(await page.textContent("[data-bonus-now]"), bonus && `This top-up adds ${bonus} bonus credit.`);
    }
    if (OFFERS_LIVE) {
      await page.click("[data-auto-setup]");
      assert.equal(await page.evaluate(() => document.activeElement?.hasAttribute("data-auto-enable")), true);
      assert.equal(await page.isChecked("[data-auto-enable]"), false, "the button never switches it on by itself");
      await page.check("[data-auto-enable]");
    }
    await Promise.all([page.waitForURL("https://checkout.stripe.com/**"), page.click("[data-continue]")]);
    const post = calls.find((c) => c.path === "/v1/wallet/topup");
    assert.deepEqual(JSON.parse(post.body), { amount_cents: 50000, ...(OFFERS_LIVE ? { auto_topup: { threshold_cents: 1000, amount_cents: 50000 } } : {}) });
  } finally {
    await context.close();
  }
});

for (const [name, contextOptions] of [
  ["on a phone, after a tap", { viewport: { width: 375, height: 700 }, hasTouch: true, isMobile: true }],
  ["with the option already in view", { viewport: { width: 1280, height: 1600 } }],
  ["with reduced motion", { reducedMotion: "reduce" }],
]) {
  test(`"Set up with your next top-up" visibly highlights the option for a moment, ${name}`, offersOnly, async () => {
    const { context, page } = await openPage(async ({ path }) =>
      path === "/v1/wallet/balance" ? json({ balance_cents: 1234, currency: "EUR" }) : json({ transactions: [] }), { storedKey: "sk_live_k", contextOptions });
    try {
      await page.waitForSelector("[data-auto-setup]:not([hidden])");
      const look = () => page.$eval("[data-auto-option]", (el) => {
        const { backgroundColor, boxShadow } = getComputedStyle(el);
        const { top, bottom } = el.getBoundingClientRect();
        return { painted: `${backgroundColor} ${boxShadow}`, onScreen: top < innerHeight && bottom > 0 };
      });
      const idle = (await look()).painted;
      assert.match(idle, / none$/, "no ring before the press");
      const height = await page.$eval("[data-auto-option]", (el) => el.offsetHeight);
      await (contextOptions.hasTouch ? page.tap("[data-auto-setup]") : page.click("[data-auto-setup]"));
      if (contextOptions.reducedMotion) assert.match((await look()).painted, /^rgb\(/, "shown at once, without a fade");
      await waitFor(async () => /^rgb\(.* 0px 0px 0px 8px/.test((await look()).painted));
      assert.equal((await look()).onScreen, true);
      assert.equal(await page.$eval("[data-auto-option]", (el) => el.offsetHeight), height, "nothing moves");
      await waitFor(async () => (await look()).painted === idle);
    } finally {
      await context.close();
    }
  });
}

test("auto top-up above its limit is refused on the page, in euros, and nothing is sent", offersOnly, async () => {
  const { context, page, calls } = await openPage(async ({ path }) =>
    path === "/v1/wallet/balance" ? json({ balance_cents: 1234, currency: "EUR" }) : json({ transactions: [] }), { storedKey: "sk_live_k" });
  try {
    await page.waitForSelector("[data-amount-card]:not([hidden])");
    await page.fill("#custom-amount", "1500");
    await page.check("[data-auto-enable]");
    await page.click("[data-continue]");
    assert.match(await page.textContent("[data-amount-error] span"), /^Automatic top-up is limited to €1000\.00 at a time\./);
    assert.equal(calls.some((c) => c.path === "/v1/wallet/topup"), false);
    await page.uncheck("[data-auto-enable]");
    assert.equal(await visible(page, "[data-amount-error]"), false, "unticking clears it");
  } finally {
    await context.close();
  }
});

test("after Stripe returns, polling stops after five attempts", async () => {
  const { context, page, calls } = await openPage(async ({ path }) => {
    if (path === "/v1/wallet/balance") return json({ balance_cents: 1234, currency: "EUR" });
    return json({ transactions: [] });
  }, { storedKey: "sk_live_k", query: "?status=success&session_id=cs_test_1", clock: true });
  try {
    const count = (p) => calls.filter((c) => c.path === p).length;
    await waitFor(() => count("/v1/wallet/transactions") === 1); // the load: one balance, then activity
    assert.equal(count("/v1/wallet/balance"), 1);
    assert.equal(await page.textContent("[data-banner-title]"), "Checkout finished");
    assert.equal(new URL(page.url()).search, "", "status and session_id are stripped from the address");
    for (let tick = 1; tick <= 8; tick++) {
      await page.clock.runFor(2000);
      if (tick <= 5) await waitFor(() => count("/v1/wallet/transactions") === 1 + tick);
      else await page.waitForTimeout(200);
    }
    assert.equal(count("/v1/wallet/balance"), 6, "one on load plus five polls");
    assert.equal(count("/v1/wallet/transactions"), 6);
  } finally {
    await context.close();
  }
});

const PAID = { id: "w1", amount_cents: -20, type: "purchase", description: "Sync capability reservation captured", created_at: "2027-01-02T10:00:00Z", transaction_id: "11111111-1111-4111-8111-111111111111", tool_slug: "eu-ai-act-classify", tool_name: "EU AI Act Classification" };
const TOP_UP = { id: "w0", amount_cents: 1000, type: "top_up", description: "Wallet top-up", created_at: "2027-01-01T10:00:00Z", transaction_id: null, tool_slug: null, tool_name: null };
const walletWith = (rows, rest = () => json({}, 404)) => async (r) =>
  r.path === "/v1/wallet/balance" ? json({ balance_cents: 180, currency: "EUR" }) : r.path === "/v1/wallet/transactions" ? json({ transactions: rows }) : rest(r);

test("a custom amount typed with a comma keeps it, and the button states the sum that is sent", async () => {
  const { context, page, calls } = await openPage(walletWith([], () => json({ checkout_url: "https://checkout.stripe.com/c/pay/cs_test_fixture" })), { storedKey: "sk_live_k" });
  try {
    await page.waitForSelector("[data-amount-card]:not([hidden])");
    const label = () => page.textContent("[data-continue] [data-label]");
    assert.equal(await label(), "Continue to pay €25.00");
    await page.click("#custom-amount");
    await page.keyboard.type("12,50");
    assert.equal(await page.inputValue("#custom-amount"), "12,50");
    assert.equal(await label(), "Continue to pay €12.50");
    for (const wrong of ["5", "12,505", "abc", "10001"]) {
      await page.fill("#custom-amount", wrong);
      assert.equal(await label(), "Continue to payment", `${wrong} states no sum`);
      await page.click("[data-continue]");
      assert.equal(await visible(page, "[data-amount-error]"), true, wrong);
    }
    assert.equal(calls.some((c) => c.path === "/v1/wallet/topup"), false);
    await page.fill("#custom-amount", "12,50");
    await Promise.all([page.waitForURL("https://checkout.stripe.com/**"), page.click("[data-continue]")]);
    assert.deepEqual(JSON.parse(calls.find((c) => c.path === "/v1/wallet/topup").body), { amount_cents: 1250 });
  } finally {
    await context.close();
  }
});

test("a paid row names the tool and opens its record; the signed link is asked for only on the press", async () => {
  const path = `/v1/transactions/${PAID.transaction_id}/audit-token`;
  let answer = json({ error_code: "primary_key_required", message: "Use the account's primary key for this action" }, 403);
  const { context, page, calls, errors } = await openPage(walletWith([PAID, TOP_UP], () => answer), { storedKey: "sk_live_k" });
  try {
    await page.waitForSelector("[data-activity-list]:not([hidden])");
    assert.deepEqual(await page.$$eval(".activity-desc", (els) => els.map((e) => e.textContent)), ["EU AI Act Classification", "Wallet top-up"]);
    assert.deepEqual(await page.$$eval(".activity-record", (els) => els.map((e) => e.hidden)), [false, true], "only the call has a record");
    assert.equal(calls.some((c) => c.path === path), false, "no link is fetched on load");
    await page.focus(".activity-record");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-record-error]:not([hidden])");
    assert.equal(await page.textContent("[data-record-error] span"), "Use the account's primary key for this action");
    assert.equal(await page.textContent(".activity-record"), "View record");
    assert.equal(await page.evaluate(() => document.activeElement.className.includes("activity-record")), true, "the focus stays on the button");
    answer = json({ token: "tok", expires_at: 1900000000, audit_url: "https://strale.io/audit/x" });
    await Promise.all([page.waitForURL(`${base}/audit/${PAID.transaction_id}?token=tok&expires_at=1900000000`, { waitUntil: "commit" }), page.click(".activity-record")]);
    assert.deepEqual(calls.filter((c) => c.path === path).map((c) => [c.method, c.key]), [["POST", "sk_live_k"], ["POST", "sk_live_k"]]);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
});

test("with an API that does not name the tool yet, a paid row still reads and has no record button", async () => {
  const { transaction_id, tool_slug, tool_name, ...old } = PAID;
  const { context, page } = await openPage(walletWith([old]), { storedKey: "sk_live_k" });
  try {
    await page.waitForSelector("[data-activity-list]:not([hidden])");
    assert.equal(await page.textContent(".activity-desc"), "Tool call");
    assert.equal(await page.$eval(".activity-record", (el) => el.hidden), true);
  } finally {
    await context.close();
  }
});

test("a late record link for a key no longer in use opens nothing", async () => {
  const slow = deferred();
  const { context, page, calls } = await openPage(walletWith([PAID], async () => { await slow.promise; return json({ token: "tok", expires_at: 1900000000 }); }), { storedKey: "sk_live_a" });
  try {
    await page.click(".activity-record");
    await waitFor(() => calls.some((c) => c.path.endsWith("/audit-token")));
    await page.click("[data-clear-key]");
    slow.release();
    await page.waitForTimeout(300);
    assert.equal(new URL(page.url()).pathname, "/topup");
  } finally {
    await context.close();
  }
});

test("a reload of the activity keeps the rows on the page and the focus on a row's button", async () => {
  const second = deferred();
  let n = 0;
  const { context, page } = await openPage(async ({ path }) => {
    if (path === "/v1/wallet/balance") return json({ balance_cents: 180, currency: "EUR" });
    n += 1;
    if (n === 2) await second.promise;
    return json({ transactions: n >= 2 ? [{ ...TOP_UP, id: "w2" }, PAID] : [PAID] });
  }, { storedKey: "sk_live_k", query: "?status=success", clock: true });
  try {
    await page.waitForSelector(".activity-record");
    await page.focus(".activity-record");
    await page.clock.runFor(2000);
    await waitFor(() => n === 2);
    assert.equal(await visible(page, "[data-activity-list]"), true, "the rows stay while the poll is in flight");
    second.release();
    await waitFor(async () => (await page.$$("[data-activity-list] li")).length === 2);
    assert.equal(await page.evaluate(() => document.activeElement.closest("[data-row]")?.dataset.row), "w1");
  } finally {
    await context.close();
  }
});

test("after Check balance the focus is on the balance; a restored key moves no focus", async () => {
  const { context, page } = await openPage(walletWith([]));
  try {
    await page.fill("#topup-key", "sk_live_k");
    await page.keyboard.press("Enter");
    await page.waitForSelector("[data-key-active]:not([hidden])");
    const focused = () => page.evaluate(() => document.activeElement.hasAttribute("data-balance-block"));
    assert.equal(await focused(), true);
    await page.reload();
    await page.waitForSelector("[data-balance-value]:not([hidden])");
    assert.equal(await focused(), false);
  } finally {
    await context.close();
  }
});

test("without a connection the page says so in its own words", async () => {
  const { context, page } = await openPage(walletWith([]));
  try {
    await context.route(`${API}/**`, (route) => route.abort());
    await page.fill("#topup-key", "sk_live_k");
    await page.click("[data-key-form] button");
    await page.waitForSelector("[data-key-error]:not([hidden])");
    assert.equal(await page.textContent("[data-key-error] span"), "Could not reach the server. Please try again.");
  } finally {
    await context.close();
  }
});
