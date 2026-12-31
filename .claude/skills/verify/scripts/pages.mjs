// SYNCED FROM wow-core skills/verify/scripts: edit there.
//
// The quick look: opens a running local copy's main pages as each kind of user, at desktop, 390 and 320 px, and says what
// is broken on them. Part of the `verify` skill. It finds broken pages; it cannot tell whether a customer's task works.
//
//   node pages.mjs [--config docs/verify-pages.json] [--base http://127.0.0.1:3000] [--only /a,/b] [--as viewer] [--out <dir>]
//
// The config (JSON):
//   base      where the copy runs; only this machine is accepted, and the browser reaches no other host
//   as        { "<user>": { "cookies": { name: value } | "headers": { … } | "login": "<module>" } }; a login module's default
//             export is async (page, base, user) => {}; paths are from the repository root. "visitor" always exists.
//   pages     [{ path, as: ["viewer"], shows: ["text"], hides: ["text"], offers: ["button or link name"],
//             offersNot: ["button or link name"], follow: "link text", status: 200, lands: "/other" }]
//             offers/offersNot read only buttons, links and switches (not inside frames); use them for what a user may or may not do. follow opens the
//             first link with that text, for pages whose address has an id in it. sizes: ["desktop"] limits an entry to a width.
//   skipLinks  texts in an address that the link check must not open, besides the usual ones (sign out, delete, approve, tokens)
//   expected  [{ match: "text in the finding", why: "…" }]: known and harmless here; counted, never silently dropped
//   errorText extra texts that mean the page failed, in the product's own words
// Texts are compared without regard to case.
//
// Per page it reports: a bad status, landing somewhere else, missing or forbidden text, an error page, text still loading,
// console errors, failed requests, sideways scroll, links that lead nowhere, and text that is gone after a reload. It cannot
// see untrue text or a wrong count, so it also saves each page's text (<page>.txt next to the screenshots) to be read.
// Exit: 0 nothing found, 1 findings, 2 could not run (that is `blocked`, never a pass).
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const SIZES = [{ name: "desktop", width: 1440, height: 900 }, { name: "390", width: 390, height: 844 }, { name: "320", width: 320, height: 640 }];
const ERROR_TEXT = ["Application error: a", "This page could not load", "This page couldn’t load", "Internal Server Error", "Unhandled Runtime Error", "Something went wrong", "Något gick fel"];
const LOADING = /^(loading|laddar|hämtar)\b.{0,25}(…|\.\.\.)$/im, WAITING = /^(loading|laddar|hämtar)\b.{0,25}$/im;
// The link check sends a real signed-in GET, so it leaves alone what may act: verbs in English and Swedish, and one-time links.
const SKIP_LINK = /log-?out|sign-?out|logga-?ut|\/api\/|download|ladda-?ner|export|delete|remove|ta-?bort|radera|approve|godk[aä]nn|accept|confirm|bekr[aä]fta|reject|avvisa|cancel|avsluta|unsubscribe|avregistrera|invit|bjud-?in|activate|aktivera|avsl[aå]|skicka|\/(send|pay|archive|publish|disable|verify-email|betala|publicera|arkivera)\b|[?&;/](token|code|key|sig|signature|secret)[=/]/i;
/** May the link check open this address? Browsers hand over å, ä and ö percent-encoded. */
export function mayOpen(url) {
  // Letter by letter, so one broken escape does not hide the rest; twice, for a link encoded twice.
  const decode = (s) => s.replace(/%[c-d][0-9a-f]%[89ab][0-9a-f]|%[0-7][0-9a-f]|(%[0-9a-f]{2})+?/gi, (x) => { try { return decodeURIComponent(x); } catch { return x; } });
  const plain = decode(decode(url));
  // A long random piece in the path is a one-time link more often than a page; a UUID is an ordinary id.
  const oneTime = new URL(url).pathname.split("/").some((x) => /^(?=.*\d)(?=.*[a-z])[\w.~-]{24,}$/i.test(x) && !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(x) && !/^[a-z]+(-[a-z0-9]+)+$/.test(x));
  return !SKIP_LINK.test(plain.normalize("NFC")) && !oneTime;
}
const CONFIG_KEYS = ["base", "as", "pages", "expected", "errorText", "skipLinks"], USER_KEYS = ["cookies", "headers", "login"];
const PAGE_KEYS = ["path", "as", "shows", "hides", "offers", "offersNot", "follow", "status", "lands", "sizes"];
const LOOK_MS = 120_000;
const SETTLE_MS = 8000;
const MAX_LINES = 25;
const tidy = (s) => String(s).replace(/[\u00a0\u202f\u2009]/g, " ").toLowerCase();

