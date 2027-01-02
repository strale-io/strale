/**
 * KYB Complete and Invoice Verify for a domain whose ending whois-lookup
 * refuses (DEC-20270102-H). The refusal is ours, so it may not count against
 * the company that is checked, and it costs that one check only. The refusal
 * and the narrative are the real ones; every other step answers a clean result.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildInvoiceVerify, buildKybComplete, COUNTRIES } from "../db/kyb-solution-builders.js";

const state = vi.hoisted(() => ({ executors: {} as Record<string, (input: any) => Promise<unknown>>, steps: [] as any[] }));
vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => Object.assign(
    Promise.resolve(state.steps.map((s) => ({ slug: s.capabilitySlug, capabilityType: "stable_api", isActive: true, visible: true, lifecycleState: "active" }))),
    { orderBy: async () => state.steps },
  ) }) }),
}) }));
vi.mock("../capabilities/index.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/index.js")>(),
  getExecutor: (slug: string) => state.executors[slug],
}));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/guarded-executor.js")>(),
  assertGuardedAllow: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./invocation-facts.js", () => ({ recordPaidInvocation: vi.fn().mockResolvedValue(undefined) }));
// Nobody is asked about a stopped ending; a call would fail the test.
vi.mock("node:net", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:net")>(),
  createConnection: () => { throw new Error("a registry was asked"); },
}));

import { getDirectExecutor } from "../capabilities/index.js";
import "../capabilities/whois-lookup.js";
import "../capabilities/risk-narrative-generate.js";
import { aggregateSolutionOutcome, outcomeFromOutput } from "./execution-outcome.js";
import { executeSolution } from "./solution-executor.js";
import { anyStepRetryable, chargedRunNextStep } from "./solution-step-failure.js";

const uk = COUNTRIES.find((c) => c.code === "uk")!;
const common = { [uk.inputField]: uk.exampleId };
const bundles = [
  [buildKybComplete(uk), { ...common, domain: "example.co.uk" }],
  [buildInvoiceVerify(uk), { ...common, sender_domain: "example.co.uk", iban: "GB33BUKB20201555555555" }],
] as const;

beforeEach(() => { delete process.env.ANTHROPIC_API_KEY; });

describe.each(bundles)("$slug for a .co.uk domain", (bundle, input) => {
  const run = async () => {
    state.steps = bundle.steps.map((s) => ({ ...s, gateCondition: null }));
    state.executors = Object.fromEntries(bundle.steps.map((s) => [s.capabilitySlug, async () => ({
      output: s.capabilitySlug === "uk-company-data" ? { company_name: "EXAMPLE LTD", status: "active" } : { answer: s.capabilitySlug },
      provenance: { source: "test" },
    })]));
    for (const slug of ["whois-lookup", "risk-narrative-generate"]) state.executors[slug] = getDirectExecutor(slug)!;
    return (await executeSolution(bundle.slug, input, { userId: null }))!;
  };

  it("marks the step as not covered, and the narrative does not count it", async () => {
    const result = await run();
    expect(result.steps["whois-lookup"]).toEqual({ skipped: true, not_covered: true, reason: "WHOIS is not offered for .uk domains" });
    const narrative = result.steps["risk-narrative-generate"] as Record<string, any>;
    const others = Object.values(result.steps).filter((s) => (s as any).skipped === true && !(s as any).not_covered).length;
    expect(narrative.flags.filter((f: any) => f.source_check === "whois-lookup")).toEqual([]);
    expect(narrative.flags).toHaveLength(others);
    expect(narrative.passed_checks).not.toContain("whois lookup");
    expect(narrative.summary).toMatch(/ WHOIS is not offered for \.uk domains\.$/);
  });

  it("keeps the charge, delivers every other step, and does not advise a paid rerun", async () => {
    const result = await run();
    const outcome = aggregateSolutionOutcome(Object.entries(result.steps).map(([slug, output]) => outcomeFromOutput(slug, output)));
    expect(outcome.billable).toBe(true);
    expect(result.failures.map((f) => [f.capability_slug, f.details.retryable])).toEqual([["whois-lookup", false]]);
    expect(chargedRunNextStep(anyStepRetryable(result.failures))).toMatch(/^Do not rerun this with the same input/);
  });
});
