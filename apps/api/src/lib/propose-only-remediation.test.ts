/**
 * Proposals must not look like fixes, and must not touch good test data
 * (follow-ups to PR #1263). The DB is a one-row stand-in for test_suites.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let suite: Record<string, unknown>;
const updates: Array<Record<string, unknown>> = [];

vi.mock("../db/index.js", () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: () => ({ limit: async () => [suite] }) }) }),
    update: () => ({
      set: (values: Record<string, unknown>) => ({
        where: async () => {
          updates.push(values);
          Object.assign(suite, values);
        },
      }),
    }),
  }),
}));
vi.mock("./dependency-health.js", () => ({ runDependencyHealthChecks: async () => ({}) }));

import { applyRemediation, checkStaleDate, type RemediationAction } from "./auto-remediation.js";
import { attemptRemediation, buildRunSummary, classifyFailure } from "./self-heal.js";

const INPUT = { query: "Carillion", date_from: "2018-01-01", date_to: "2018-12-31" };
const CAPTURED = new Date("2026-01-01T00:00:00Z");
const log = () => suite.autoRemediationLog as Array<Record<string, unknown>>;

beforeEach(() => {
  updates.length = 0;
  suite = {
    id: "suite-1",
    input: { ...INPUT },
    validationRules: { checks: [{ field: "companyName", operator: "not_null" }] },
    autoRemediationLog: null,
    updatedAt: CAPTURED,
  };
});

describe("self-heal on stale-looking test data", () => {
  const heal = () =>
    attemptRemediation("suite-1", "uk-gazette-notice-search", "known answer", "known_answer", "search window is in the past");

  it("escalates and never reports the failure as resolved", async () => {
    const result = await heal();
    expect(result).toMatchObject({ classification: "stale_test_data", outcome: "escalate" });
    expect(result.verificationPassed).toBeUndefined();
    expect(result.patchApplied).toBeUndefined();
    const summary = buildRunSummary(0, 1, [result]);
    expect(summary.autoResolved).toEqual([]);
    expect(summary.escalations).toHaveLength(1);
  });

  it("leaves the stored input alone and logs the proposal", async () => {
    await heal();
    expect(suite.input).toEqual(INPUT);
    expect(updates.every((u) => !("input" in u))).toBe(true);
    expect(log()).toEqual([expect.objectContaining({ rule: "stale_date", applied: false })]);
  });

  it.each(["Execution error: The Gazette search returned HTTP 500 for 2018-01-01", "Execution error: 500 Internal Server Error (2018)"])(
    "treats %s as the upstream's failure, not stale data",
    (reason) => expect(classifyFailure(reason, "known_answer")).toBe("upstream_dependency"),
  );

  it("does not blame the upstream for a wrong output that contains the words", () => {
    expect(classifyFailure("status_text: expected 'OK', got 'Internal Server Error'", "known_answer")).toBe("regression_breaking");
  });
});

describe("applyRemediation on proposals", () => {
  const proposal = () => checkStaleDate(INPUT)!;
  const rename: RemediationAction = {
    rule: "field_rename", confidence: "medium", applied: true,
    description: "companyName → company_name", changes: { companyName: "company_name" },
  };

  it("logs the same proposal once however often the suite fails", async () => {
    for (let run = 0; run < 3; run++) await applyRemediation("suite-1", [proposal()]);
    expect(log()).toHaveLength(1);
    expect(updates).toHaveLength(1);
  });

  it("still logs a different proposal", async () => {
    await applyRemediation("suite-1", [proposal()]);
    await applyRemediation("suite-1", [checkStaleDate({ date_from: "2018-01-01" })!]);
    expect(log()).toHaveLength(2);
  });

  it("does not mark the test as edited, so its baseline stays valid", async () => {
    await applyRemediation("suite-1", [proposal()]);
    expect(suite.updatedAt).toBe(CAPTURED);
  });

  it("still records and applies a real change beside a repeated proposal", async () => {
    await applyRemediation("suite-1", [proposal()]);
    await applyRemediation("suite-1", [proposal(), rename]);
    expect(log().map((e) => e.applied)).toEqual([false, true]);
    expect(suite.validationRules).toEqual({ checks: [{ field: "company_name", operator: "not_null" }] });
    expect(suite.updatedAt).not.toBe(CAPTURED);
  });
});
