/**
 * Regression: the free public Trust Index must never spend money upstream.
 *
 * Every cache refresh ran the Dilisense sanctions name search for each of
 * its 25 protocols on Strale's own account. Outside crawlers hit the page
 * daily (and redeploys emptied the cache), which came to roughly 1,250 of
 * the 1,445 calls Dilisense billed for November 2026. The refresh now runs
 * inside the paid-call guard. Removing the `runWithoutPaidCalls` wrap in
 * `refresh()` makes this test fail: the stubbed paid call then goes through.
 */
import { describe, it, expect, vi } from "vitest";
import { assertPaidCallAllowed } from "../lib/paid-call-guard.js";

const paidCallOutcomes: Array<"allowed" | "blocked"> = [];

vi.mock("./index.js", () => ({
  compose: vi.fn(async (ctx: { target: string }) => {
    await Promise.resolve(); // cross an await, as the real evaluators do
    try {
      assertPaidCallAllowed("dilisense");
      paidCallOutcomes.push("allowed");
    } catch {
      paidCallOutcomes.push("blocked");
    }
    return { context: { target: ctx.target }, evidence: {}, evaluators: [] };
  }),
  computeVerdict: vi.fn(() => ({
    verdict: "proceed",
    confidence: 0.5,
    reason_codes: [],
    critical_flags: [],
    evidence_completeness: "partial",
  })),
}));

describe("trust index refresh", () => {
  it("refuses every paid upstream call", async () => {
    const { refresh } = await import("./trust-index.js");
    const snapshot = await refresh();
    expect(snapshot.entries).toHaveLength(25);
    expect(paidCallOutcomes).toHaveLength(25);
    expect(paidCallOutcomes.every((o) => o === "blocked")).toBe(true);
  });

  it("leaves calls outside the refresh unguarded", () => {
    expect(() => assertPaidCallAllowed("dilisense")).not.toThrow();
  });
});
