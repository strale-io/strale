import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityInput } from "../capabilities/index.js";

/**
 * The Singapore bundles screen the registered name.
 *
 * Runs the real bundle executor, register tool and sanctions tool (its vendor
 * answers "no records"). The step lists are the ones production sells
 * (GET /v1/solutions, read 2026-12-23), cut to the steps that take the
 * register's answer; the other tools are stand-ins that record their input.
 */
type Step = { capabilitySlug: string; stepOrder: number; parallelGroup: number | null; inputMap: Record<string, string> };
const state = vi.hoisted(() => ({ steps: [] as Step[], asked: {} as Record<string, Record<string, unknown>> }));

vi.mock("../db/index.js", () => ({ getDb: () => ({
  select: () => ({ from: () => ({ where: () => {
    const rows = state.steps.map((s) => ({ slug: s.capabilitySlug, capabilityType: "stable_api", isActive: true, visible: true, lifecycleState: "active" }));
    return Object.assign(Promise.resolve(rows), {
      orderBy: async () => state.steps.map((s) => ({ ...s, canParallel: s.parallelGroup != null, gateCondition: null })),
    });
  } }) }),
}) }));
vi.mock("./metered-vendor-fetch.js", () => ({ meteredVendorFetch: vi.fn(async () => new Response(JSON.stringify({ found_records: [] }), { status: 200 })) }));
vi.mock("../capabilities/index.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../capabilities/index.js")>();
  return { ...real, getExecutor: (slug: string) => {
    const executor = real.getExecutor(slug);
    if (slug === "singapore-company-data") return executor;
    return async (input: CapabilityInput) => {
      state.asked[slug] = input;
      return executor ? executor(input) : { output: { checked: true }, provenance: { source: "test", fetched_at: "2026-12-23T00:00:00Z" } };
    };
  } };
});
vi.mock("../capabilities/guarded-executor.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../capabilities/guarded-executor.js")>(),
  assertGuardedAllow: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./invocation-facts.js", () => ({ recordPaidInvocation: vi.fn().mockResolvedValue(undefined) }));

import "../capabilities/singapore-company-data.js";
import "../capabilities/sanctions-check.js";
import { getExecutor } from "../capabilities/index.js";
import { executeSolution } from "./solution-executor.js";

const UEN = "197200078R";
const REGISTERED = "SINGAPORE AIRLINES LIMITED";
const NAME = "$steps[0].company_name";
const register: Step = { capabilitySlug: "singapore-company-data", stepOrder: 1, parallelGroup: null, inputMap: { company_name: "$input.company_name" } };
const BUNDLES: Record<string, Step[]> = {
  "kyb-essentials-sg": [register,
    { capabilitySlug: "sanctions-check", stepOrder: 2, parallelGroup: 1, inputMap: { name: NAME } },
    { capabilitySlug: "lei-lookup", stepOrder: 3, parallelGroup: 1, inputMap: { company_name: NAME } }],
  "kyb-complete-sg": [register,
    { capabilitySlug: "lei-lookup", stepOrder: 2, parallelGroup: 1, inputMap: { company_name: NAME } },
    { capabilitySlug: "sanctions-check", stepOrder: 3, parallelGroup: 2, inputMap: { name: NAME } },
    { capabilitySlug: "adverse-media-check", stepOrder: 5, parallelGroup: 2, inputMap: { entity_name: NAME } }],
  "invoice-verify-sg": [register,
    { capabilitySlug: "sanctions-check", stepOrder: 4, parallelGroup: 2, inputMap: { name: NAME } },
    { capabilitySlug: "adverse-media-check", stepOrder: 5, parallelGroup: 2, inputMap: { entity_name: NAME } }],
};
const FIELD: Record<string, string> = { "sanctions-check": "name", "adverse-media-check": "entity_name", "lei-lookup": "company_name" };

