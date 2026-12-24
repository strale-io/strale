import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * Two steps of one parallel group, where the second takes its name from the
 * first. Whether the first one's answer is there yet must not decide what is
 * screened: the name rule and the step's own input have to read the same
 * results. If they do not, the caller's number is screened as a name, or the
 * caller's own text without the remark that nobody confirmed it.
 */
const state = vi.hoisted(() => ({ calls: [] as unknown[], registerAnswered: false, late: false }));
const STEPS = [
  { capabilitySlug: "german-company-data", inputMap: { company_name: "$input.company_name" } },
  { capabilitySlug: "sanctions-check", inputMap: { name: "$steps[0].company_name" } },
];
vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => Object.assign(
    Promise.resolve(STEPS.map(({ capabilitySlug: slug }) => ({ slug, capabilityType: "stable_api", isActive: true, visible: true, lifecycleState: "active" }))),
    { orderBy: async () => STEPS.map((step, i) => ({ ...step, stepOrder: i + 1, canParallel: true, parallelGroup: 1, gateCondition: null })) },
  ) }) }),
}) }));
vi.mock("../capabilities/index.js", () => ({ getExecutor: (slug: string) => async (input: unknown) => {
  if (slug === "sanctions-check") state.calls.push(input);
  return { output: slug === "sanctions-check" ? { is_sanctioned: false } : { company_name: "Example Trading GmbH" }, provenance: { source: "test" } };
} }));
vi.mock("./invocation-facts.js", () => ({ recordPaidInvocation: async ({ capabilitySlug }: { capabilitySlug: string }) => { state.registerAnswered ||= capabilitySlug === "german-company-data"; } }));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/guarded-executor.js")>(),
  // Each turn of the event loop lets the other step go on: no clock is involved.
  assertGuardedAllow: async (slug: string) => {
    if (slug === "sanctions-check" && state.late) do await new Promise((resolve) => setImmediate(resolve)); while (!state.registerAnswered);
  },
}));
import { executeSolution } from "./solution-executor.js";

afterEach(() => { Object.assign(state, { calls: [], registerAnswered: false }); });

describe.each([["after", true], ["before", false]])("a screening beside the step that gives its name, when it reads its input %s that step answered", (_when, late) => {
  const run = async (company_name: string) => {
    state.late = late;
    return (await executeSolution("test-solution", { company_name }, { userId: null }))!.steps["sanctions-check"] as Record<string, unknown>;
  };

  it("never screens the caller's number", async () => {
    await run("HRB 12345");
    expect(state.calls).not.toContainEqual(expect.objectContaining({ name: "HRB 12345" }));
  });

  it("marks the caller's own text when it screens that", async () => {
    const answer = await run("Example Trading");
    expect(state.calls).toHaveLength(1);
    const [{ name }] = state.calls as [{ name: string }];
    expect(answer.checked_name).toEqual(name === "Example Trading GmbH" ? undefined : expect.objectContaining({ value: "Example Trading", confirmed_by_register: false }));
  });
});
