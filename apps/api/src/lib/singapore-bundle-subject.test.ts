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
import { isCapabilityRefusal, isRefusalMessage } from "./capability-refusal.js";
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
  return registerRecords((found === null ? [] : [found].flat()).map((entity_name) => ({ entity_name, uen, uen_status_desc: "Registered" })), total);
}
function registerRecords(found: Array<{ entity_name: string; uen: string; uen_status_desc: string }>, total?: number | null) {
  const records = found.map((record) => ({
    ...record, entity_type_desc: "Local Company", issuance_agency_desc: "ACRA",
    uen_issue_date: "1972-01-28", reg_street_name: "AIRLINE ROAD", reg_postal_code: "819829",
  }));
  const fetcher = vi.fn(async (url: unknown) => new Response(JSON.stringify({ success: true, result: {
    records: records.slice(0, Number(new URL(String(url)).searchParams.get("limit"))),
    ...(total !== null && { total: total ?? records.length }),
  } })));
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

/** The words the register was asked for, and in which field. */
const searched = (fetcher: ReturnType<typeof registerAnswers>) => JSON.parse(new URL(String(fetcher.mock.calls[0]![0])).searchParams.get("q")!);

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

  it("screens the typed name when the name search finds only another company, which is not returned", async () => {
    registerAnswers("ACME TRADING HOUSE PTE LTD");
    const { result, asked, screened } = await run("Acme Food Supplies");
    expect(asked).toEqual(everyStep("Acme Food Supplies"));
    expect(screened).toBe("Acme Food Supplies");
    expect(result.errors).toEqual([expect.stringContaining('No confident Singapore registry match for "Acme Food Supplies"')]);
    expect(result.steps["singapore-company-data"]).not.toHaveProperty("entity_name");
  });

  it("screens the typed name when the register finds nothing", async () => {
    registerAnswers(null);
    const { result, asked } = await run("Acme Food Supplies");
    expect(result.errors).toHaveLength(1);
    expect(asked).toEqual(everyStep("Acme Food Supplies"));
  });

  it("screens the typed name when more than one company has it, and names them", async () => {
    registerAnswers(["ACME FOOD LLP", "ACME FOOD PTE. LTD."]);
    const { result, asked, screened } = await run("Acme Food");
    expect(asked).toEqual(everyStep("Acme Food"));
    expect(screened).toBe("Acme Food");
    expect(result.errors).toEqual([expect.stringMatching(/Ambiguous Singapore company name "Acme Food": 2 entities .*ACME FOOD LLP.*ACME FOOD PTE\. LTD\./)]);
    expect(result.steps["singapore-company-data"]).not.toHaveProperty("entity_name");
  });

  it.each(["Acme Foods 197200078R", "197200078RX"])("a text that is not a UEN as a whole is searched for as a name: %s", async (typed) => {
    const fetcher = registerAnswers(REGISTERED);
    const { asked } = await run(typed);
    expect(searched(fetcher)).toEqual({ entity_name: typed.toLowerCase() });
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
    await expect(run({ task })).rejects.toThrow("No confident Singapore registry match");
    expect(searched(fetcher)).toEqual({ entity_name: task.toLowerCase() });
  });

  it.each(["197200078R", "12345678A", "T08LL1234A", "S99FC1234B", "F12345678A"])("looks up %s as a UEN", async (uen) => {
    const fetcher = registerAnswers(REGISTERED, uen);
    await run({ company_name: uen });
    expect(new URL(String(fetcher.mock.calls[0]![0])).searchParams.has("filters")).toBe(true);
  });

  it.each(["Starbucks", "Acme Foods", "Singapore Airlines", "1972000789", "F1234567A"])("searches for %s as a name", async (name) => {
    const fetcher = registerAnswers(`${name} LTD.`);
    expect((await run({ company_name: name })).entity_name).toBe(`${name} LTD.`);
    expect(searched(fetcher)).toEqual({ entity_name: name.toLowerCase() });
  });

  it.each<[string, string[], string | undefined]>([
    ["Acme Food", ["ACME FOOD LLP", "ACME FOOD PTE. LTD."], undefined],
    ["Acme Food", ["ACME FOOD PTE. LTD.", "ACME FOOD PTE. LTD."], undefined],
    ["Acme Food", ["ACME FOOD PTE. LTD.", "ACME FOOD HOLDINGS PTE. LTD."], "ACME FOOD PTE. LTD."],
    ["ACME FOOD PTE. LTD.", ["ACME FOOD PTE. LTD.", "ACME FOOD LLP"], "ACME FOOD PTE. LTD."],
    ["Acme Food Pte Ltd", ["ACME FOOD LLP", "ACME FOOD PTE. LTD."], "ACME FOOD PTE. LTD."],
  ])("a name search for %s that finds %j repeats %s, or is refused", async (sent, found, expected) => {
    registerAnswers(found);
    const answer = run({ company_name: sent });
    if (expected === undefined) await expect(answer).rejects.toThrow(`Ambiguous Singapore company name "${sent}": 2 entities are exact matches`);
    else expect((await answer).company_name).toBe(expected);
  });

  // "same": the registered name is repeated in company_name. "near": returned, but without company_name.
  it.each<[string, string, "same" | "near" | "refused"]>([
    ["DBS Bank", "DBS BANK LTD.", "same"], ["Tan & Sons", "TAN & SONS PTE. LTD.", "same"], ["tan & sons private limited", "TAN & SONS PTE. LTD.", "same"],
    ["Tan & Sons", "TAN & SONS LLP", "same"], ["Tan & Sons", "TAN & SONS LP", "same"],
    ["Tan", "TAN HOLDINGS LTD", "refused"], ["Tan", "TAN GROUP PTE. LTD.", "refused"], ["Tan 陈", "TAN PTE. LTD.", "refused"], ["Tan", "TAN 陈 PTE. LTD.", "refused"], ["Müller", "M LLER PTE. LTD.", "refused"],
    ["Tan-Go", "TAN GO PTE. LTD.", "same"], ["Acme (S)", "ACME (S) PTE. LTD.", "same"], ["Tan’s Food", "TAN'S FOOD PTE. LTD.", "same"], ["C++", "C++ PTE. LTD.", "same"],
    ["C++", "C PTE. LTD.", "refused"], ["Tan", "TAN++ PTE. LTD.", "refused"], ["Acme+ Food", "ACME & FOOD PTE. LTD.", "near"], ["Tan & Sons", "TAN SONS PTE. LTD.", "near"], ["กา", "กี PTE. LTD.", "refused"],
    ["Mu\u0308ller", "MÜLLER PTE. LTD.", "same"], ["Müller", "MU\u0308LLER PTE. LTD.", "same"], ["Cafe\u0301", "CAFE PTE. LTD.", "refused"], ["Cafe\u0301 Acme", "CAFE ACME PTE. LTD.", "near"],
    ["Tan & Sons LLP", "TAN & SONS PTE. LTD.", "refused"], ["Tan & Sons Pte Ltd", "TAN & SONS", "refused"], ["Acme Foods Pte Ltd", "ACME FOODS HOLDINGS LTD.", "near"], ["Acme Foods Pte", "ACME FOODS HOLDINGS LTD.", "near"],
    ["Tan Holdings", "TAN LTD.", "refused"], ["Tan Group", "TAN GROUP HOLDINGS LTD.", "near"], ["Tan", "TAN & SONS PTE. LTD.", "refused"],
    ["Acme Property Pte Ltd", "ACME PROPERTY 2 PTE. LTD.", "refused"], ["Acme Property", "ACME PROPERTY 12 PTE. LTD.", "refused"], ["Acme Property", "ACME PROPERTY II PTE. LTD.", "refused"], ["Acme Property 3", "ACME PROPERTY 2 PTE. LTD.", "refused"],
    ["Acme Property 2", "ACME PROPERTY 2 PTE. LTD.", "same"], ["Acme Property 2", "ACME PROPERTY 2 HOLDINGS PTE. LTD.", "near"],
    ["Tan & Sons Pte Ltd", "K.H. TAN & SONS PTE. LTD.", "refused"], ["Tan & Sons", "K.H. TAN & SONS PTE. LTD.", "refused"], ["K.H. Tan & Sons", "K.L. TAN & SONS PTE. LTD.", "refused"], ["K.H. Tan & Sons", "K.H. TAN & SONS HOLDINGS PTE. LTD.", "near"],
    ["Acme Food", "ACME FOOD (S) PTE. LTD.", "near"], ["AT&T", "AT&T HOLDINGS PTE. LTD.", "refused"], ["Acme Food Company", "ACME FOOD PTE. LTD.", "refused"], ["Tan and Sons", "TAN & SONS PTE. LTD.", "same"],
    // The place does not make a name of one word longer.
    ["Acme (S) Pte Ltd", "ACME OFFSHORE (S) PTE LTD", "refused"], ["Acme Singapore", "ACME OFFSHORE SINGAPORE PTE. LTD.", "refused"], ["Acme Asia", "ACME TC ASIA PACIFIC PTE. LTD.", "refused"], ["Acme Asia Pacific", "ACME TC ASIA PACIFIC PTE. LTD.", "refused"],
    ["Acme Asia/Pacific", "ACME TC ASIA/PACIFIC PTE. LTD.", "refused"], ["Acme Food Asia", "ACME ASIA PTE. LTD.", "refused"], ["Acme Pacific", "ACME PACIFIC TRADING PTE. LTD.", "near"], ["Acme Food Singapore", "ACME FOOD TRADING SINGAPORE PTE. LTD.", "near"],
    ["Acme (S) Pte Ltd", "ACME (S) PTE. LTD.", "same"], ["Acme Singapore", "ACME SINGAPORE PTE. LTD.", "same"], ["Acme Asia", "ACME ASIA PTE. LTD.", "same"], ["Acme Asia Pacific", "ACME ASIA PACIFIC PTE. LTD.", "same"],
    ["Acme Danmark A/S (Singapore Branch)", "ACME DANMARK A/S (SINGAPORE BRANCH)", "same"], ["Acme Asia/Pacific", "ACME ASIA/PACIFIC PTE. LTD.", "same"], ["Acme TOK3D-1", "ACME TOK3D-1 PTE. LTD.", "same"],
    ["DBS Group", "DBS GROUP HOLDINGS LTD", "near"], ["Acme Food", "ACME FOOD TRADING PTE. LTD.", "near"], ["Acme Food", "ACME TRADING HOUSE FOOD COURT PTE. LTD.", "refused"],
  ])("a name search for %s that finds only %s: %s", async (sent, found, outcome) => {
    registerAnswers(found);
    const answer = run({ company_name: sent });
    if (outcome === "refused") {
      await expect(answer).rejects.toMatchObject({ name: "CapabilityRefusalError", details: undefined, message: `No confident Singapore registry match for "${sent.normalize("NFC")}". The search returned only other entities (such as: ${found}). Provide the UEN for an exact lookup.` });
      return;
    }
    const output = await answer;
    expect(output.entity_name).toBe(found);
    expect(output.company_name).toBe(outcome === "same" ? found : undefined);
  });

  it.each<[string, string, Array<[string, string]>, number]>([
    ["the only registered company of that name", "Acme Food", [["ACME FOOD", "Deregistered"], ["ACME FOOD PTE. LTD.", "Registered"], ["ACME FOOD LLP", "Deregistered"]], 1],
    ["the company of that name, although it is closed", "Acme Food", [["ACME FOOD HOLDINGS LTD.", "Registered"], ["ACME FOOD", "Deregistered"]], 1],
    ["the closed company that is the only one near", "Acme Food", [["ACME FOOD HOLDINGS LTD.", "Deregistered"], ["UNRELATED LTD.", "Registered"]], 0],
    ["the one with the same initials", "A.B. Acme Food", [["C.D. ACME FOOD HOLDINGS LTD.", "Registered"], ["A.B. ACME FOOD HOLDINGS LTD.", "Registered"]], 1],
  ])("a name search returns %s", async (_label, sent, found, index) => {
    registerRecords(found.map(([entity_name, status], i) => ({ entity_name, uen: `20000000${i}A`, uen_status_desc: status })));
    expect(await run({ company_name: sent })).toMatchObject({ uen: `20000000${index}A`, entity_name: found[index]![0], status: found[index]![1] });
  });

  it.each<[string, Array<[string, string]>, number[], "exact" | "close"]>([
    ["Acme Food", [["ACME FOOD LLP", "Registered"], ["ACME FOOD", "Deregistered"], ["ACME FOOD PTE. LTD.", "Registered"]], [0, 2], "exact"],
    ["Acme Food", [["ACME FOOD LLP", "Deregistered"], ["ACME FOOD TRADING LTD.", "Registered"], ["ACME FOOD", "Deregistered"]], [0, 2], "exact"],
    ["Acme Food", [["K.H. ACME FOOD PTE. LTD.", "Registered"], ["ACME FOOD COURT PTE. LTD.", "Registered"], ["SUNRISE ACME FOOD LLP", "Registered"], ["UNRELATED PTE. LTD.", "Registered"]], [1, 2], "close"],
    ["Acme Food", [["ACME FOOD HOLDINGS PTE. LTD.", "Registered"], ["ACME FOOD GROUP PTE. LTD.", "Registered"], ["ACME FOOD COURT PTE. LTD.", "Registered"]], [0, 1], "exact"],
  ])("a name search for %s that finds %j is refused, with the matching ones as candidates", async (sent, found, listed, match) => {
    registerRecords(found.map(([entity_name, status], i) => ({ entity_name, uen: `20000000${i}A`, uen_status_desc: status })));
    await expect(run({ company_name: sent })).rejects.toMatchObject({
      name: "CapabilityRefusalError", message: expect.stringContaining(`Ambiguous Singapore company name "${sent}": ${listed.length} entities are ${match} matches`),
      details: { field: "uen", candidates: listed.map((i) => ({ name: found[i]![0], id: `20000000${i}A`, id_field: "uen", match })) },
    });
  });

  it("does not let a closed company win from a registered one that comes near too", async () => {
    registerRecords([{ entity_name: "ACME FOOD HOLDINGS PTE. LTD.", uen: "200000000A", uen_status_desc: "Deregistered" }, { entity_name: "ACME FOOD SINGAPORE PTE. LTD.", uen: "200000001A", uen_status_desc: "Registered" }]);
    await expect(run({ company_name: "Acme Food" })).rejects.toMatchObject({
      message: expect.stringContaining('Ambiguous Singapore company name "Acme Food": 2 entities are close matches'),
      details: { candidates: [{ id: "200000000A", match: "exact" }, { id: "200000001A", match: "close" }] },
    });
  });

  it.each([
    ["DBS BANK LTD.", "dbs bank"], ["Acme Foods Private Limited", "acme foods"], ["Acme (Pte.) Ltd.", "acme"], ["Limited", "limited"], ["Acme-Foods", "acme foods"], ["D'Acme & Sons", "d acme sons"],
    ["J.D. Acme", "j.d. acme"], ["Café Acme", "cafe acme"], ['Acme "Foods"', "acme foods"],
    ["Acme Foods Pte.Ltd.", "acme foods"], ["Acme and Sons", "acme sons"], ["Acme Foods Company", "acme foods"], ["Acme Foods Co. Pte Ltd", "acme foods"],
    ["Sandford Coats", "sandford coats"], ["Company", "company"], ["Pte Ltd Acme Pte Ltd", "pte ltd acme"],
    // The source reads these signs as part of a word, so it does not find the word without them.
    ["Acme Danmark A/S (Singapore Branch)", "acme danmark a/s singapore branch"], ["Acme Asia/Pacific Pte Ltd", "acme asia/pacific"], ["24/7 Acme", "24/7 acme"],
    ["Acme TOK3D-1 Pte. Ltd.", "acme tok3d-1"], ["1-800-Acme", "1-800-acme"], ["Acme N+1", "acme n+1"], ["My-Acme.com", "my-acme.com"], ["Acme.sg-shop", "acme.sg-shop"],
    // Here they only separate words, as every other sign does.
    ["Acme / Foods - Drinks + More", "acme foods drinks more"], ["Acme/ Foods", "acme foods"], ["Acme+Foods", "acme foods"], ["A.B. Acme-Foods", "a.b. acme foods"],
    ["#1 Acme@Home: 5*Foods_Bar!", "1 acme home 5 foods bar"],
  ])("searches the names for all words of %s: %s", async (sent, words) => {
    const fetcher = registerAnswers(null);
    await expect(run({ company_name: sent })).rejects.toMatchObject({
      name: "CapabilityRefusalError", details: undefined,
      message: `No confident Singapore registry match for "${sent}". The search found no name in the monthly ACRA data with all of its words, which does not show that the company is not registered. Provide the UEN for an exact lookup.`,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(searched(fetcher)).toEqual({ entity_name: words });
  });

  it.each(["...", "&&"])("refuses a name without a letter or digit, without a search: %s", async (sent) => {
    const fetcher = registerAnswers(REGISTERED);
    await expect(run({ company_name: sent })).rejects.toThrow(`No confident Singapore registry match for "${sent}".`);
    expect(fetcher).not.toHaveBeenCalled();
  });

  const page: Array<[string, string]> = Array.from({ length: 500 }, (_, i) => [`SUNRISE TRADING ${i} PTE. LTD.`, "Registered"]);
  /** A register with more matches than one search returns. `all` are the records it has, `seen` those the search returns. */
  function largeRegister(all: Array<[string, string]>, seen: number[], total: number | null = 3400) {
    const records = all.map(([entity_name, uen_status_desc], i) => ({ entity_name, uen: `20000000${i}A`, uen_status_desc }));
    const others = page.map(([entity_name, uen_status_desc], i) => ({ entity_name, uen: `3${String(i).padStart(8, "0")}A`, uen_status_desc }));
    const fetcher = vi.fn(async (url: unknown) => {
      const filters = new URL(String(url)).searchParams.get("filters");
      const wanted = filters && (JSON.parse(filters) as { entity_name: string[] }).entity_name;
      const found = wanted ? records.filter((r) => wanted.includes(r.entity_name)) : [...seen.map((i) => records[i]!), ...others].slice(0, 500);
      return new Response(JSON.stringify({ success: true, result: { records: found, ...(wanted ? { total: found.length } : total !== null && { total }) } }));
    });
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  }

  it.each<[string, string, Array<[string, string]>, number[], number, string | undefined]>([
    ["the live one was not returned", "Sunrise", [["SUNRISE", "Deregistered"], ["SUNRISE PTE. LTD.", "Registered"]], [0], 1, undefined],
    ["the full name was sent, and the live one was not returned", "Sunrise Pte Ltd", [["SUNRISE PTE LTD", "Deregistered"], ["SUNRISE PTE. LTD.", "Registered"]], [0], 1, undefined],
    ["the full name was sent, and none was returned", "Sunrise Pte Ltd", [["SUNRISE PTE. LTD.", "Registered"]], [], 0, "SUNRISE PTE. LTD."],
    ["the register writes it out", "Sunrise and Sons Pte.Ltd.", [["SUNRISE & SONS (PRIVATE) LIMITED", "Registered"]], [], 0, "SUNRISE & SONS (PRIVATE) LIMITED"],
    ["the register has AND", "Sunrise & Sons", [["SUNRISE AND SONS", "Registered"]], [], 0, undefined],
    ["the register has a comma", "Sunrise Co., Ltd.", [["SUNRISE CO., LTD.", "Registered"]], [], 0, "SUNRISE CO., LTD."],
    ["the live one was returned", "Sunrise", [["SUNRISE LLP", "Registered"]], [0], 0, undefined],
  ])("looks the name itself up when the register has more matches than it returned: %s", async (_label, sent, all, seen, index, companyName) => {
    const fetcher = largeRegister(all, seen);
    const output = await run({ company_name: sent });
    expect(output).toMatchObject({ uen: `20000000${index}A`, entity_name: all[index]![0], status: "Registered", match_confidence: "exact" });
    expect(output.company_name).toBe(companyName);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each<[string, Array<[string, string]>, number[]]>([
    ["Sunrise", [["SUNRISE", "Deregistered"]], [0]],
    ["Sunrise Pte Ltd", [["SUNRISE PTE LTD", "Deregistered"]], [0]],
    ["Sunrise Pte Ltd", [["SUNRISE PTE LTD", "Deregistered"]], []],
    ["Sunrise Food", [["SUNRISE FOOD HOLDINGS LTD.", "Registered"]], [0]],
    ["Sunrise Pte Ltd", [["SUNRISE LLP", "Registered"]], [0]],
  ])("refuses %s when the register has more matches than it returned and only %j is known", async (sent, all, seen) => {
    largeRegister(all, seen);
    await expect(run({ company_name: sent })).rejects.toMatchObject({
      name: "CapabilityRefusalError", details: undefined,
      message: `No confident Singapore registry match for "${sent}". The register has more names with these words than one search returns, and no Registered company with exactly this name was found. Provide the UEN for an exact lookup.`,
    });
  });

  it("asks only for spellings of the name that was sent", async () => {
    const fetcher = largeRegister([["SUNRISE PTE. LTD.", "Registered"]], []);
    await run({ company_name: "Sunrise Pte Ltd" });
    const { entity_name } = JSON.parse(new URL(String(fetcher.mock.calls[1]![0])).searchParams.get("filters")!) as { entity_name: string[] };
    expect(entity_name).toEqual(expect.arrayContaining(["SUNRISE PTE LTD", "SUNRISE PTE. LTD.", "SUNRISE PRIVATE LIMITED"]));
    for (const other of ["SUNRISE", "SUNRISE LTD.", "SUNRISE LLP"]) expect(entity_name).not.toContain(other);
  });

  it("lists the live companies of that name, also those the search did not return", async () => {
    largeRegister([["SUNRISE LLP", "Registered"], ["SUNRISE", "Deregistered"], ["SUNRISE PTE. LTD.", "Registered"]], [0, 1]);
    await expect(run({ company_name: "Sunrise" })).rejects.toMatchObject({ details: { candidates: [{ id: "200000000A" }, { id: "200000002A" }] } });
  });

  it("looks the name itself up when a full page comes without a total", async () => {
    const fetcher = largeRegister([["SUNRISE", "Deregistered"]], [0], null);
    await expect(run({ company_name: "Sunrise" })).rejects.toThrow("No confident Singapore registry match");
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  /** As largeRegister, but like the source it answers 403 to a filter with an apostrophe. */
  function refusesApostrophes(all: Array<[string, string]>) {
    const answer = largeRegister(all, all.map((_, i) => i));
    const fetcher = vi.fn(async (url: unknown) => (/['\u2018\u2019]/.test(new URL(String(url)).searchParams.get("filters") ?? "") ? new Response("", { status: 403 }) : answer(url)));
    vi.stubGlobal("fetch", fetcher);
    return fetcher;
  }

  it.each(["Tan's Food", "Tan’s Food", "Tan‘s Food", "Tan's Food Pte Ltd"])("takes the live company of that name from the first answer when the name has an apostrophe: %s", async (sent) => {
    const fetcher = refusesApostrophes([["TAN'S FOOD", "Deregistered"], ["TAN'S FOOD PTE. LTD.", "Registered"]]);
    const output = await run({ company_name: sent });
    expect(output).toMatchObject({ uen: "200000001A", match_confidence: "exact" });
    // Others with this name can be among the records that were not returned.
    expect(output).not.toHaveProperty("company_name");
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refuses a name with an apostrophe when the first answer has no live company of that name", async () => {
    refusesApostrophes([["TAN'S FOOD", "Deregistered"], ["TAN'S FOOD HOLDINGS LTD.", "Registered"]]);
    await expect(run({ company_name: "Tan's Food" })).rejects.toMatchObject({ name: "CapabilityRefusalError", message: expect.stringContaining("no Registered company with exactly this name was found") });
  });

  it.each(["uen", "company_name", "task"])("refuses more than 300 characters in %s, without a search", async (field) => {
    const fetcher = registerAnswers(null);
    for (const value of ["a".repeat(301), `x${" pte".repeat(250_000)} z`]) {
      const error = await run({ [field]: value }).then(() => null, (e: Error) => e);
      expect(error).toMatchObject({ name: "CapabilityRefusalError", message: `'${field}' must be at most 300 characters.`, details: { field, fix: expect.stringMatching(new RegExp(`^Send '${field}' as one `)) } });
      expect(isRefusalMessage(error!.message)).toBe(true);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("searches for a name of 300 characters", async () => {
    const fetcher = registerAnswers(null);
    await expect(run({ company_name: ` ${"a".repeat(300)} ` })).rejects.toThrow("No confident Singapore registry match");
    expect(searched(fetcher)).toEqual({ entity_name: "a".repeat(300) });
  });

  it.each([500, null])("does not when every match was returned (total %s)", async (total) => {
    const records = [["SUNRISE LLP", "Registered"] as const, ...page].slice(0, total ?? 499);
    const fetcher = registerRecords(records.map(([entity_name, uen_status_desc], i) => ({ entity_name, uen: `4${String(i).padStart(8, "0")}A`, uen_status_desc })), total);
    expect(await run({ company_name: "Sunrise" })).toMatchObject({ entity_name: "SUNRISE LLP", company_name: "SUNRISE LLP" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each<[string, string, "exact" | "high"]>([
    ["DBS Bank", "DBS BANK LTD.", "exact"], ["DBS Bank Limited", "DBS BANK LTD.", "exact"], ["Procter and Gamble", "PROCTER & GAMBLE PTE. LTD.", "exact"],
    ["Procter & Gamble", "PROCTER AND GAMBLE PTE. LTD.", "exact"], ["Acme Foods Company", "ACME FOODS CO. PTE. LTD.", "exact"], ["Acme Foods Co", "ACME FOODS COMPANY", "exact"],
    ["Google Asia Pacific Pte.Ltd.", "GOOGLE ASIA PACIFIC PTE. LTD.", "exact"],
    ["DBS Group", "DBS GROUP HOLDINGS LTD", "high"], ["Acme Food", "ACME FOOD TRADING PTE. LTD.", "high"], ["Café Acme", "CAFE ACME PTE. LTD.", "high"], ["Acme Foods Ltd", "ACME FOODS PTE. LTD.", "high"],
  ])("a name search for %s that finds %s says how it matched: %s", async (sent, found, confidence) => {
    registerAnswers(found);
    expect(await run({ company_name: sent })).toMatchObject({ entity_name: found, match_confidence: confidence });
  });

  it.each([[{ uen: UEN }], [{ company_name: UEN }], [{ task: `check ${UEN} please` }]])("a UEN lookup has no match_confidence: %j", async (input) => {
    registerAnswers(REGISTERED);
    expect(await run(input)).not.toHaveProperty("match_confidence");
  });

  // Each input is tried as a name and as a UEN.
  it.each<[string, () => Response, RegExp]>([
    ["429", () => new Response("", { status: 429 }), /rate-limited/],
    ["500", () => new Response(JSON.stringify({ success: true, result: { records: [], total: 0 } }), { status: 500 }), /^data\.gov\.sg returned HTTP 500$/],
    ["409", () => new Response("{}", { status: 409 }), /^data\.gov\.sg returned HTTP 409$/],
    ["success=false", () => new Response(JSON.stringify({ success: false, result: { records: [], total: 0 } })), /success=false/],
    ["no records", () => new Response(JSON.stringify({ success: true, result: { total: 0 } })), /without a list of records/],
    ["records that are no list", () => new Response(JSON.stringify({ success: true, result: { records: {}, total: 0 } })), /without a list of records/],
    ["no result", () => new Response(JSON.stringify({ success: true })), /without a list of records/],
  ])("an answer of the source with %s is an error, not a missing company", async (_label, answer, message) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer()));
    for (const input of [{ company_name: "Acme Food" }, { uen: UEN }]) {
      const error = await run(input).then(() => null, (e: Error) => e);
      expect(error?.message).toMatch(message);
      expect(isCapabilityRefusal(error) || isRefusalMessage(error!.message)).toBe(false);
    }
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
    await expect(run({ company_name: `Acme Foods ${UEN}`, task: UEN })).rejects.toThrow("No confident Singapore registry match");
    expect(searched(fetcher)).toEqual({ entity_name: "acme foods 197200078r" });
  });

  it("treats a record with another UEN, or none, as not found", async () => {
    for (const other of ["200000001A", "", null as unknown as string]) {
      registerAnswers(REGISTERED, other);
      await expect(run({ uen: UEN })).rejects.toThrow(`No Singapore entity found for UEN ${UEN}.`);
    }
  });

  it("does not take a near match when the register has more companies than it returned", async () => {
    registerAnswers("ACME FOOD HOLDINGS LTD.", UEN, 501);
    await expect(run({ company_name: "Acme Food" })).rejects.toThrow('No confident Singapore registry match for "Acme Food"');
    registerAnswers("ACME FOOD HOLDINGS LTD.");
    expect(await run({ company_name: "Acme Food" })).toMatchObject({ entity_name: "ACME FOOD HOLDINGS LTD.", legal_name: "ACME FOOD HOLDINGS LTD." });
  });

  it("refuses when no record has a name", async () => {
    registerAnswers("");
    await expect(run({ company_name: "Acme Food" })).rejects.toThrow("The search returned only other entities. Provide the UEN");
  });

  it("is left out when the register has no name on the record", async () => {
    registerAnswers("");
    const output = await run({ uen: UEN });
    expect(output).not.toHaveProperty("company_name");
    expect(output.entity_name).toBeNull();
  });
});