/** The links worth opening: one per address without its query, at most two per kind of page (ids count as one kind). */
export function pickLinks(links) {
  const seen = new Set(), kinds = new Map(), out = [];
  for (const x of links) {
    const path = new URL(x.l).pathname, id = `${x.as} ${path}`;
    const kind = `${x.as} ${path.replace(/\/(?:[0-9a-f-]{16,}|\d+)(?=\/|$)/gi, "/:id")}`;
    if (seen.has(id) || (kinds.get(kind) ?? 0) >= 2) continue;
    seen.add(id); kinds.set(kind, (kinds.get(kind) ?? 0) + 1); out.push(x);
  }
  return out;
}

export function isLocal(url) {
  return ["127.0.0.1", "localhost", "[::1]"].includes(new URL(url).hostname);
}

/** Splits findings into new ones and those the config expects; an expected entry nobody hit is reported too. */
export function sortFindings(findings, expected = []) {
  const used = new Set();
  const open = findings.filter((f) => {
    const i = /^(status|could not be opened|landed on)/.test(f.text) ? -1 : expected.findIndex((e) => f.text.includes(e.match));
    if (i >= 0) used.add(i);
    return i < 0;
  });
  return { open, known: findings.length - open.length, unused: expected.filter((_, i) => !used.has(i)) };
}

/** One line per fault, with every user and width it was seen at. */
export function group(findings) {
  const by = new Map();
  for (const f of findings) {
    const key = `${f.path}  ${f.text}`;
    by.set(key, [...(by.get(key) ?? []), `${f.as} ${f.size}`]);
  }
  return [...by].map(([k, where]) => `${k}  [${[...new Set(where)].join(", ")}]`);
}

export function readConfig(file) {
  const c = JSON.parse(readFileSync(file, "utf8"));
  if (!Array.isArray(c.pages) || !c.pages.length) throw new Error(`${file} lists no pages`);
  const strange = (o, keys) => Object.keys(o).filter((k) => !keys.includes(k));
  const bad = [...strange(c, CONFIG_KEYS), ...Object.entries(c.as ?? {}).flatMap(([u, v]) => strange(v, USER_KEYS).map((k) => `as.${u}.${k}`))];
  if (bad.length) throw new Error(`${file}: unknown key ${bad.join(", ")}`);
  for (const k of ["expected", "errorText", "skipLinks"]) if (c[k] !== undefined && !Array.isArray(c[k])) throw new Error(`${file}: "${k}" must be a list`);
  for (const e of c.expected ?? []) if (!e.why || (e.match ?? "").trim().length < 8) throw new Error('every "expected" entry needs "match" (8 characters or more) and "why"');
  for (const p of c.pages) {
    if (!p.path?.startsWith("/")) throw new Error(`a page's path starts with "/": ${JSON.stringify(p.path)}`);
    if (!p.shows?.length) throw new Error(`${p.path} needs "shows": a text that proves it is the right page`);
    const odd = Object.keys(p).filter((k) => !PAGE_KEYS.includes(k));
    if (odd.length) throw new Error(`${p.path}: unknown key ${odd.join(", ")}`);
    for (const k of ["as", "shows", "hides", "offers", "offersNot", "sizes"]) if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].length && p[k].every((x) => typeof x === "string" && x.trim()))) throw new Error(`${p.path}: "${k}" must be a list of texts`);
    for (const z of p.sizes ?? []) if (!SIZES.some((x) => x.name === z)) throw new Error(`${p.path}: no size "${z}"`);
    for (const u of p.as ?? []) if (u !== "visitor" && !c.as?.[u]) throw new Error(`${p.path}: no user "${u}" under "as"`);
  }
  return c;
}

