/**
 * Regression test for the Date-in-sql-template bug in assertBudgetAvailable
 * (guarded-executor.ts).
 *
 * Bug introduced with Phase A0b (May 2026): `computeWindowStart` returns a
 * Date, which was interpolated directly into sql`` templates via `${windowStart}`.
 * postgres-js's bind encoder can't serialize a raw Date through the
 * sql-template path (falls through to Buffer.byteLength(date) and throws
 * ERR_INVALID_ARG_TYPE). Same root cause as cert-audit A-7 / PR #43 in do.ts.
 *
 * Effect: every `internal_test` invocation of a `free_quota` or
 * `paid_with_free_tier` capability failed immediately before reaching the
 * executor, tripping the circuit breaker after 3 consecutive failures.
 * german-company-data and danish-company-data were stuck open from
 * 2026-05-15 until this fix was applied (2026-05-21).
 */

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * This reads the module itself and fails if the raw Date ever comes back.
 *
 * Verified in both directions on 2026-08-21: restoring the pre-fix
 * `const windowStart = computeWindowStart(...)` (no `.toISOString()`)
 * makes it fail; the shipped source passes.
 */
describe("guarded-executor.ts source — no Date reaches a sql template", () => {
  const source = readFileSync(
    fileURLToPath(new URL("./guarded-executor.ts", import.meta.url)),
    "utf8",
  );

  it("never binds computeWindowStart's return value without coercing it", () => {
    // Every CALL site (not the declaration on the next line) must end in
    // .toISOString() before the value can reach a sql`` template.
    const calls = [
      ...source.matchAll(/=\s*computeWindowStart\([^;]*?\)(\.toISOString\(\))?;/g),
    ];
    expect(calls.length).toBeGreaterThan(0);
    const uncoerced = calls.filter((m) => !m[1]).map((m) => m[0]);
    expect(uncoerced).toEqual([]);
  });

  it("declares the alert helper's window parameter as a string, not a Date", () => {
    // The helper re-binds the value into three more sql`` templates; typing
    // it as Date is what let the raw value travel there in the first place.
    expect(source).toMatch(/windowStart: string/);
    expect(source).not.toMatch(/windowStart: Date,/);
  });
});
