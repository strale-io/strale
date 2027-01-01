import assert from "node:assert/strict";
import { test } from "node:test";
import { compare } from "./web-catalogue-check.mjs";

const many = Array.from({ length: 120 }, (_, i) => `tool-${i}`);
const catalogue = (slugs) => ({ capabilities: slugs.map((slug) => ({ slug })) });
const sitemap = (slugs) => slugs.map((s) => `<url><loc>https://strale.io/tools/${s}</loc></url>`).join("") + "<url><loc>https://strale.io/tools</loc></url>";

test("says nothing when the site shows what is on sale", () => {
  assert.deepEqual(compare(catalogue(many), sitemap(many)), { missing: [], leftOver: [] });
});
test("finds a tool that went on sale and one that was taken off", () => {
  assert.deepEqual(compare(catalogue([...many, "new"]), sitemap([...many, "gone"])), { missing: ["new"], leftOver: ["gone"] });
});
test("never reads an empty answer as every tool being gone", () => {
  assert.throws(() => compare(catalogue([]), sitemap(many)));
  assert.throws(() => compare(catalogue(many), "<html>blocked</html>"));
});