/** Playwright from the project (its root or a workspace), or from wherever the machine has it. */
function loadPlaywright(root) {
  const from = [root];
  for (const d of ["apps", "packages"]) if (existsSync(join(root, d))) for (const n of readdirSync(join(root, d))) from.push(join(root, d, n));
  for (const dir of from) for (const name of ["playwright", "@playwright/test"]) {
    try { return createRequire(join(dir, "x.js"))(name); } catch { /* next */ }
  }
  throw new Error("Playwright is not installed here");
}
async function launch(chromium) {
  // No other machine can be reached, whatever a page, a redirect or a script asks for.
  const args = ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1, EXCLUDE [::1]", "--proxy-server=direct://", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp", "--webrtc-ip-handling-policy=disable_non_proxied_udp"];
  // The headless shell obeys only the first WebRTC flag, full Chromium only the second.
  // A proxy looks names up itself and would undo the rule above; the headless browser takes one from these variables.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(https?|all|ftp|no)_proxy$/i.test(k)));
  try { return await chromium.launch({ args, env }); } catch (e) {
    const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH || "/opt/pw-browsers/chromium";
    if (!existsSync(executablePath)) throw e;
    return chromium.launch({ executablePath, args, env });
  }
}

async function look(context, base, page, as, size, out, errorText, away, settleMs) {
  const tab = await context.newPage();
  const found = [], label = page.follow ? `${page.path} > ${page.follow}` : page.path;
  const add = (text) => { if (!found.some((f) => f.text === text)) found.push({ path: label, as, size: size.name, text }); };
  const short = (s) => String(s).replace(/\s+/g, " ").trim().slice(0, 300);
  const where = (u) => (u.startsWith(base) ? u.slice(base.length) || "/" : u).split("?")[0];
  tab.on("pageerror", (e) => add(`page error: ${short(e.message)}`));
  // The browser's own "Failed to load resource" repeats what the response handler says with an address.
  tab.on("console", (m) => {
    if (m.type() !== "error" || m.text().startsWith("Failed to load resource")) return;
    // A refused web socket fires no requestfailed event, only this message.
    const socket = /^WebSocket connection to '(wss?:[^']+)' failed:.*ERR_NAME_NOT_RESOLVED/.exec(m.text())?.[1];
    if (socket && !isLocal(socket.replace(/^ws/, "http"))) away.add(new URL(socket).host);
    else add(`console error: ${short(m.text())}`);
  });
  tab.on("requestfailed", (r) => { const why = r.failure()?.errorText ?? ""; if (!isLocal(r.url())) away.add(new URL(r.url()).host); else if (!/ERR_ABORTED/.test(why)) add(`request failed: ${where(r.url())} ${why}`); });
  tab.on("response", (r) => { if (r.status() >= 400 && !(r.request().isNavigationRequest() && r.frame() === tab.mainFrame())) add(`request refused: ${r.status()} ${where(r.url())}`); });
  const text = async () => tidy(await tab.evaluate(() => document.body?.innerText ?? ""));
  const offered = async () => (await tab.evaluate(() => [...document.querySelectorAll("a[href], button, summary, [role=button], [role=link], [role=menuitem], [role=tab], [role=switch], input[type=checkbox], input[type=image], input[type=submit], input[type=button]")]
    .filter((e) => e.checkVisibility() && !e.disabled && e.getAttribute("aria-disabled") !== "true")
    .map((e) => [e.getAttribute("aria-label"), ...(e.getAttribute("aria-labelledby") ?? "").split(/\s+/).map((id) => document.getElementById(id)?.textContent), ...[...(e.labels ?? [])].map((x) => x.textContent), e.alt, e.innerText, e.textContent, e.value, e.title, ...[...e.querySelectorAll("img[alt]")].map((i) => i.alt)].filter(Boolean).join(" | ")))).map(tidy);
  const shows = page.shows.map(tidy);
  const settle = async () => {
    const end = Date.now() + settleMs;
    await tab.waitForLoadState("networkidle", { timeout: settleMs }).catch(() => {});
    for (;;) {
      const t = await text().catch(() => "");
      if ((shows.every((s) => t.includes(s)) && !WAITING.test(t)) || Date.now() > end) return t;
      await tab.waitForTimeout(200);
    }
  };
  let links = [];
  const visit = async () => {
    const res = await tab.goto(base + page.path, { waitUntil: "domcontentloaded", timeout: 60_000 });
    if (page.follow) {
      const link = tab.getByRole("link", { name: page.follow }).first();
      const href = await link.waitFor({ timeout: settleMs * 2 }).then(() => link.getAttribute("href"), () => null);
      if (!href) return add(`no link "${page.follow}" to follow`);
      const next = await tab.goto(new URL(href, tab.url()).href, { waitUntil: "domcontentloaded", timeout: 60_000 });
      if (next && next.status() >= 400) add(`status ${next.status()} after "${page.follow}"`);
    }
    const t = await settle();
    const want = page.status ?? 200, status = res?.status();
    if (status !== want) add(`status ${status}, expected ${want}`);
    const landed = new URL(tab.url()).pathname, lands = new URL(base + (page.lands ?? page.path)).pathname;
    if (new URL(tab.url()).origin !== new URL(base).origin) add(`landed on another address: ${new URL(tab.url()).origin}`);
    else if ((!page.follow || page.lands) && landed.replace(/\/$/, "") !== lands.replace(/\/$/, "")) add(`landed on ${landed}, expected ${lands}`);
    if (!t.trim()) add("the page is empty");
    for (const s of page.shows) if (!t.includes(tidy(s))) add(`does not show "${s}"`);
    for (const s of page.hides ?? []) if (t.includes(tidy(s))) add(`shows "${s}", which this user must not see`);
    if (page.offers || page.offersNot) {
      const names = await offered();
      for (const s of page.offers ?? []) if (!names.some((n) => n.includes(tidy(s)))) add(`has no button or link "${s}"`);
      for (const s of page.offersNot ?? []) if (names.some((n) => n.includes(tidy(s)))) add(`offers "${s}", which this user must not be offered`);
    }
    for (const s of errorText) if (t.includes(tidy(s))) add(`shows the error "${s}"`);
    if (LOADING.test(t)) add(`still says "${LOADING.exec(t)[0].trim()}" after ${settleMs / 1000} s`);
    const wide = await tab.evaluate(() => {
      const root = document.scrollingElement, w = document.documentElement.clientWidth;
      if (root.scrollWidth <= w + 1) return null;
      let worst = null, right = w + 1;
      for (const el of document.body.querySelectorAll("*")) {
        const r = el.getBoundingClientRect();
        if (r.width && r.right > right) { right = r.right; worst = el; }
      }
      return `${root.scrollWidth} px wide on ${w}${worst ? `, from <${worst.tagName.toLowerCase()}> "${(worst.innerText ?? "").replace(/\s+/g, " ").trim().slice(0, 40)}"` : ""}`;
    });
    if (wide) add(`scrolls sideways: ${wide}`);
    const laid = await tab.evaluate(() => document.documentElement.clientWidth);
    if (laid > size.width + 20) add(`is laid out ${laid} px wide on a ${size.width} px phone: no viewport tag?`);
    links = await tab.evaluate(() => [...document.querySelectorAll("a[href]")].filter((a) => !a.hasAttribute("download")).map((a) => a.href));
    const name = join(out, `${label.replace(/[^\w-]+/g, "_").slice(0, 60)}-${as}`);
    // caret "initial": hiding the caret edits the inputs, which React then reports as a hydration error of its own.
    await tab.screenshot({ path: `${name}-${size.name}.png`, fullPage: true, caret: "initial" }).catch(() => {});
    if (size.name === "desktop") writeFileSync(`${name}.txt`, await tab.evaluate(() => document.body?.innerText ?? ""));
    if (size.name === "desktop") {
      await tab.reload({ waitUntil: "domcontentloaded" });
      const again = await settle();
      for (const s of page.shows) if (t.includes(tidy(s)) && !again.includes(tidy(s))) add(`"${s}" is gone after a reload`);
    }
    // Once more at the end: some pages fall over a moment after they looked fine.
    await tab.waitForTimeout(1000);
    const last = await text();
    if (t.trim() && !last.trim()) add("the page went empty after it had loaded");
    for (const s of errorText) if (last.includes(tidy(s))) add(`shows the error "${s}"`);
  };
  let timer;
  try {
    await Promise.race([visit(), new Promise((_, no) => { timer = setTimeout(() => no(new Error(`no answer from the page within ${LOOK_MS / 1000} s`)), LOOK_MS); })]);
  } catch (e) { add(`could not be opened: ${short(e.message.split("\n")[0])}`); }
  clearTimeout(timer);
  await Promise.race([tab.close().catch(() => {}), new Promise((ok) => setTimeout(ok, 5000).unref())]);
  const own = new URL(base + page.path).pathname;
  return { found, links: [...new Set(links.map((l) => l.split("#")[0]))].filter((l) => l.startsWith(`${base}/`) && mayOpen(l) && new URL(l).pathname !== own) };
}

