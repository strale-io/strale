/**
 * A scheduled test must notice a wrong answer, not learn it. The DB is a
 * stand-in with one suite, its latest result and its capability, and the
 * failure reason comes from the real checker, so the text stays in step.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

let suite: Record<string, unknown>;
let latestResult: Record<string, unknown>;
const events: Array<Record<string, unknown>> = [];

vi.mock("../db/index.js", async () => {
  const { testResults, capabilities } = await import("../db/schema.js");
  return {
    getDb: () => ({
      select: () => ({
        from: (table: unknown) => {
          const rows = table === testResults ? [latestResult] : table === capabilities ? [{ outputSchema: null }] : [suite];
          return { where: () => ({ limit: async () => rows, orderBy: () => ({ limit: async () => rows }) }) };
        },
      }),
      update: () => ({ set: (values: Record<string, unknown>) => ({ where: async () => void Object.assign(suite, values) }) }),
      insert: () => ({ values: async (row: Record<string, unknown>) => void events.push(row) }),
    }),
  };
});

import { analyzeAndRemediate, applyRemediation, isVolatileField } from "./auto-remediation.js";
import { runKnownAnswerCheck } from "./known-answer-checks.js";

type Check = { field: string; operator: string; value?: unknown; values?: unknown[] };

/** One failing run of a known-answer suite, through the same two calls the test runner makes. */
async function failOnce(check: Check, output: Record<string, unknown>) {
  if (!suite.validationRules) suite.validationRules = { checks: [check] };
  const { passed, reason } = runKnownAnswerCheck(check as never, output);
  expect(passed).toBe(false);
  latestResult = { actualOutput: output, failureReason: reason };
  suite.lastClassification = { verdict: "upstream_changed", reason };
  const actions = await analyzeAndRemediate(suite as never);
  await applyRemediation("suite-1", actions);
  return actions;
}
const checks = () => (suite.validationRules as { checks: Check[] }).checks;

beforeEach(() => {
  events.length = 0;
  suite = {
    id: "suite-1", capabilitySlug: "norwegian-company-data", testName: "known answer", testType: "known_answer",
    input: { org_number: "923609016" }, validationRules: null, autoRemediationLog: null,
  };
});

describe("a changed answer on a field that carries meaning", () => {
  it.each([
    ["status", "active", { status: "normal" }],
    ["registry_status.status", "active", { registry_status: { status: "normal" } }],
    ["state", "CA", { state: "DE" }],
    ["risk_score", 10, { risk_score: 90 }],
    ["risk.rating", "low", { risk: { rating: "high" } }],
    ["sanctions.match_count", 0, { sanctions: { match_count: 3 } }],
    ["insolvency_count", 0, { insolvency_count: 1 }],
    ["companyStatus", "active", { companyStatus: "dissolved" }],
    ["is_active_rate_payer", true, { is_active_rate_payer: false }],
    ["recommendation", "proceed", { recommendation: "do_not_proceed" }],
    ["approval_recommendation", "approve", { approval_recommendation: "reject" }],
    ["found", true, { found: false }],
    ["exists", true, { exists: false }],
    ["strength", "weak", { strength: "strong" }],
    ["registered_address", "Main Street 1", { registered_address: "Main Street 2" }],
    ["exchange", "NYSE", { exchange: "NASDAQ" }],
  ])("%s keeps its expectation and raises one finding", async (field, expected, output) => {
    const check = { field, operator: "equals", value: expected };
    for (let run = 0; run < 3; run++) await failOnce(check, output);

    expect(checks()).toEqual([{ field, operator: "equals", value: expected }]);
    expect(events).toEqual([
      expect.objectContaining({
        eventType: "known_answer_meaning_change",
        capabilitySlug: "norwegian-company-data",
        tier: 2,
        actionTaken: expect.stringContaining(field),
        details: expect.objectContaining({ suite_id: "suite-1", field, expected }),
      }),
    ]);
    expect(suite.autoRemediationLog).toEqual([expect.objectContaining({ applied: false })]);
  });

  it("raises a finding for a list of allowed answers too", async () => {
    const check = { field: "status", operator: "in", values: ["active", "registered"] };
    await failOnce(check, { status: "normal" });
    expect(checks()).toEqual([check]);
    expect(events).toEqual([expect.objectContaining({ details: expect.objectContaining({ expected: ["active", "registered"], actual: "normal" }) })]);
  });

  it("raises a second finding when the answer changes again", async () => {
    const check = { field: "status", operator: "equals", value: "active" };
    await failOnce(check, { status: "normal" });
    await failOnce(check, { status: "deleted" });
    expect(events.map((e) => (e.details as { actual: string }).actual)).toEqual(["normal", "deleted"]);
  });
});

describe("a field that comes back empty", () => {
  it.each(["status", "risk_level", "company_name", "is_active"])("%s keeps its not-empty check", async (field) => {
    await failOnce({ field, operator: "not_null" }, { [field]: null });
    expect(checks()).toEqual([{ field, operator: "not_null" }]);
    expect(events).toEqual([expect.objectContaining({ eventType: "known_answer_meaning_change", tier: 2 })]);
  });

  it("an optional field still loses its check", async () => {
    await failOnce({ field: "website", operator: "not_null" }, { website: null });
    expect(checks()).toEqual([]);
    expect(events).toEqual([]);
  });
});

describe("a genuinely volatile field", () => {
  it.each([
    ["employee_count", 100, 120],
    ["price", 10, 11],
    ["result_count", 5, 6],
    ["last_updated", "2026-01-01", "2026-02-01"],
    ["sanctions.last_modified", "2026-01-01", "2026-02-01"],
    ["total_results_found", 5, 6],
    ["found_count", 2, 3],
    ["exchange_rate", 11.2, 11.4],
    ["exchange_fee", 1, 2],
  ])("%s is still relearned, without a finding", async (field, expected, actual) => {
    const output = field.split(".").reduceRight<unknown>((value, key) => ({ [key]: value }), actual);
    await failOnce({ field, operator: "equals", value: expected }, output as Record<string, unknown>);
    expect(checks()).toEqual([{ field, operator: "equals", value: actual }]);
    expect(events).toEqual([]);
  });
});

// Real manifest fields next to the protected answers: a changed number or advice text there is not a finding.
it.each(["articles_found", "duplicates_found", "max_depth_found", "keywords_found", "strengths", "index_recommendations"])(
  "%s raises no finding when it changes",
  async (field) => {
    await failOnce({ field, operator: "equals", value: 5 }, { [field]: 6 });
    expect(events).toEqual([]);
  },
);

it.each(["language_code", "address.country", "statement", "corporate_name", "message", "account_type"])(
  "%s is not volatile because of letters inside another word",
  (field) => expect(isVolatileField(field)).toBe(false),
);