/** `total` is how many records match in the register: null when it does not say. */
function registerAnswers(found: string | string[] | null, uen = UEN, total?: number | null) {
  const records = (found === null ? [] : [found].flat()).map((entity_name) => ({
    uen, entity_name, entity_type_desc: "Local Company", uen_status_desc: "Registered", issuance_agency_desc: "ACRA",
    uen_issue_date: "1972-01-28", reg_street_name: "AIRLINE ROAD", reg_postal_code: "819829",
  }));
  const fetcher = vi.fn(async (url: unknown) => new Response(JSON.stringify({ success: true, result: {
    records: records.slice(0, Number(new URL(String(url)).searchParams.get("limit"))),
    ...(total !== null && { total: total ?? records.length }),
  } })));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

beforeEach(() => { state.asked = {}; vi.stubEnv("DILISENSE_API_KEY", "unit-test-placeholder"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe.each(Object.keys(BUNDLES))("%s", (bundle) => {
  const everyStep = (name: string) => Object.fromEntries(BUNDLES[bundle]!.slice(1).map((s) => [s.capabilitySlug, name]));
  async function run(company_name: string) {
    state.steps = BUNDLES[bundle]!;
    const result = (await executeSolution(bundle, { company_name }, { userId: null }))!;
    const asked = Object.fromEntries(Object.entries(state.asked).map(([slug, input]) => [slug, input[FIELD[slug]!]]));
    return { result, asked, screened: (result.steps["sanctions-check"] as { query: string }).query };
  }

  it.each([UEN, "1972 00078-r"])("screens the registered name when called with the UEN %s", async (typed) => {
    const fetcher = registerAnswers(REGISTERED);
    const { result, asked, screened } = await run(typed);
    expect(JSON.parse(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("filters")!)).toEqual({ uen: UEN });
    expect(result.errors).toEqual([]);
    expect(asked).toEqual(everyStep(REGISTERED));
    expect(screened).toBe(REGISTERED);
  });

  it("screens the registered name when the typed name only leaves out the legal form", async () => {
    registerAnswers("DBS BANK LTD.");
    expect((await run("DBS Bank")).asked).toEqual(everyStep("DBS BANK LTD."));
  });

  it("screens the typed name when the name search picked another company, and the answer says so", async () => {
    registerAnswers("ACME TRADING HOUSE PTE LTD");
    const { result, asked, screened } = await run("Acme Food Supplies");
    expect(asked).toEqual(everyStep("Acme Food Supplies"));
    expect(screened).toBe("Acme Food Supplies");
    expect(result.steps["singapore-company-data"]).toMatchObject({ entity_name: "ACME TRADING HOUSE PTE LTD" });
    expect(result.steps["singapore-company-data"]).not.toHaveProperty("company_name");
  });

  it("screens the typed name when the register finds nothing", async () => {
    registerAnswers(null);
    const { result, asked } = await run("Acme Food Supplies");
    expect(result.errors).toHaveLength(1);
    expect(asked).toEqual(everyStep("Acme Food Supplies"));
  });

  it("screens the typed name when more than one company has it, and the answer says so", async () => {
    registerAnswers(["ACME FOOD LLP", "ACME FOOD PTE. LTD."]);
    const { result, asked, screened } = await run("Acme Food");
    expect(asked).toEqual(everyStep("Acme Food"));
    expect(screened).toBe("Acme Food");
    expect(result.steps["singapore-company-data"]).toMatchObject({ entity_name: "ACME FOOD LLP" });
  });

  it.each(["Acme Foods 197200078R", "197200078RX"])("a text that is not a UEN as a whole is searched for as a name: %s", async (typed) => {
    const fetcher = registerAnswers(REGISTERED);
    const { asked } = await run(typed);
    expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("q")).toBe(typed);
    expect(asked).toEqual(everyStep(typed));
  });

  // Still open: without a registered name the executor passes the UEN itself on
  // as the name. These two pin what is screened today, not what should be.
  it.each<[string, string | null, string]>([
    ["finds nothing", null, UEN], ["returns the company of another UEN", "ACME TRADING HOUSE PTE LTD", "200000001A"],
  ])("screens the typed UEN, not a company name, when the register %s", async (_label, found, uen) => {
    registerAnswers(found, uen);
    const { result, asked, screened } = await run(UEN);
    expect(result.errors).toHaveLength(1);
    expect(asked).toEqual(everyStep(UEN));
    expect(screened).toBe(UEN);
    expect(JSON.stringify(result.steps)).not.toContain("ACME");
  });
});

describe("singapore-company-data company_name", () => {
  const run = async (input: CapabilityInput) => (await getExecutor("singapore-company-data")!(input)).output as Record<string, unknown>;

  it.each([[{ uen: UEN }], [{ company_name: UEN }], [{ task: UEN }], [{ company_name: " 1972-00078 r " }], [{ company_name: `UEN: ${UEN}` }]])("repeats entity_name for a UEN lookup: %j", async (input) => {
    registerAnswers(REGISTERED, " 197200078r ");
    expect(await run(input)).toMatchObject({ entity_name: REGISTERED, company_name: REGISTERED, legal_name: REGISTERED });
  });

  it("finds a UEN among other words in free text, without calling the match certain", async () => {
    const fetcher = registerAnswers(REGISTERED);
    const output = await run({ task: `check ${UEN} please` });
    expect(JSON.parse(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("filters")!)).toEqual({ uen: UEN });
    expect(output.entity_name).toBe(REGISTERED);
    expect(output).not.toHaveProperty("company_name");
  });

  it.each(["check 197200078RX please", "check A197200078R please"])("finds no UEN inside a longer word: %s", async (task) => {
    const fetcher = registerAnswers(REGISTERED);
    await run({ task });
    expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("q")).toBe(task);
  });

  it.each(["197200078R", "12345678A", "T08LL1234A", "S99FC1234B", "F12345678A"])("looks up %s as a UEN", async (uen) => {
    const fetcher = registerAnswers(REGISTERED, uen);
    await run({ company_name: uen });
    expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.has("filters")).toBe(true);
  });

  it.each(["Starbucks", "Acme Foods", "Singapore Airlines", "1972000789", "F1234567A"])("searches for %s as a name", async (name) => {
    const fetcher = registerAnswers(REGISTERED);
    await run({ company_name: name });
    expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("q")).toBe(name);
  });

  it.each<[string, string[], string | undefined]>([
    ["Acme Food", ["ACME FOOD LLP", "ACME FOOD PTE. LTD."], undefined],
    ["Acme Food", ["ACME FOOD PTE. LTD.", "ACME FOOD PTE. LTD."], undefined],
    ["Acme Food", ["ACME FOOD PTE. LTD.", "ACME FOOD HOLDINGS PTE. LTD."], "ACME FOOD PTE. LTD."],
    ["ACME FOOD PTE. LTD.", ["ACME FOOD PTE. LTD.", "ACME FOOD LLP"], "ACME FOOD PTE. LTD."],
    ["Acme Food Pte Ltd", ["ACME FOOD LLP", "ACME FOOD PTE. LTD."], undefined],
  ])("a name search for %s that finds %j repeats %s", async (sent, found, expected) => {
    registerAnswers(found);
    expect((await run({ company_name: sent })).company_name).toBe(expected);
  });

  it.each([
    ["DBS Bank", "DBS BANK LTD.", true], ["Tan & Sons", "TAN & SONS PTE. LTD.", true], ["tan & sons private limited", "TAN & SONS PTE. LTD.", true],
    ["Tan & Sons", "TAN & SONS LLP", true], ["Tan & Sons", "TAN & SONS LP", true],
    ["Tan", "TAN HOLDINGS LTD", false], ["Tan", "TAN GROUP PTE. LTD.", false], ["Tan 陈", "TAN PTE. LTD.", false], ["Tan", "TAN 陈 PTE. LTD.", false], ["Müller", "M LLER PTE. LTD.", false],
    ["Tan-Go", "TAN GO PTE. LTD.", true], ["Acme (S)", "ACME (S) PTE. LTD.", true], ["Tan’s Food", "TAN'S FOOD PTE. LTD.", true], ["C++", "C++ PTE. LTD.", true],
    ["C++", "C PTE. LTD.", false], ["Tan", "TAN++ PTE. LTD.", false], ["Acme+ Food", "ACME & FOOD PTE. LTD.", false], ["Tan & Sons", "TAN SONS PTE. LTD.", false], ["กา", "กี PTE. LTD.", false],
    ["Mu\u0308ller", "MÜLLER PTE. LTD.", true], ["Müller", "MU\u0308LLER PTE. LTD.", true], ["Cafe\u0301", "CAFE PTE. LTD.", false],
    ["Tan & Sons LLP", "TAN & SONS PTE. LTD.", false], ["Tan Holdings", "TAN LTD.", false], ["Tan Group", "TAN GROUP HOLDINGS LTD.", false], ["Tan", "TAN & SONS PTE. LTD.", false],
  ])("a name search for %s that finds %s: repeats the name %s", async (sent, found, same) => {
    registerAnswers(found);
    expect((await run({ company_name: sent })).company_name).toBe(same ? found : undefined);
  });

  const page = ["SUNRISE LLP", ...Array.from({ length: 19 }, (_, i) => `SUNRISE TRADING ${i} PTE. LTD.`)];
  it.each<[string, string, string[], number | null, string | undefined]>([
    ["the register has more matches than it returned", "Sunrise", page, 21, undefined],
    ["the register returned a full page and gives no total", "Sunrise", page, null, undefined],
    ["the legal form was sent", "Sunrise LLP", page, 340, "SUNRISE LLP"],
    ["every match was returned", "Sunrise", page, 20, "SUNRISE LLP"],
    ["the page is not full and there is no total", "Sunrise", page.slice(0, 19), null, "SUNRISE LLP"],
  ])("a name search when %s: %s", async (_label, sent, found, total, expected) => {
    registerAnswers(found, UEN, total);
    const output = await run({ company_name: sent });
    expect(output.entity_name).toBe("SUNRISE LLP");
    expect(output.company_name).toBe(expected);
  });

  it.each(["UEN 197200078R", "UEN: 197200078R", "197200078R (SIA)", "197200078R,", "uen:197200078r / 197200078R"])("looks up the one UEN in the uen field: %s", async (uen) => {
    const fetcher = registerAnswers(REGISTERED);
    expect(await run({ uen })).toMatchObject({ uen: UEN, company_name: REGISTERED });
    expect(JSON.parse(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("filters")!)).toEqual({ uen: UEN });
  });

  it.each(["Microsoft", "Starbucks", "DBS Bank", "197200078", "197200078RX", "197200078R or 200000001A"])("never searches for a name sent as uen: %s", async (uen) => {
    const fetcher = registerAnswers(REGISTERED);
    for (const input of [{ uen }, { uen, company_name: "Acme" }, { uen, task: `check ${UEN}` }]) {
      await expect(run(input)).rejects.toThrow(`No Singapore entity found for UEN ${uen}.`);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("does not take a UEN out of a company name", async () => {
    const fetcher = registerAnswers(REGISTERED);
    await run({ company_name: `Acme Foods ${UEN}`, task: UEN });
    expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("q")).toBe(`Acme Foods ${UEN}`);
  });

  it("treats a record with another UEN, or none, as not found", async () => {
    for (const other of ["200000001A", "", null as unknown as string]) {
      registerAnswers(REGISTERED, other);
      await expect(run({ uen: UEN })).rejects.toThrow(`No Singapore entity found for UEN ${UEN}.`);
    }
  });

  it("is left out when the found name is a different one, and entity_name still says what was found", async () => {
    registerAnswers("ACME TRADING HOUSE PTE LTD");
    const output = await run({ company_name: "Acme Food Supplies" });
    expect(output).not.toHaveProperty("company_name");
    expect(output).toMatchObject({ entity_name: "ACME TRADING HOUSE PTE LTD", legal_name: "ACME TRADING HOUSE PTE LTD" });
  });

  it("is left out when the register has no name on the record", async () => {
    registerAnswers("");
    const output = await run({ uen: UEN });
    expect(output).not.toHaveProperty("company_name");
    expect(output.entity_name).toBeNull();
  });
});
