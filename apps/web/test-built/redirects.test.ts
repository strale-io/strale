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

test("every hand-written redirect to this site lands on a built file, and on an anchor that is there", () => {
  const own = parseRedirects(readFileSync(resolve(repo, "apps/web/public/_redirects"), "utf8"))
    .filter((r) => r.status === 301 && r.to.startsWith("/") && !r.to.includes(":"));
  assert.ok(own.length > 40);
  for (const r of own) {
    const [path, anchor] = r.to.split("#");
    const file = resolve(dist, path === "/" ? "index.html" : /\.\w+$/.test(path) ? path.slice(1) : `${path.slice(1)}.html`);
    if (path.startsWith("/guides/") && !existsSync(file)) continue; // a guide that steps aside with its tool
    // A tool or solution that is off sale has no page; a generated rule carries it on.
    if (/^\/(tools|solutions)\//.test(path) && !existsSync(file) && resolveRedirect(rules, path)) continue;
    assert.ok(existsSync(file), `${r.from} -> ${r.to}: no ${file}`);
    if (anchor) assert.match(readFileSync(file, "utf8"), new RegExp(`id="${anchor}"`), `${r.from} -> ${r.to}`);
  }
});
