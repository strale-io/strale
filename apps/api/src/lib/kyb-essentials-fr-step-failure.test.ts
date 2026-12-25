import { beforeEach, expect, it, vi } from "vitest";
import { buildKybEssentials, COUNTRIES } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";

/**
 * The French insolvency step in KYB Essentials France. A source that is down
 * must cost the buyer that one check, not the bundle or its price.
 */
const bundle = buildKybEssentials(COUNTRIES.find((c) => c.code === "fr")!);
const state = vi.hoisted(() => ({ executors: {} as Record<string, (input: any) => Promise<unknown>>, steps: [] as any[] }));
vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => Object.assign(
    Promise.resolve(state.steps.map((s) => ({ slug: s.capabilitySlug, capabilityType: "stable_api", isActive: true, visible: true, lifecycleState: "active" }))),
    { orderBy: async () => state.steps },
  ) }) }),
}) }));
vi.mock("../capabilities/index.js", () => ({ getExecutor: (slug: string) => state.executors[slug] }));
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/guarded-executor.js")>(),
  assertGuardedAllow: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./invocation-facts.js", () => ({ recordPaidInvocation: vi.fn().mockResolvedValue(undefined) }));
import { executeSolution } from "./solution-executor.js";
import { aggregateSolutionOutcome, outcomeFromOutput } from "./execution-outcome.js";

const STEP = "french-insolvency-check";
const step = bundle.steps.find((s) => s.capabilitySlug === STEP);

beforeEach(() => {
  state.steps = bundle.steps.map((s) => ({ ...s, gateCondition: null }));
  state.executors = Object.fromEntries(bundle.steps.map((s) => [s.capabilitySlug, async () => ({
    output: s.capabilitySlug === "french-company-data"
      ? { company_name: "EXEMPLE", siren: "999999998", vat_number: "FR00999999998", status: "active" } : { answer: s.capabilitySlug },
    provenance: { source: "test" },
  })]));
});

it("runs next to the other checks, on the SIREN the registry returned", async () => {
  expect(step).toMatchObject({ stepOrder: 5, parallelGroup: 1, canParallel: true });
  const seen = vi.fn(async (_input: unknown) => ({ output: { result_count: 0, insolvency_notices: [] }, provenance: { source: "bodacc.fr" } }));
  state.executors[STEP] = seen;
  const result = await executeSolution(bundle.slug, { siren: "999 999 998 00012" }, { userId: null });
  expect(seen.mock.calls[0][0]).toMatchObject({ siren: "999999998" });
  expect(result?.errors).toEqual([]);
});

it("a failure of the step costs that check only: the others are delivered and billed at the same price", async () => {
  state.executors[STEP] = async () => { throw new Error("BODACC API returned HTTP 400."); };
  const result = await executeSolution(bundle.slug, { siren: "999999998" }, { userId: null });
  expect(result?.failures.map((f) => f.capability_slug)).toEqual([STEP]);
  expect(result?.steps[STEP]).not.toHaveProperty("platform_withheld");
  expect(result?.steps["french-company-data"]).toMatchObject({ company_name: "EXEMPLE" });
  const outcome = aggregateSolutionOutcome(Object.entries(result!.steps).map(([slug, output]) => outcomeFromOutput(slug, output)));
  expect(outcome.billable).toBe(true);
  expect(bundle.priceCents).toBe(150);
});

it("is added to no other bundle: KYB Complete and Invoice Verify France already read the same gazette", () => {
  expect(SOLUTIONS.some((s) => s.steps.some((x) => x.capabilitySlug === STEP))).toBe(false);
  expect(COUNTRIES.filter((c) => buildKybEssentials(c).steps.some((s) => s.capabilitySlug === STEP)).map((c) => c.code)).toEqual(["fr"]);
});
