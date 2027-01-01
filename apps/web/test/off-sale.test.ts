// The temporary redirects for tools and bundled checks that are not on sale (src/lib/off-sale.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DATABASE_ONLY_BUNDLES, PAGES_DYNAMIC_LIMIT, PAGES_STATIC_LIMIT, knownBundles, knownTools, offSaleRules, pagesRuleCounts, renderRedirects } from "../src/lib/off-sale.ts";
import { parseRedirects, resolveRedirect } from "../src/lib/redirects.ts";

const repo = resolve(import.meta.dirname, "../../..");
const handWritten = readFileSync(resolve(repo, "apps/web/public/_redirects"), "utf8");
const existing = parseRedirects(handWritten);
const bySlug = (slugs: string[]) => slugs.map((slug) => ({ slug })) as any;
const site = (tools: string[], bundles: string[], mode: "live" | "manifests" = "live") => ({ mode, capabilities: bySlug(tools), solutions: bySlug(bundles) });

test("a tool or bundle that is not on sale goes to its listing with a 302, and nothing on sale is redirected", () => {
  const rules = offSaleRules(site(["a-live"], ["b-live"]), { tools: ["a-live", "a-paused"], bundles: ["b-live", "b-paused"] }, []);
  assert.deepEqual(rules, [
    { from: "/tools/a-paused", to: "/tools", status: 302 },
    { from: "/solutions/b-paused", to: "/tools#bundled", status: 302 },
  ]);
  assert.match(readFileSync(resolve(repo, "apps/web/src/pages/tools/index.astro"), "utf8"), /id="bundled"/);
});

test("the Markdown version of a page that is off sale goes to the Markdown version of its listing", () => {
  const rules = offSaleRules(site([], []), { tools: ["a-paused"], bundles: ["b-paused"] }, []);
  const merged = parseRedirects(renderRedirects("", rules));
  assert.deepEqual(resolveRedirect(merged, "/tools/a-paused.md"), { status: 302, to: "/tools.md" });
  assert.deepEqual(resolveRedirect(merged, "/solutions/b-paused.md"), { status: 302, to: "/tools.md" });
});

test("a guide or use case left out because of a paused tool goes to its listing with a 302", () => {
  assert.deepEqual(offSaleRules(site([], []), { tools: [], bundles: [] }, [], { guides: ["g"], useCases: ["u"] }), [
    { from: "/guides/g", to: "/guides", status: 302 },
    { from: "/use-cases/u", to: "/use-cases", status: 302 },
  ]);
});

test("a preview build, which has no bundles, redirects no bundle", () => {
  assert.deepEqual(offSaleRules(site(["a"], [], "manifests"), { tools: ["a"], bundles: ["b"] }, []), []);
});

test("an address an existing rule already answers gets no second rule", () => {
  assert.deepEqual(offSaleRules(site([], []), { tools: ["moved"], bundles: [] }, [{ from: "/tools/moved", to: "/tools/new", status: 301 }]), []);
});

test("the known slugs come from the repository: every manifest, and the bundles the API defines", () => {
  const tools = knownTools(repo), bundles = knownBundles();
  assert.ok(tools.length > 300);
  for (const s of tools) assert.ok(existsSync(resolve(repo, "manifests", `${s}.yaml`)), s);
  // One hand-written bundle, one built per country, one that only the database has.
  for (const s of ["web3-pre-trade", "kyb-essentials-se", DATABASE_ONLY_BUNDLES[0]]) assert.ok(bundles.includes(s), s);
  assert.equal(new Set(bundles).size, bundles.length);
  for (const s of [...tools, ...bundles]) assert.match(s, /^[a-z0-9-]+$/);
});

test("with the whole catalogue off sale, the file still fits what Cloudflare Pages reads and the hand-written rules still answer", () => {
  const rules = offSaleRules(site([], []), { tools: knownTools(repo), bundles: knownBundles() }, existing);
  const merged = parseRedirects(renderRedirects(handWritten, rules));
  assert.equal(merged.length, 2 * rules.length + existing.length, "each rule comes with one for the page's Markdown version");
  const counts = pagesRuleCounts(merged);
  // The generated rules add nothing to the dynamic count: an exact rule placed after "/audit/*"
  // would count as dynamic, and Pages drops what is past 100.
  assert.equal(counts.dynamic, pagesRuleCounts(existing).dynamic);
  assert.ok(counts.dynamic <= PAGES_DYNAMIC_LIMIT && counts.static <= PAGES_STATIC_LIMIT, JSON.stringify(counts));
  assert.equal(new Set(merged.map((r) => r.from)).size, merged.length, "Pages ignores a second rule for the same path");
  for (const r of existing) {
    const path = r.from.replace("*", "abc").replace(/:\w+/g, "abc");
    assert.deepEqual(resolveRedirect(merged, path), resolveRedirect(existing, path), path);
  }
});

test("too many rules stop the build instead of being dropped by the host", () => {
  const many = Array.from({ length: 1001 }, (_, i) => `t-${i}`);
  assert.throws(() => offSaleRules(site([], []), { tools: many, bundles: [] }, []), /refusing to build/);
  assert.throws(() => renderRedirects(Array.from({ length: 101 }, (_, i) => `/x${i}/*  /y  301`).join("\n"), []), /101 dynamic/);
});
