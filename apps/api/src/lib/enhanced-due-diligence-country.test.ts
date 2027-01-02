/**
 * Enhanced Due Diligence asks the UK company register about UK companies only.
 *
 * Eight digits look the same in many registers (Estonia, Denmark, the
 * Netherlands), so only the country the caller sent can tell. Runs the real
 * bundle executor and the real UK register tool, with the register's own API
 * stubbed; the other steps are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

import { getDirectExecutor } from "../capabilities/index.js";
import "../capabilities/uk-company-data.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { executeSolution } from "./solution-executor.js";

const REGISTER = "uk-company-data";
const bundle = SOLUTIONS.find((s) => s.slug === "enhanced-due-diligence")!;
const OTHERS = bundle.steps.map((s) => s.capabilitySlug).filter((slug) => slug !== REGISTER);

describe("enhanced-due-diligence: the UK register step", () => {
  let asked: string[];

  beforeEach(() => {
    asked = [];
    vi.stubEnv("COMPANIES_HOUSE_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      asked.push(new URL(url).pathname);
      return Response.json(url.includes("/officers") ? { items: [] } : { company_name: "UNRELATED UK COMPANY LTD", company_number: "12345678", company_status: "active" });
    }));
    state.steps = bundle.steps.map((s) => ({ ...s, gateCondition: null }));
    state.executors = Object.fromEntries(OTHERS.map((slug) => [slug, async () => ({ output: { answer: slug }, provenance: { source: "test" } })]));
    state.executors[REGISTER] = getDirectExecutor(REGISTER)!;
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  const run = async (input: Record<string, unknown>) =>
    (await executeSolution(bundle.slug, { company_name: "Example Company", ...input }, { userId: null }))!;
  const othersAnswered = (result: Awaited<ReturnType<typeof run>>) =>
    expect(OTHERS.map((slug) => result.steps[slug])).toEqual(OTHERS.map((slug) => ({ answer: slug })));

  it("does not look up an Estonian company's number, and says why", async () => {
    const result = await run({ country_code: "EE", company_number: "12345678" });
    expect(asked).toEqual([]);
    expect(JSON.stringify(result.steps)).not.toContain("UNRELATED");
    expect(result.errors).toEqual([expect.stringContaining('it was sent with the country "EE"')]);
    othersAnswered(result);
  });

  it("looks up a UK company's number", async () => {
    const result = await run({ country_code: "GB", company_number: "12345678" });
    expect(asked.sort()).toEqual(["/company/12345678", "/company/12345678/officers"]);
    expect(result.steps[REGISTER]).toMatchObject({ company_number: "12345678" });
    expect(result.errors).toEqual([]);
  });

  it("is skipped without an error when no number was sent", async () => {
    const result = await run({ country_code: "EE" });
    expect(asked).toEqual([]);
    expect(result.steps[REGISTER]).toMatchObject({ skipped: true });
    expect(result.errors).toEqual([]);
    othersAnswered(result);
  });
});
