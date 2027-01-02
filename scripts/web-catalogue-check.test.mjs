import assert from "node:assert/strict";
import { test } from "node:test";
import { compare, MAX_TRIES, nextTry } from "./web-catalogue-check.mjs";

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

/** What each hourly run does, given what differs at each. */
const hours = (...differences) => {
  let state = null;
  return differences.map((d) => {
    const next = nextTry(state, d);
    state = next.state;
    return next.stuck ? "stuck" : next.rebuild ? "rebuild" : "same";
  });
};
test("stops rebuilding when it does not help, and starts again once the site has matched", () => {
  assert.equal(MAX_TRIES, 3);
  assert.deepEqual(hours(["a"], ["a"], ["a"], ["a"], ["a", "b"], [], ["a"]), ["rebuild", "rebuild", "rebuild", "stuck", "stuck", "same", "rebuild"]);
});
test("does not count rebuilds that worked, however many tools go on sale in a row", () => {
  assert.deepEqual(hours(["a"], ["b"], ["c"], ["d"], ["e"]), Array(5).fill("rebuild"));
});
test("counts a build that keeps failing while more tools go on sale", () => {
  assert.deepEqual(hours(["a"], ["a", "b"], ["a", "b", "c"], ["a", "b", "c", "d"]), ["rebuild", "rebuild", "rebuild", "stuck"]);
});
