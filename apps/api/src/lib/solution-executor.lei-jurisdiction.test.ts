/**
 * A bundle hands lei-lookup the registry's name, and the country as the registry
 * writes it ("england-wales" from Companies House).
 */
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ steps: [] as Array<{ capabilitySlug: string }> }));
vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => {
    const rows = state.steps.map((s) => ({ slug: s.capabilitySlug, capabilityType: "stable_api", isActive: true, visible: true, lifecycleState: "active" }));
    return Object.assign(Promise.resolve(rows), { orderBy: async () => state.steps.map((s) => ({ ...s, gateCondition: null })) });
  } }) }),
}) }));
vi.mock("../capabilities/index.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../capabilities/index.js")>();
  const registry = { company_name: "TESCO PLC", jurisdiction: "england-wales", vat_number: null };
  return {
    ...actual,
    getExecutor: (slug: string) =>
      slug === "lei-lookup"
        ? actual.getDirectExecutor(slug)
        : async () => ({ output: slug === "uk-company-data" ? registry : {}, provenance: { source: "test" } }),
  };
});
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/guarded-executor.js")>(),
  assertGuardedAllow: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./invocation-facts.js", () => ({ recordPaidInvocation: vi.fn().mockResolvedValue(undefined) }));
import "../capabilities/lei-lookup.js";
import { executeSolution } from "./solution-executor.js";
import { buildKybEssentials, COUNTRIES } from "../db/kyb-solution-builders.js";

afterEach(() => vi.unstubAllGlobals());

it("kyb-essentials-uk still finds the LEI of TESCO PLC", async () => {
  state.steps = buildKybEssentials(COUNTRIES.find((c) => c.code === "uk")!).steps;
  const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: [{
    id: "A", attributes: { lei: "A", entity: { legalName: { name: "TESCO PLC" }, status: "ACTIVE", legalAddress: { country: "GB" } } },
  }] })));
  vi.stubGlobal("fetch", fetchMock);
  const result = await executeSolution("kyb-essentials-uk", { company_number: "00445790" }, { userId: null });
  expect(result?.errors).toEqual([]);
  expect(result?.steps["lei-lookup"]).toMatchObject({ lei: "A", legal_name: "TESCO PLC" });
  expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining("filter[entity.legalAddress.country]=GB"), expect.anything());
});
