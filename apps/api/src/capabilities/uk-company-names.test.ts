/**
 * uk-company-data and uk-filing-events answer only about the company asked for.
 * No live calls: the register and the model below are made up. The register
 * answers in the shapes Companies House documents
 * (https://developer-specs.company-information.service.gov.uk/). Every company
 * and person is made up, except listed companies used as plain names.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import "./uk-company-data.js";
import "./uk-filing-events.js";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

type Item = Record<string, unknown>;

let modelSays: string | Error;
let modelCalls: number;
vi.mock("../lib/anthropic-client.js", () => ({
  createAnthropicClient: () => ({
    messages: {
      create: async () => {
        modelCalls += 1;
        if (modelSays instanceof Error) throw modelSays;
        return { content: [{ type: "text", text: modelSays }], stop_reason: "end_turn" };
      },
    },
  }),
}));

/** Company number → name. */
let register: Record<string, string>;
let profile: Item;
let officers: Item[] | null;
let resigned: number | undefined;
let filings: Item | null;
let requests: string[];
/** What a resource ("search", "equal names", "profile", "officers", "filing-history") answers instead. */
let instead: Record<string, () => Response>;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const DIRECTOR = { name: "SAMPLE, Alex", officer_role: "director", appointed_on: "2020-01-01" };
const FILING = { date: "2026-01-01", type: "AA", category: "accounts", description: "accounts-with-accounts-type-full" };

function answer(url: URL): Response {
  const [, , number, part = "profile"] = url.pathname.split("/");
  const isSearch = url.pathname === "/search/companies";
  const resource = isSearch ? (url.searchParams.has("restrictions") ? "equal names" : "search") : part;
  if (instead[resource]) return instead[resource]();
  const page = (all: Item[], extra: Item = {}) => {
    const from = Number(url.searchParams.get("start_index") ?? 0);
    // The API never returns more than 100 at once, whatever is asked.
    const size = Math.min(Number(url.searchParams.get("items_per_page") ?? 35), 100);
    return json({ items: all.slice(from, from + size), total_results: all.length, start_index: from, ...extra });
  };
  if (isSearch) {
    const bare = (name: string) => name.toUpperCase().replace(/ (LIMITED|LTD|PLC)$/, "");
    const q = bare(url.searchParams.get("q")!);
    return page(
      Object.entries(register)
        .filter(([, name]) => resource === "search" || bare(name) === q)
        .map(([company_number, title]) => ({ title, company_number, company_status: "active" })),
    );
  }
  if (!register[number]) return json({ errors: [{ error: "company-profile-not-found" }] }, 404);
  if (resource === "officers") return officers ? page(officers, resigned === undefined ? {} : { resigned_count: resigned }) : json({}, 404);
  if (resource === "filing-history") return filings ? json(filings) : json({}, 404);
  return json({ company_name: register[number], company_number: number, company_status: "active", ...profile });
}

