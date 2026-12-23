/**
 * uk-gazette-notice-search, 2026-12: an upstream HTTP 500 was classified
 * `stale_input` because the fixture holds 2018 dates, and the stale_date rule
 * then rewrote the stored window to current-year dates. The Gazette holds no
 * Carillion notices there, so the known_answer failed `returned_count > 0` on
 * every later run and the tool sat below the correctness floor.
 */
import { describe, expect, it } from "vitest";
import { checkStaleDate } from "./auto-remediation.js";

describe("the stale_date rule never rewrites a test input", () => {
  it.each([
    ["a historical search window", { query: "Carillion", date_from: "2018-01-01", date_to: "2018-12-31" }],
    ["a date of birth", { date_of_birth: "1990-01-15" }],
    ["a date to be parsed", { date_string: "2025-03-04" }],
    ["a past data year", { year: 2025 }],
  ])("only proposes for %s", (_name, input) => {
    const action = checkStaleDate(input);
    expect(action).toMatchObject({ rule: "stale_date", applied: false });
    expect(action?.changes).toBeUndefined();
  });

  it("says nothing about an input with no past date", () => {
    expect(checkStaleDate({ query: "test", limit: 1 })).toBeNull();
  });
});
