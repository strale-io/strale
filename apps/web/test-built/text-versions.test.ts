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
const PRIVATE = ["404.html", "audit.html"];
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

test("prices and numbers are the page's own: none added, no price lost", () => {
  type Node = { type: string; tagName?: string; value?: string; properties?: Record<string, unknown>; children?: Node[] };
  const main = (n: Node): Node | undefined => (n.tagName === "main" ? n : n.children?.map(main).find(Boolean));
  // Not content: decoration, controls (the homepage picture has a priced button per example) and parts a
  // reader has not opened yet (the amounts on /topup), except a tab.
  const left = (p: Record<string, unknown> = {}) => p.ariaHidden === "true" || (p.hidden === true && p.role !== "tabpanel");
  const words = (n: Node): string => (["button", "script", "style", "template", "textarea"].includes(n.tagName ?? "") || left(n.properties) ? "" : n.type === "text" ? n.value! : (n.children ?? []).map(words).join(" "));
  const numbers = (s: string) => new Set(s.match(/[€$]?\d+(?:[.,]\d+)*/g));
  for (const f of publicPages) {
    const html = read(f), md = read(textFile(f));
    const shown = words(main(fromHtml(html) as Node)!);
    // The page's own source is in the comparison for the numbers inside link addresses.
    const onPage = new Set([...numbers(html), ...numbers(shown), ...numbers(shown.replace(/ /g, ""))]);
    // List numbers ("2. ") are Markdown's, not the page's.
    for (const n of numbers(md.replace(/^\s*\d+\. /gm, ""))) assert.ok(onPage.has(n), `${f}: ${n} is not on the page`);
    const kept = numbers(md);
    for (const n of numbers(shown)) if (/^[€$]/.test(n)) assert.ok(kept.has(n), `${f}: ${n} is missing`);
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
