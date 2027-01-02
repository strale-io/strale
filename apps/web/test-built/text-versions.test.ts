// The Markdown versions after a build. Holds for a preview and for a live build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { fromHtml } from "hast-util-from-html";
import { canonicalPath } from "../src/lib/sitemap.ts";

const dist = resolve(import.meta.dirname, "../dist");
const files = readdirSync(dist, { recursive: true }).map(String);
const read = (file: string) => readFileSync(resolve(dist, file), "utf8");
const pages = files.filter((f) => f.endsWith(".html"));
/** The pages that ask not to be indexed. In a preview every page carries noindex, so the names are written here. */
const PRIVATE = ["404.html", "audit.html", "check-a-list.html"];
const publicPages = pages.filter((f) => !PRIVATE.includes(f));
const textFile = (page: string) => page.replace(/\.html$/, ".md");
const SITE = "https://strale.io";

test("every public page has a Markdown version and announces it, and no other page does", () => {
  assert.ok(publicPages.length > 400);
  for (const f of PRIVATE) assert.ok(pages.includes(f), f);
  for (const f of publicPages) {
    assert.ok(existsSync(resolve(dist, textFile(f))), `${f} has no Markdown version`);
    assert.ok(read(f).includes(`<link rel="alternate" type="text/markdown" href="${SITE}/${textFile(f)}">`), f);
  }
  for (const f of PRIVATE) assert.doesNotMatch(read(f), /text\/markdown/, f);
  assert.deepEqual(files.filter((f) => f.endsWith(".md")).sort(), publicPages.map(textFile).sort());
});

