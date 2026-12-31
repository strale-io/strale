// dist/_redirects after a build. Holds for a preview and for a live build.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { PAGES_DYNAMIC_LIMIT, knownTools, pagesRuleCounts } from "../src/lib/off-sale.ts";
import { parseRedirects, resolveRedirect } from "../src/lib/redirects.ts";

const repo = resolve(import.meta.dirname, "../../..");
const dist = resolve(import.meta.dirname, "../dist");
const text = readFileSync(resolve(dist, "_redirects"), "utf8");
const rules = parseRedirects(text);
const built = (family: string) => (existsSync(resolve(dist, family)) ? readdirSync(resolve(dist, family)) : []).filter((f) => f.endsWith(".html")).map((f) => f.slice(0, -5));

test("every tool without a page in this build goes to /tools with a 302, and every page that was built is served", () => {
  const pages = new Set(built("tools"));
  assert.ok(pages.size > 100);
  const off = knownTools(repo).filter((s) => !pages.has(s));
  assert.ok(off.length > 0);
  for (const s of off) assert.deepEqual(resolveRedirect(rules, `/tools/${s}`), { status: 302, to: "/tools" }, s);
  for (const s of off) assert.deepEqual(resolveRedirect(rules, `/tools/${s}.md`), { status: 302, to: "/tools.md" }, s);
  for (const s of pages) assert.equal(resolveRedirect(rules, `/tools/${s}`), null, s);
  for (const s of built("solutions")) assert.equal(resolveRedirect(rules, `/solutions/${s}`), null, s);
});

test("the hand-written rules are all there, after the generated ones, within Pages' limit", () => {
  assert.ok(text.endsWith(readFileSync(resolve(repo, "apps/web/public/_redirects"), "utf8")));
  assert.ok(pagesRuleCounts(rules).dynamic <= PAGES_DYNAMIC_LIMIT);
});