/** The status a link ends at, following redirects only on this machine. A redirect elsewhere is not followed and counts as fine. */
async function statusOf(request, url, base) {
  for (let hop = 0; hop < 6; hop++) {
    const res = await request.get(url, { timeout: 60_000, maxRedirects: 0 }).catch(() => null);
    const to = res?.headers().location;
    if (!res || res.status() < 300 || res.status() >= 400 || !to) return res?.status() ?? "nothing";
    url = new URL(to, url).href;
    if (new URL(url).origin !== new URL(base).origin || !mayOpen(url)) return 200;
  }
  return "a redirect loop";
}

async function pool(items, n, work) {
  const queue = [...items];
  await Promise.all(Array.from({ length: n }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await work(x); }));
}

export async function run(opt, log = console.log) {
  const root = process.cwd(), started = Date.now();
  const config = readConfig(resolve(root, opt.config));
  const base = (opt.base ?? config.base ?? "").replace(/\/$/, "");
  if (!base || !isLocal(base)) throw new Error(`only a copy on this machine is opened, not "${base}"`);
  // "--only matrix" works too: Git Bash on Windows rewrites a leading slash.
  const only = opt.only?.split(",").map((p) => (p.startsWith("/") ? p : `/${p}`));
  const lost = [...(only ?? []).filter((o) => !config.pages.some((p) => p.path === o)), ...(opt.as && opt.as !== "visitor" && !config.as?.[opt.as] ? [opt.as] : [])];
  if (lost.length) throw new Error(`not in ${opt.config}: ${lost.join(", ")}`);
  const pages = config.pages.filter((p) => !only || only.includes(p.path));
  const jobs = pages.flatMap((p) => (p.as ?? ["visitor"]).filter((u) => !opt.as || u === opt.as).map((as) => ({ p, as })));
  if (!jobs.length) throw new Error("no page matches --only and --as");
  await fetch(base, { redirect: "manual", signal: AbortSignal.timeout(60_000) }).catch(() => { throw new Error(`nothing answers at ${base}`); });
  const out = opt.out ? resolve(root, opt.out) : mkdtempSync(join(tmpdir(), "verify-pages-"));
  mkdirSync(out, { recursive: true });
  const browser = await launch(loadPlaywright(root).chromium);
  const away = new Set();
  const findings = [], links = [];
  let opened = [];
  const answers = () => fetch(base, { redirect: "manual", signal: AbortSignal.timeout(60_000) }).then(() => true, () => false);
  try {
    const sessions = new Map();
    for (const as of new Set(jobs.map((j) => j.as))) {
      const user = config.as?.[as] ?? {};
      const settings = { baseURL: base, extraHTTPHeaders: user.headers };
      let storageState = { cookies: Object.entries(user.cookies ?? {}).map(([name, value]) => ({ name, value: String(value), domain: new URL(base).hostname, path: "/", expires: -1, httpOnly: false, secure: false, sameSite: "Lax" })), origins: [] };
      if (user.login) {
        const context = await browser.newContext(settings);
        const { default: login } = await import(pathToFileURL(resolve(root, user.login)).href);
        await login(await context.newPage(), base, as).catch((e) => { throw new Error(`could not sign in as ${as}: ${e.message.split("\n")[0]}`); });
        storageState = await context.storageState();
        await context.close();
      }
      sessions.set(as, { ...settings, storageState });
    }
    // Desktop goes first: a development server compiles each page on its first visit.
    for (const size of SIZES) await pool(jobs.filter(({ p }) => !p.sizes || p.sizes.includes(size.name)), 4, async ({ p, as }) => {
      const context = await browser.newContext({ ...sessions.get(as), viewport: { width: size.width, height: size.height }, isMobile: size.name !== "desktop", hasTouch: size.name !== "desktop" });
      const r = await look(context, base, p, as, size, out, [...ERROR_TEXT, ...(config.errorText ?? [])], away, opt.settleMs ?? SETTLE_MS);
      findings.push(...r.found);
      if (size.name === "desktop") for (const l of r.links) if (!config.skipLinks?.some((x) => l.includes(x))) links.push({ l, as, path: p.path });
      await context.close();
    });
    const contexts = new Map();
    for (const [as, s] of sessions) contexts.set(as, await browser.newContext(s));
    if (!(await answers())) throw new Error(`${base} stopped answering during the run, so nothing here counts`);
    opened = pickLinks(links);
    await pool(opened, 3, async ({ l, as, path }) => {
      const status = await statusOf(contexts.get(as).request, l, base);
      if (typeof status === "string" || status === 404 || status >= 500) findings.push({ path, as, size: "links", text: `links to ${l.slice(base.length).split("?")[0]}, which answers ${status}` });
    });
    if (!(await answers())) throw new Error(`${base} stopped answering during the run, so nothing here counts`);
  } finally { await browser.close(); }
  const { open, known, unused } = sortFindings(findings, config.expected);
  const lines = group(open);
  for (const line of lines.slice(0, MAX_LINES)) log(`FOUND  ${line}`);
  if (lines.length > MAX_LINES) log(`… and ${lines.length - MAX_LINES} more in findings.json. This many usually have one cause: a wrong address or a copy that is not fully up.`);
  for (const e of config.expected ?? []) { const n = findings.filter((f) => f.text.includes(e.match) && !open.includes(f)).length; if (n) log(`known, ${n} times: "${e.match}" (${e.why})`); }
  if (away.size) log(`note: other hosts were asked for and kept out: ${[...away].slice(0, 6).join(", ")}`);
  if (!only && !opt.as) for (const e of unused) log(`note: expected but not seen, remove it if it is gone for good: "${e.match}"`);
  writeFileSync(join(out, "findings.json"), JSON.stringify({ base, open, known }, null, 2));
  log(`Screenshots and page texts: ${out}`);
  log(`pages: ${lines.length} found, ${known} known, on ${new Set(jobs.map((j) => j.p.path + (j.p.follow ?? ""))).size}${only || opt.as ? ` of ${new Set(config.pages.map((p) => p.path + (p.follow ?? ""))).size}` : ""} pages as ${sessionsText(jobs)} at ${SIZES.filter((z) => jobs.some(({ p }) => !p.sizes || p.sizes.includes(z.name))).map((z) => z.name).join(", ")} px, ${opened.length} links, ${Math.round((Date.now() - started) / 1000)} s`);
  return open.length ? 1 : 0;
}
const sessionsText = (jobs) => [...new Set(jobs.map((j) => j.as))].join(", ");

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const opt = { config: "docs/verify-pages.json" };
  const argv = process.argv.slice(2);
  try {
    for (let i = 0; i < argv.length; i += 2) {
      const name = argv[i].replace(/^--/, "");
      if (!["config", "base", "only", "as", "out"].includes(name) || argv[i + 1] === undefined) throw new Error(`unknown or empty option ${argv[i]}`);
      opt[name] = argv[i + 1];
    }
    process.exitCode = await run(opt);
  } catch (e) { console.error(`pages: could not run: ${e.message.split("\n")[0]}`); process.exitCode = 2; }
}
