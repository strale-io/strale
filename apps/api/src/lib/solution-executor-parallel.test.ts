import { afterEach, describe, expect, it, vi } from "vitest";

type Step = { capabilitySlug: string; parallelGroup: number | null; inputMap: Record<string, string> };
const state = vi.hoisted(() => ({
  steps: [] as Step[],
  answers: {} as Record<string, Record<string, unknown>>,
  calls: {} as Record<string, unknown>,
  finished: [] as string[],
  /** The dispatcher's check of this step answers only after all of its siblings have finished. */
  slow: "",
}));
vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => Object.assign(
    Promise.resolve(state.steps.map(({ capabilitySlug: slug }) => ({ slug, capabilityType: "stable_api", isActive: true, visible: true, lifecycleState: "active" }))),
    { orderBy: async () => state.steps.map((step, i) => ({ ...step, stepOrder: i + 1, canParallel: step.parallelGroup !== null, gateCondition: null })) },
  ) }) }),
}) }));
vi.mock("../capabilities/index.js", () => ({ getExecutor: (slug: string) => async (input: unknown) => {
  state.calls[slug] = input;
  return { output: state.answers[slug], provenance: { source: "test" } };
} }));
vi.mock("./invocation-facts.js", () => ({ recordPaidInvocation: async ({ capabilitySlug }: { capabilitySlug: string }) => { state.finished.push(capabilitySlug); } }));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/guarded-executor.js")>(),
  assertGuardedAllow: async (slug: string) => {
    if (slug !== state.slow) return;
    const siblings = state.steps.filter((s) => s.parallelGroup !== null && s.capabilitySlug !== slug).map((s) => s.capabilitySlug);
    // Each turn of the event loop lets every step that can go on do so: no clock is involved.
    do await new Promise((resolve) => setImmediate(resolve)); while (!siblings.every((s) => state.finished.includes(s)));
  },
}));
import { aggregateSolutionOutcome, outcomeFromOutput } from "./execution-outcome.js";
import { executeSolution } from "./solution-executor.js";

const run = (steps: Step[], slow: string, inputs: Record<string, unknown> = {}) => {
  Object.assign(state, { steps, slow, calls: {}, finished: [] });
  return executeSolution("test-solution", { repo: "example", ...inputs }, { userId: null });
};
const analysis: Step = { capabilitySlug: "analysis", parallelGroup: 1, inputMap: { repo: "$input.repo" } };
afterEach(() => { state.answers = {}; });

// "" is the usual order, in which every step reads its inputs before a sibling answers.
describe.each([["last", true], ["at once", false]])("a step whose own check answers %s", (_when, late) => {
  it("does not get a sibling's result, and is skipped for want of it", async () => {
    state.answers = { analysis: { license: "MIT" }, licences: { compatible: true } };
    const result = await run([analysis, { capabilitySlug: "licences", parallelGroup: 1, inputMap: { licenses: "$steps[0].license" } }], late ? "licences" : "");
    expect(state.calls).toEqual({ analysis: { repo: "example" } });
    expect(result!.steps).toEqual({ analysis: { license: "MIT" }, licences: { skipped: true, reason: "All required inputs were not provided" } });
  });

  it("falls back to the caller's value, not to a sibling's", async () => {
    state.answers = { analysis: { license: "MIT" }, licences: { compatible: true } };
    await run([analysis, { capabilitySlug: "licences", parallelGroup: 1, inputMap: { licenses: "$steps[0].license" } }], late ? "licences" : "", { license: "Apache-2.0" });
    expect(state.calls["licences"]).toEqual({ licenses: "Apache-2.0" });
  });

  it("summarises the groups before its own, not its siblings", async () => {
    state.answers = { first: { found: true }, analysis: { license: "MIT" }, summary: { risk: "low" }, last: { risk: "none" } };
    await run([
      { capabilitySlug: "first", parallelGroup: null, inputMap: { repo: "$input.repo" } }, analysis,
      { capabilitySlug: "summary", parallelGroup: 1, inputMap: { check_results: "$all_results" } },
      { capabilitySlug: "last", parallelGroup: null, inputMap: { check_results: "$all_results", license: "$steps[1].license" } },
    ], late ? "summary" : "");
    expect(state.calls["summary"]).toEqual({ check_results: { first: { found: true } } });
    // A later group reads all of them.
    expect(state.calls["last"]).toEqual({ check_results: { first: { found: true }, analysis: { license: "MIT" }, summary: { risk: "low" } }, license: "MIT" });
  });

  it("is charged for the caller's own value, whatever a sibling answered", async () => {
    // The sibling returns general information, on which an answer is not charged.
    state.answers = { rules: { company_name: "Authority" }, screen: { hit: false } };
    const result = (await run([
      { capabilitySlug: "rules", parallelGroup: 1, inputMap: { country_code: "$input.country_code" } },
      { capabilitySlug: "screen", parallelGroup: 1, inputMap: { name: "$steps[0].company_name" } },
      { capabilitySlug: "other", parallelGroup: null, inputMap: { email: "$input.email" } },
    ], late ? "screen" : "", { country_code: "SE", company_name: "Example" }))!;
    expect(state.calls["screen"]).toEqual({ name: "Example" });
    expect(result.basis["screen"]).toBe("subject");
    const outcomes = Object.entries(result.steps).map(([slug, output]) => outcomeFromOutput(slug, output, undefined, result.basis[slug]));
    expect(aggregateSolutionOutcome(outcomes).billable).toBe(true);
  });

  it("gives the next group all results in step order", async () => {
    state.answers = { analysis: { license: "MIT" }, second: { found: true }, summary: { risk: "low" } };
    await run([
      analysis, { capabilitySlug: "second", parallelGroup: 1, inputMap: { repo: "$input.repo" } },
      { capabilitySlug: "summary", parallelGroup: null, inputMap: { check_results: "$all_results" } },
    ], late ? "analysis" : "");
    expect(JSON.stringify(state.calls["summary"])).toBe('{"check_results":{"analysis":{"license":"MIT"},"second":{"found":true}}}');
  });

  it("does not summarise when only a sibling returned something", async () => {
    state.answers = { analysis: { license: "MIT" }, summary: { risk: "low" } };
    const result = await run([analysis, { capabilitySlug: "summary", parallelGroup: 1, inputMap: { check_results: "$all_results" } }], late ? "summary" : "");
    expect(result!.steps["summary"]).toMatchObject({ skipped: true });
    expect(state.calls["summary"]).toBeUndefined();
  });
});
