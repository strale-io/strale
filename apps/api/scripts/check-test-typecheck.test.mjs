import { test } from "node:test";
import assert from "node:assert/strict";
import { parseErrors, compare, inSlice } from "./check-test-typecheck.mjs";

const out = [
  "src/lib/a.test.ts(1,2): error TS2345: bad arg",
  "src/lib/a.test.ts(5,2): error TS2322: bad type",
  "src/routes/b.test.ts(3,1): error TS2339: nope",
].join("\n");

test("parseErrors counts errors per file", () => {
  assert.deepEqual(parseErrors(out), { "src/lib/a.test.ts": 2, "src/routes/b.test.ts": 1 });
});

test("only the enforced slice is in scope", () => {
  assert.equal(inSlice("src/lib/a.test.ts"), true);
  assert.equal(inSlice("src/test-helpers/x.ts"), true);
  assert.equal(inSlice("src/routes/b.test.ts"), false);
});

test("growth and unknown files fail; shrinking passes and is reported", () => {
  const base = { "src/lib/a.test.ts": 2 };
  assert.deepEqual(compare({ "src/lib/a.test.ts": 2 }, base), { failures: [], improved: [] });
  assert.equal(compare({ "src/lib/a.test.ts": 3 }, base).failures.length, 1);
  assert.equal(compare({ "src/lib/a.test.ts": 2, "src/lib/new.test.ts": 1 }, base).failures.length, 1);
  const better = compare({ "src/lib/a.test.ts": 1 }, base);
  assert.equal(better.failures.length, 0);
  assert.equal(better.improved.length, 1);
});