beforeEach(() => {
  register = { "00000101": "SAMPLE TRADING LIMITED", "00000102": "OTHER EXAMPLE LIMITED" };
  profile = { type: "ltd", jurisdiction: "england-wales", date_of_creation: "2017-06-30", registered_office_address: { address_line_1: "1 Example Street", postal_code: "EX1 1EX" } };
  officers = [DIRECTOR];
  resigned = undefined;
  filings = { items: [FILING], total_count: 1 };
  instead = {};
  requests = [];
  modelSays = "NONE";
  modelCalls = 0;
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", "test-only");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    requests.push(`${url.pathname}${url.search}`);
    return answer(url);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const run = async (slug: string, input: Item) => (await getExecutor(slug)!(input)).output as Item;
const errorOf = (slug: string, input: Item) => run(slug, input).then((o) => { throw new Error(`answered: ${JSON.stringify(o)}`); }, (e: Error) => e);
async function refusal(slug: string, input: Item) {
  const err = await errorOf(slug, input);
  expect(isCapabilityRefusal(err), err.message).toBe(true);
  return { message: err.message, ...(refusalDetails(err) as { field?: string; fix?: string; candidates?: Item[] }) };
}
const readsNothing = () => expect([requests, modelCalls]).toEqual([[], 0]);

const TOOLS = ["uk-company-data", "uk-filing-events"];

describe.each(TOOLS)("%s: a company_name", (slug) => {
  it.each(["Sample Trading Limited", "sample trading ltd.", "Sample Trading", " SAMPLE  TRADING LTD "])("finds the company with that name: %j", async (company_name) => {
    expect(await run(slug, { company_name })).toMatchObject({ company_name: "SAMPLE TRADING LIMITED", company_number: "00000101" });
    expect(modelCalls).toBe(0);
  });

  it.each([
    ["Sample + Partner", "SAMPLE PARTNER LIMITED"],
    ["$ample", "AMPLE LIMITED"],
    ["Sample #1", "SAMPLE LIMITED"],
    ["Sample 2", "SAMPLE LIMITED"],
    ["Sample 2 Ltd", "SAMPLE 3 LIMITED"],
    ["Sample Holdings Ltd", "SAMPLE LIMITED"],
    ["Sample Ltd", "SAMPLE GROUP LIMITED"],
    ["Sample Trading PLC", "SAMPLE TRADING LIMITED"],
    ["Sample Trading Ltd", "SAMPLE TRADING LLP"],
    ["Sample Trading Ltd", "TRADING SAMPLE LIMITED"],
    ["Sample Trading Services Ltd", "SAMPLE TRADING LOGISTICS LIMITED"],
  ])("%j is refused when the register has %j only", async (company_name, title) => {
    register = { "00000101": title };
    const { message } = await refusal(slug, { company_name });
    expect(message).toContain(`${title} (00000101, active)`);
    expect(message).toContain("Send 'company_number'");
    expect(requests.every((r) => r.startsWith("/search/"))).toBe(true);
  });

  it("gives a close name as a candidate with its number", async () => {
    expect(await refusal(slug, { company_name: "Sample Trading PLC" })).toMatchObject({
      candidates: [{ name: "SAMPLE TRADING LIMITED", id: "00000101" }],
    });
  });

  it("reads '&', '+' between words and 'and' as the same word", async () => {
    register = { "00000101": "SAMPLE & PARTNER LIMITED" };
    for (const company_name of ["Sample and Partner", "Sample + Partner", "Sample & Partner Ltd"]) {
      expect(await run(slug, { company_name })).toMatchObject({ company_number: "00000101" });
    }
  });

  it("lets the legal form decide, and asks when there is none", async () => {
    register = { "00000101": "SAMPLE LIMITED", "00000102": "SAMPLE PLC" };
    expect(await run(slug, { company_name: "Sample PLC" })).toMatchObject({ company_number: "00000102" });
    expect((await refusal(slug, { company_name: "Sample" })).candidates).toHaveLength(2);
  });

  it("asks when a second company with the name is beyond the first page of hits", async () => {
    const others = Object.fromEntries(Array.from({ length: 100 }, (_, i) => [String(1000 + i).padStart(8, "0"), `SAMPLE TRADING ${i} LIMITED`]));
    register = { "00000101": "SAMPLE TRADING LIMITED", ...others, SC000102: "SAMPLE TRADING LTD" };
    expect((await refusal(slug, { company_name: "Sample Trading" })).message).toMatch(/^Ambiguous UK company name .+: 2 companies/);
    delete register.SC000102;
    expect(await run(slug, { company_name: "Sample Trading" })).toMatchObject({ company_number: "00000101" });
  });

  it("does not take digits in the name for a company number", async () => {
    register["02010123"] = "UNRELATED LIMITED";
    await refusal(slug, { company_name: "Sample 2010123 Limited" });
    register["00000103"] = "SAMPLE 2010123 LIMITED";
    expect(await run(slug, { company_name: "Sample 2010123 Limited" })).toMatchObject({ company_number: "00000103" });
  });

  it("is used when company_number is empty or null", async () => {
    for (const company_number of ["", "  ", null]) {
      expect(await run(slug, { company_number, company_name: "Sample Trading" })).toMatchObject({ company_number: "00000101" });
    }
  });
});

describe.each(TOOLS)("%s: a company_number", (slug) => {
  it.each(["00000101", "SC000101", "101000", 1010000])("is looked up without a search: %j", async (company_number) => {
    const number = typeof company_number === "number" || /^\d+$/.test(company_number) ? String(company_number).padStart(8, "0") : company_number;
    register = { [number]: "SAMPLE TRADING LIMITED" };
    const output = await run(slug, { company_number });
    expect(output.company_number).toBe(number);
    expect(output).not.toHaveProperty("match_confidence");
    expect(requests.some((r) => r.startsWith("/search/"))).toBe(false);
  });

  it.each(["unknown", "N/A", "n.a.", "none", "null", "TBC", "not provided", "<null>", "-", "test", "2065", "SC1234", 2065, "#", "Tesco", true, ["00000101"]])(
    "without a number in it is refused before any read when a name is sent too: %j",
    async (company_number) => {
      register = { "00000103": "NULL LIMITED", "00000104": "TBC LIMITED", "00000105": "UNKNOWN LIMITED", ...register };
      expect((await refusal(slug, { company_number, company_name: "Sample Trading" })).field).toBe("company_number");
      readsNothing();
    },
  );

  it.each([
    "unknown", "N/A", "na", "none", "null", "nil", "undefined", "TBC", "tbd", "not available", "Not Applicable", "not provided", "test", "-",
    "2065", "SC1234", 2065, "#", "A 12 34",
  ])("that is a placeholder or a short number is refused when sent alone: %j", async (company_number) => {
    const { field, message } = await refusal(slug, { company_number });
    expect(field).toBe("company_number");
    expect(message).toContain("'company_name'");
    readsNothing();
  });

  it("that is not on the register is refused as the caller's input", async () => {
    expect((await refusal(slug, { company_number: "09999999" })).message).toMatch(/^'company_number' must be a company on the UK register, .+ 09999999\.$/);
  });
});

describe.each(TOOLS)("%s: an answer that is not one", (slug) => {
  it.each(["search", "profile"])("is the register's failure: %s", async (resource) => {
    for (const respond of [() => json({}, 503), () => json({}), () => json([]), () => new Response("<html>")]) {
      instead = { [resource]: respond };
      const err = await errorOf(slug, { company_name: "Sample Trading" });
      expect(err, err.message).toBeInstanceOf(UpstreamUnavailableError);
    }
  });

  it("includes the record of another company", async () => {
    instead.profile = () => json({ company_name: "OTHER EXAMPLE LIMITED", company_number: "00000102" });
    expect(await errorOf(slug, { company_number: "00000101" })).toBeInstanceOf(UpstreamUnavailableError);
  });
});

describe("uk-company-data: a name in company_number", () => {
  const slug = "uk-company-data";

  it.each(["Sample Trading Ltd", "Sample Trading"])("is looked up by the same rule when it is sent alone: %j", async (company_number) => {
    expect(await run(slug, { company_number })).toMatchObject({
      company_number: "00000101", company_name: "SAMPLE TRADING LIMITED", match_confidence: "exact", matched_registry_name: "SAMPLE TRADING LIMITED",
    });
    expect(modelCalls).toBe(0);
  });

  it("can hold digits", async () => {
    register = { "00000103": "SAMPLE 2010123 LIMITED", "00000104": "3I EXAMPLE PLC", "00000105": "1066 LIMITED", "02010123": "UNRELATED LIMITED" };
    expect(await run(slug, { company_number: "Sample 2010123 Limited" })).toMatchObject({ company_number: "00000103" });
    expect(await run(slug, { company_number: "3i Example" })).toMatchObject({ company_number: "00000104" });
    expect(await run(slug, { company_number: "1066 Ltd" })).toMatchObject({ company_number: "00000105" });
  });

  it("is refused with candidates when no company has it", async () => {
    expect((await refusal(slug, { company_number: "Sample Trading PLC" })).candidates).toEqual([expect.objectContaining({ id: "00000101" })]);
  });

  it("is not read in uk-filing-events, which takes numbers only there", async () => {
    expect((await refusal("uk-filing-events", { company_number: "Sample Trading Ltd" })).field).toBe("company_number");
    readsNothing();
  });

  it("does not stand in the way of a company called like a placeholder", async () => {
    register = { "00000103": "TBC LIMITED" };
    expect(await run(slug, { company_name: "TBC Limited" })).toMatchObject({ company_number: "00000103" });
    const { field, message } = await refusal(slug, { company_name: "TBC" });
    expect(field).toBe("company_name");
    expect(message).toContain("full registered name");
  });
});

describe("uk-company-data: free text", () => {
  const slug = "uk-company-data";
  const ask = (task: unknown, name: string | Error = "NONE") => { modelSays = name; return { task }; };

  it("is read for a number first, without the model", async () => {
    expect(await run(slug, ask("please check company number 00000101"))).toMatchObject({ company_number: "00000101" });
    expect(modelCalls).toBe(0);
  });

  it.each([
    ["please check Sample Trading", "Sample Trading"],
    ["what are Sample Trading's details?", "Sample Trading"],
    ["please check Sample Trading Ltd for me", "Sample Trading"],
    ["please check Sample Trading for me", "Sample Trading Limited"],
  ])("%j is answered under the exact rule", async (task, name) => {
    expect(await run(slug, ask(task, name))).toMatchObject({ company_number: "00000101", match_confidence: "exact" });
  });

  it("keeps the legal form of the text", async () => {
    await refusal(slug, ask("please check Sample Trading PLC for me", "Sample Trading"));
    await refusal(slug, ask("please check Sample Trading PLC for me", "Sample Trading Ltd"));
  });

  it("asks when the text gives no legal form and two companies have the name", async () => {
    register = { "00000101": "SAMPLE TRADING LIMITED", "00000102": "SAMPLE TRADING PLC" };
    expect((await refusal(slug, ask("please check Sample Trading for me", "Sample Trading PLC"))).candidates).toHaveLength(2);
  });

  it("does not take digits before a legal form for a company number", async () => {
    register["02010123"] = "UNRELATED LIMITED";
    await refusal(slug, ask("please check Sample 2010123 Limited", "Sample 2010123 Limited"));
  });

  it.each([
    ["the company behind the big yellow signs", "Other Example Limited"],
    ["look up some company", "NONE"],
    ["look up some company", ""],
    ["look up some company", "unknown"],
    ["look up some company", "TBC"],
    ["look up some company", "I cannot extract a UK company name from this request."],
    ["look up some company", new Error("model down")],
  ])("does not search when the text holds no name the model gave: %j, %j", async (task, name) => {
    const err = await errorOf(slug, ask(task, name));
    if (!(name instanceof Error)) expect(isCapabilityRefusal(err), err.message).toBe(true);
    expect(requests).toEqual([]);
  });

  it.each(["TBC", "n/a", "2065", "-"])("asks the model nothing about %j", async (task) => {
    expect((await refusal(slug, ask(task, "Sample Trading"))).field).toBe("company_name");
    readsNothing();
  });
});

it.each(["company_number", "task"])("uk-company-data refuses a very long text with digits in %s at once", async (field) => {
  const start = performance.now();
  await refusal("uk-company-data", { [field]: `Sample 2010123 ${"a ".repeat(50_000)}` });
  expect(performance.now() - start).toBeLessThan(500);
  readsNothing();
});

describe("uk-company-data: officers", () => {
  const slug = "uk-company-data";
  const times = (n: number, item: Item) => Array.from({ length: n }, () => item);
  const byNumber = { company_number: "00000101" };

  it("lists the current ones, also beyond the first hundred entries", async () => {
    officers = [...times(100, { ...DIRECTOR, resigned_on: "2021-01-01" }), DIRECTOR, { name: "EXAMPLE SECRETARIES LIMITED", officer_role: "corporate-secretary" }];
    const output = await run(slug, byNumber);
    expect(output).toMatchObject({ total_legal_representatives: 2, legal_representatives_complete: true, tier_2_available: true });
    expect((output.legal_representatives as Item[]).map((o) => o.type)).toEqual(["person", "organisation"]);
    expect(output.tier_2_available_reason).not.toContain("not complete");
  });

  it("says so when a very long list was cut, and counts by the register", async () => {
    officers = times(700, DIRECTOR);
    resigned = 0;
    const output = await run(slug, byNumber);
    expect(output.legal_representatives).toHaveLength(500);
    expect(output).toMatchObject({ total_legal_representatives: 700, legal_representatives_complete: false });
    expect(output.tier_2_available_reason).toContain("500 of the register's 700 officer entries");
    resigned = undefined;
    expect(await run(slug, byNumber)).toMatchObject({ total_legal_representatives: null, legal_representatives_complete: false });
  });

  it("says that there are none only when the register says so", async () => {
    for (const none of [null, []]) {
      officers = none;
      expect(await run(slug, byNumber)).toMatchObject({ legal_representatives: [], total_legal_representatives: 0, legal_representatives_complete: true, tier_2_available: false });
    }
    for (const body of [{}, { items: null }, { items: [], total_results: null }, { items: [], total_results: 4 }, { items: [{ officer_role: "director" }], total_results: 1 }]) {
      instead.officers = () => json(body);
      expect(await errorOf(slug, byNumber), JSON.stringify(body)).toBeInstanceOf(UpstreamUnavailableError);
    }
  });
});

describe("uk-filing-events: filings", () => {
  const slug = "uk-filing-events";
  const byNumber = { company_number: "00000101" };

  it("says that there are none only when the register says so", async () => {
    filings = { items: [], total_count: 0 };
    expect(await run(slug, byNumber)).toMatchObject({ filings: [], total_filings: 0, events_returned: 0 });
    for (const body of [{}, { items: null }, { items: [null] }, []]) {
      instead["filing-history"] = () => json(body);
      expect(await errorOf(slug, byNumber), JSON.stringify(body)).toBeInstanceOf(UpstreamUnavailableError);
    }
  });

  it("is refused when the register has no filing history for the company", async () => {
    filings = null;
    expect((await refusal(slug, byNumber)).message).toContain("SAMPLE TRADING LIMITED (00000101)");
  });
});

it.each(TOOLS)("%s: every field of an answer by name that is new here is declared, with a reliability level", async (slug) => {
  const manifest = yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as {
    output_schema: { properties: Item }; output_field_reliability: Item;
  };
  const output = await run(slug, { company_name: "Sample Trading" });
  for (const field of ["match_confidence", "matched_registry_name", "legal_representatives_complete"].filter((f) => f in output)) {
    expect(manifest.output_schema.properties, field).toHaveProperty(field);
    expect(manifest.output_field_reliability, field).toHaveProperty(field);
  }
  expect("match_confidence" in output).toBe(slug === "uk-company-data");
});