test("every page in a live sitemap has a Markdown version, and no Markdown address is in the sitemap", () => {
  const listed = [...read("sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  for (const p of listed) {
    assert.ok(!p.endsWith(".md"), p);
    assert.ok(existsSync(resolve(dist, `.${p === "/" ? "/index" : p}.md`)), p);
  }
});

test("each version starts with the page's address, has one page heading and only absolute links", () => {
  for (const f of publicPages) {
    const md = read(textFile(f));
    assert.ok(md.startsWith("---\ntitle: "), f);
    assert.ok(md.includes(`\nurl: ${SITE}${canonicalPath(`/${f}`)}\n---\n`), f);
    const prose = md.replace(/^( *)```[\s\S]*?^\1```$/gm, "");
    assert.equal(prose.match(/^# /gm)?.length, 1, `${f}: page headings`);
    assert.doesNotMatch(prose, /\]\((?!https?:\/\/|mailto:)/, `${f}: a link that is not absolute`);
    assert.doesNotMatch(prose, /<\/?(div|span|a|svg|script|button)\b/, `${f}: leftover HTML`);
  }
});

type Node = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[] };
const all = (n: Node, is: (n: Node) => boolean): Node[] => [...(is(n) ? [n] : []), ...(n.children ?? []).flatMap((c) => all(c, is))];
const main = (html: string) => all(fromHtml(html) as Node, (n) => n.tagName === "main")[0];
const NOT_CONTENT = ["button", "nav", "noscript", "script", "select", "style", "svg", "template", "textarea"];
/**
 * What a reader sees: no menus, scripts, controls (the homepage picture has a priced button per example),
 * decoration or parts not opened yet (the amounts on /topup), except a tab. Worked out here and not with the
 * converter's own rules, so that a rule which drops too much shows.
 */
const shown = (n: Node, skip: "leave out repeated blocks" | "all" = "leave out repeated blocks"): string => {
  const p = n.properties ?? {};
  if (NOT_CONTENT.includes(n.tagName ?? "") || p.ariaHidden === "true" || (p.hidden === true && p.role !== "tabpanel")) return "";
  if (skip !== "all" && p.dataTextVersion === "skip") return "";
  return n.type === "text" ? n.value! : (n.children ?? []).map((c) => shown(c, skip)).join(" ");
};
const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
/** The words of a Markdown file, without its title block and, outside code, link addresses. Code keeps every character. */
const wordsOf = (md: string) => {
  const parts = md.replace(/^---\n[\s\S]*?\n---\n/, "").split(/^( *`{3,})(\w*)\n([\s\S]*?)^\1$/m);
  // Each code block is three captures between two stretches of text: fence, language, code.
  return parts.flatMap((part, i) => (i % 4 === 0 ? words(part.replace(/\]\([^)\s]*\)/g, "] ")) : i % 4 === 3 ? words(part) : []));
};

/** The only texts a version may leave out: labels and help of the forms on these pages. */
const LEFT_OUT: [RegExp, string[]][] = [
  [/^index\.html$/, ["Find a tool for a job"]],
  [/^signup\.html$/, ["Email", "Name (optional)"]],
  [/^new-key\.html$/, ["Email"]],
  [/^topup\.html$/, ["Strale API key"]],
  [/^tools\.html$/, ["Search tools", "Job", "Access", "Free to try", "Pay by wallet (x402)", "Company records for"]],
  [/^tools\/[^/]+\.html$/, ["Inputs (JSON)", "Edit the values, then run."]],
];

test("every word of a page is in its Markdown version, except the listed form texts", () => {
  for (const f of publicPages) {
    const page = main(read(f)), md = wordsOf(read(textFile(f)));
    const left = new Map<string, number>();
    for (const w of md) left.set(w, (left.get(w) ?? 0) + 1);
    const text = shown(page);
    for (const [pages, texts] of LEFT_OUT) if (pages.test(f)) for (const t of texts) if (text.includes(t.split(" (")[0])) for (const w of words(t)) left.set(w, (left.get(w) ?? 0) + 1);
    const lost = words(text).filter((w) => { const n = left.get(w) ?? 0; left.set(w, n - 1); return n < 1; });
    assert.deepEqual(lost, [], `${f}: words missing from ${textFile(f)}`);
    // A block marked as shown twice may only be left out if its words are elsewhere in the version.
    const kept = new Set(md);
    for (const block of all(page, (n) => n.properties?.dataTextVersion === "skip")) assert.deepEqual(words(shown(block, "all")).filter((w) => !kept.has(w)), [], `${f}: only in a skipped block`);
  }
});

test("every limitation of every tool and bundle is in its Markdown version, word for word", () => {
  const has = (n: Node, c: string) => ((n.properties?.className as string[] | undefined) ?? []).includes(c);
  let withLimits = 0;
  for (const f of publicPages.filter((f) => /^(tools|solutions)\//.test(f))) {
    const page = main(read(f)), md = ` ${wordsOf(read(textFile(f))).join(" ")} `;
    assert.ok(md.includes(" limitations "), f);
    const limits = all(page, (n) => has(n, "limit"));
    if (limits.length) withLimits++;
    for (const text of limits.flatMap((l) => all(l, (n) => n.tagName === "p")).map((n) => shown(n))) assert.ok(md.includes(` ${words(text).join(" ")} `), `${f}: ${text}`);
  }
  assert.ok(withLimits > 200, `${withLimits} pages with limitations`);
});

test("no price or number is in a Markdown version that is not on its page", () => {
  const numbers = (s: string) => new Set(s.match(/[€$]?\d+(?:[.,]\d+)*/g));
  for (const f of publicPages) {
    const html = read(f), text = shown(main(html), "all");
    // The page's own source is in the comparison for the numbers inside link addresses.
    const onPage = new Set([...numbers(html), ...numbers(text), ...numbers(text.replace(/ /g, ""))]);
    // List numbers ("2. ") are Markdown's, not the page's.
    for (const n of numbers(read(textFile(f)).replace(/^\s*\d+\. /gm, ""))) assert.ok(onPage.has(n), `${f}: ${n} is not on the page`);
  }
});

test("the host labels them as Markdown, keeps them out of search and never mixes them with the pages", () => {
  const headers = read("_headers");
  assert.match(headers, /^\/\*\.md\n  Content-Type: text\/markdown; charset=utf-8\n  X-Robots-Tag: noindex$/m);
  assert.match(headers, /^\/\*\n  Vary: Accept$/m);
});

test("llms.txt says how to get them, with addresses that exist", () => {
  const named = [...read("llms.txt").matchAll(/https:\/\/strale\.io\/([\w/-]+\.md)\b/g)].map((m) => m[1]);
  assert.deepEqual(named, ["pricing.md", "index.md"]);
  for (const f of named) assert.ok(existsSync(resolve(dist, f)), f);
});

test("the build stays under the 20,000 files Cloudflare Pages takes on the free plan", () => {
  assert.ok(files.length < 20_000 / 2, `${files.length} files`);
});
