/**
 * uk-company-data and uk-filing-events answer only about the company asked for.
 * No live calls: the register below is made up. It
 * answers in the shapes Companies House documents
 * (https://developer-specs.company-information.service.gov.uk/). Every company
 * and person is made up, except listed companies used as plain names. No model
 * is involved: a request to one would show up in `requests`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import "./beneficial-ownership-lookup.js";
import "./uk-companies-house-officers.js";
import "./uk-company-data.js";
import "./uk-filing-events.js";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

type Item = Record<string, unknown>;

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
  if (resource === "persons-with-significant-control") return page([{ name: "SAMPLE, Alex", kind: "individual-person-with-significant-control", natures_of_control: [] }]);
  if (resource === "persons-with-significant-control-statements") return page([]);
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
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", "test-only");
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
const readsNothing = () => expect(requests).toEqual([]);

const TOOLS = ["uk-company-data", "uk-filing-events"];

describe.each(TOOLS)("%s: a company_name", (slug) => {
  it.each(["Sample Trading Limited", "sample trading ltd.", "Sample Trading", " SAMPLE  TRADING LTD "])("finds the company with that name: %j", async (company_name) => {
    expect(await run(slug, { company_name })).toMatchObject({ company_name: "SAMPLE TRADING LIMITED", company_number: "00000101" });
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
    // These would be a number in company_number.
    for (const company_name of ["Sample Ltd 02010123", "Sample Trading (company number 02010123)", "Sample SC201012"]) {
      requests = [];
      await refusal(slug, { company_name });
      expect(requests.every((r) => r.startsWith("/search/")), company_name).toBe(true);
    }
  });

  it("reads the short Welsh forms as legal forms and as words", async () => {
    for (const [company_name, title] of [["Sample PAC", "SAMPLE LLP"], ["Sample CBC", "SAMPLE CIC"], ["Sample CCC", "SAMPLE PLC"]]) {
      register = { "00000101": title };
      expect(await run(slug, { company_name }), company_name).toMatchObject({ company_number: "00000101" });
      register = { "00000102": `${company_name.toUpperCase()} LIMITED` };
      expect(await run(slug, { company_name }), company_name).toMatchObject({ company_number: "00000102" });
      register["00000101"] = title;
      expect((await refusal(slug, { company_name })).candidates, company_name).toHaveLength(2);
    }
  });

  it("is used when company_number is empty or null", async () => {
    for (const company_number of ["", "  ", null]) {
      expect(await run(slug, { company_number, company_name: "Sample Trading" })).toMatchObject({ company_number: "00000101" });
    }
  });
});

describe.each([...TOOLS, "uk-companies-house-officers", "beneficial-ownership-lookup"])("%s: the country sent with a name", (slug) => {
  const NAME = "Sample Trading Limited";

  it.each([["country_code", "IE"], ["country_code", "ie"], ["country", "Ireland"], ["country", "SE"], ["jurisdiction", "US-DE"]])(
    "is refused before any read when it is another one: %s %s",
    async (field, country) => {
      // The owners tool answers a jurisdiction it does not cover with "not supported".
      if (slug === "beneficial-ownership-lookup" && field === "jurisdiction") {
        expect(await run(slug, { company_name: NAME, jurisdiction: country })).toMatchObject({ supported_jurisdiction: false });
        return readsNothing();
      }
      const inputs: Item[] = [{ company_name: NAME }];
      if (slug === "uk-company-data") inputs.push({ company_number: NAME });
      if (slug === "uk-companies-house-officers") inputs.push({ task: NAME });
      for (const input of inputs) expect((await refusal(slug, { ...input, [field]: country })).message).toContain(`with the country "${country}"`);
      readsNothing();
    },
  );

  it.each(["GB", "gb", "UK", "GBR", "United Kingdom", "England", "Scotland", "england-wales", "GB-SCT", "", "  ", null, undefined])("is accepted when it is the UK or empty: %j", async (country) => {
    for (const field of ["country_code", "country", "jurisdiction"]) {
      expect(await run(slug, { company_name: NAME, [field]: country }), field).toMatchObject({ company_number: "00000101" });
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
    "pending", "Not known", "xxx", "2065", "SC1234", 2065, "#", "A 12 34",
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

/** Texts whose digits are part of a name, and the company whose number the digits are. */
const NAMES_WITH_DIGITS: Array<[string, string]> = [
  ["Sample 2010123 Holdings Limited", "02010123"], ["Sample (2010123) Limited", "02010123"], ["Sample 2010123 (UK) Ltd", "02010123"],
  ["Sample 201012 Trading Ltd", "00201012"], ["Sample 20101234 Limited", "20101234"], ["Sample 2010123", "02010123"], ["Sample 2010123 Holdings", "02010123"],
  ["2010123 Holdings Ltd", "02010123"], ["2010123 Sample", "02010123"], ["Sample No. 2010123 Limited", "02010123"], ["Sample UK 2010123", "02010123"], ["Sample 2010123 Cyf", "02010123"],
  ["Sample 2010123 Community Interest Company", "02010123"], ["Sample 2010123 Public Limited Company", "02010123"], ["Sample 2010123 Limited Liability Partnership", "02010123"],
  ["Sample 05112024 Events", "05112024"], ["Sample 08001234 Taxis", "08001234"], ["Sample SC201012 Parts", "SC201012"], ["Sample 05112024", "05112024"],
  ["02010123 Sample Ltd", "02010123"], ["2010123 - Sample Ltd", "02010123"], ["05112024 - Sample Ltd", "05112024"], ["02010123 - Sample Ltd, London", "02010123"],
  ["02010123 - Sample Ltd and Other Ltd", "02010123"], ["02010123 Community Interest Company", "02010123"], ["02010123 Cwmni Cyfyngedig Cyhoeddus", "02010123"],
  ["Sample Ltd 12 Other 2010123", "02010123"], ["Sample 201012 Example Ltd 201012345", "00201012"],
  ["Limited 2010123", "02010123"], ["Limited Edition 2010123", "02010123"], ["Sample 02010123 Limited", "02010123"], ["Sample SC201012 Limited", "SC201012"],
];

describe.each(TOOLS)("%s: digits in company_number", (slug) => {
  it.each(NAMES_WITH_DIGITS)("are not the number when they belong to a name: %j", async (company_number, number) => {
    register = { [number]: "UNRELATED LIMITED" };
    await refusal(slug, { company_number });
    expect(requests.filter((r) => !r.startsWith("/search/"))).toEqual([]);
    register["00000103"] = company_number.toUpperCase();
    if (slug === "uk-company-data") expect(await run(slug, { company_number })).toMatchObject({ company_number: "00000103", match_confidence: "exact" });
    // This tool takes numbers only here.
    else expect((await refusal(slug, { company_number })).field).toBe("company_number");
  });

  it.each([
    ["company no. 2010123", "02010123"], ["Company Number: 2010123", "02010123"], ["CRN 2010123", "02010123"], ["Reg. No. 201012", "00201012"], ["UK 2010123", "02010123"],
    ["GB2010123", "02010123"], ["(2010123)", "02010123"], ["no 20101234", "20101234"], ["S.C. 201012", "SC201012"], ["IP20101R", "IP20101R"],
    ["Sample Ltd 2010123", "02010123"], ["Sample Ltd (company 2010123), London", "02010123"], ["Sample 2010123 Ltd, company number 3010123", "03010123"],
    ["Sample Ltd, UK 02010123", "02010123"], ["Sample Society IP-20101R", "IP20101R"], ["Sample Ltd (SC201012), Glasgow", "SC201012"], ["CRN 02010123 10115 Berlin", "02010123"], ["Sample Society 02010123", "02010123"],
    ["02010123 - Sample Ltd", "02010123"], ["02010123, Sample Holdings Limited", "02010123"], ["02010123: Sample & Partner LLP", "02010123"], ["(02010123) Sample Ltd", "02010123"], ["SC201012 - Sample Ltd", "SC201012"],
    ["02010123\nSample Ltd", "02010123"], ["０２０１０１２３", "02010123"], ["０２０１０１２３ - Sample Ltd", "02010123"], ["Sample Ltd ２０１０１２３", "02010123"],
    ["Sample Ltd, company number 05112024", "05112024"], ["05112024", "05112024"], ["Sample Ltd 31022024", "31022024"], ["Sample 02010123, London", "02010123"], ["Sample no. 02010123 London", "02010123"],
    ["Sample Tax Ltd 02010123", "02010123"], ["Sample Ltd 02010123, account 12345678", "02010123"],
  ])("are the number in %j", async (company_number, number) => {
    register = { [number]: "SAMPLE TRADING LIMITED" };
    expect(await run(slug, { company_number })).toMatchObject({ company_number: number });
    expect(requests.some((r) => r.startsWith("/search/"))).toBe(false);
  });
});

describe.each(TOOLS)("%s: digits that are another number", (slug) => {
  it.each([
    "Sample Ltd acc no 02010123", "Sample Ltd a/c 02010123", "Sample Ltd UTR 02010123", "Sample Ltd VAT 02010123", "Sample Ltd account 02010123", "Sample Ltd tax ref. 02010123", "Sample Ltd customer no. 02010123",
    "Sample Ltd customer ID: 02010123", "Sample Ltd order 02010123", "Sample Ltd invoice 02010123", "Sample Ltd ref 02010123", "Sample Ltd job 02010123", "Sample Ltd policy number 02010123", "Sample Ltd sort code 02010123",
    "Sample Ltd phone 02010123", "Sample Ltd tel 02010123", "Sample Ltd job SC201012", "Sample Ltd sort code 201012 account 02010123", "Sample Ltd sort code 201012", "Sample Ltd 05112024", "Sample Ltd 20051124",
    "Sample 201012 account 02010123",
  ])("are not the company number: %j", async (company_number) => {
    register = Object.fromEntries(["02010123", "00201012", "SC201012", "05112024", "20051124"].map((number) => [number, "UNRELATED LIMITED"]));
    await refusal(slug, { company_number });
    expect(requests.filter((r) => !r.startsWith("/search/"))).toEqual([]);
  });
});

it.each(TOOLS)("%s takes no number from a few letters with digits", async (slug) => {
  await refusal(slug, { company_number: "A B C 2010123" });
  readsNothing();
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
  });

  it.each(["name", "company"])("is refused when another name stands in %s", async (field) => {
    expect((await refusal(slug, { company_number: "Sample Trading Ltd", [field]: "Other Example Ltd" })).field).toBe("company_number");
    readsNothing();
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
    expect(message).toContain("'company_number'");
  });
});

it("uk-company-data reads no free text: a field it does not name is not looked at", async () => {
  register["02010123"] = "UNRELATED LIMITED";
  for (const task of ["please check Sample Trading Ltd", "company number 00000101", "Sample 2010123 Limited"]) {
    expect((await refusal("uk-company-data", { task })).message).toMatch(/^'company_number' or 'company_name' is required/);
    expect((await refusal("uk-company-data", { task, company_number: "  " })).message).toMatch(/is required/);
  }
  readsNothing();
});

it("uk-company-data refuses a very long text with digits in company_number at once", async () => {
  const start = performance.now();
  await refusal("uk-company-data", { company_number: `Sample 2010123 ${"a ".repeat(50_000)}` });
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

  it("has its own words for a cut list without a current officer", async () => {
    officers = times(600, { ...DIRECTOR, resigned_on: "2021-01-01" });
    resigned = 550;
    const output = await run(slug, byNumber);
    expect(output).toMatchObject({ legal_representatives: [], total_legal_representatives: 50, legal_representatives_complete: false, tier_2_available: false });
    expect(output.tier_2_available_reason).toBe(
      "None of the officer entries that were read is an active officer. The list is not complete: 500 of the register's 600 officer entries were read.",
    );
    // More have left than the list has: no count of who is there follows from that.
    for (resigned of [601, 700]) expect(await run(slug, byNumber)).toMatchObject({ total_legal_representatives: null });
  });

  it("does not call the list complete when its entries and the register's counts differ", async () => {
    // Somebody left between two pages.
    officers = [...times(100, DIRECTOR), DIRECTOR];
    resigned = 1;
    const output = await run(slug, byNumber);
    expect(output).toMatchObject({ total_legal_representatives: null, legal_representatives_complete: false, tier_2_available: true });
    expect(output.tier_2_available_reason).toContain("The list may not be complete: the register counts 100 officers who have not resigned, and its entries show 101.");
    officers = [{ ...DIRECTOR, resigned_on: "2021-01-01" }, DIRECTOR];
    resigned = 0;
    expect(await run(slug, byNumber)).toMatchObject({ total_legal_representatives: 2, legal_representatives_complete: false });
    resigned = 1;
    expect(await run(slug, byNumber)).toMatchObject({ total_legal_representatives: 1, legal_representatives_complete: true });
    officers = [DIRECTOR, DIRECTOR];
    expect(await run("uk-companies-house-officers", byNumber)).toMatchObject({ active_count: 1, resigned_count: 1, active_list_complete: false, resigned_list_complete: false });
  });

  it("takes only a number for the register's count of those who left", async () => {
    officers = times(600, DIRECTOR);
    for (const resigned_count of ["0", null, {}, true]) {
      instead.officers = () => json({ items: times(100, DIRECTOR), total_results: 600, resigned_count });
      expect(await run(slug, byNumber), JSON.stringify(resigned_count)).toMatchObject({ total_legal_representatives: null, legal_representatives_complete: false });
    }
  });

  it("does not count a page twice", async () => {
    const items = times(100, DIRECTOR);
    instead.officers = () => json({ items, total_results: 700, start_index: 0 });
    expect(await errorOf(slug, byNumber)).toBeInstanceOf(UpstreamUnavailableError);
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
    const without = (field: string) => ({ items: [{ ...FILING, [field]: undefined }], total_count: 1 });
    for (const body of [
      {}, { items: null }, { items: [null], total_count: 1 }, [], { items: [] }, { items: [FILING] }, { items: [FILING], total_count: "1" }, { items: [], total_count: 40 },
      { items: [FILING, FILING], total_count: 40 }, { items: [{}], total_count: 1 }, without("date"), without("type"), without("description"),
    ]) {
      instead["filing-history"] = () => json(body);
      expect(await errorOf(slug, byNumber), JSON.stringify(body)).toBeInstanceOf(UpstreamUnavailableError);
    }
  });

  it("gives as many as were asked for, when the register has them", async () => {
    const many = (n: number) => Array.from({ length: n }, () => FILING);
    for (const [max_events, asked] of [[undefined, 15], [3, 3], [2.9, 2], [99, 30], [0, 15], [-5, 15], ["x", 15]] as const) {
      requests = [];
      filings = { items: many(asked), total_count: 40 };
      expect(await run(slug, { ...byNumber, max_events })).toMatchObject({ events_returned: asked, total_filings: 40 });
      expect(requests).toContain(`/company/00000101/filing-history?items_per_page=${asked}`);
      filings = { items: many(asked - 1), total_count: asked - 1 };
      expect(await run(slug, { ...byNumber, max_events })).toMatchObject({ events_returned: asked - 1 });
      filings = { items: many(asked - 1), total_count: 40 };
      expect(await errorOf(slug, { ...byNumber, max_events })).toBeInstanceOf(UpstreamUnavailableError);
    }
  });

  it("gives no address for a filing that opens only with an API key", async () => {
    const document_metadata = "https://document-api.company-information.service.gov.uk/document/example";
    filings = { items: [{ ...FILING, transaction_id: "EXAMPLE1", links: { self: "/company/00000101/filing-history/EXAMPLE1", document_metadata } }], total_count: 1 };
    expect((await run(slug, byNumber)).filings).toEqual([expect.objectContaining({ filing_url: null })]);
  });

  it("gives the type of the company, and what the register says with a description", async () => {
    filings = { items: [{ ...FILING, description_values: { made_up_date: "2025-12-31" } }], total_count: 1 };
    expect(await run(slug, byNumber)).toMatchObject({ company_type: "ltd", filings: [{ description_values: { made_up_date: "2025-12-31" } }] });
  });

  it("counts none only when the register has a history for the company", async () => {
    for (const filing_history_status of [undefined, null, "filing-history-available", "filing-history-available-limited-partnership-from-2014"]) {
      filings = { items: [], total_count: 0, filing_history_status };
      expect(await run(slug, byNumber), String(filing_history_status)).toMatchObject({ total_filings: 0 });
    }
    for (const filing_history_status of ["filing-history-not-available-royal-charter", "filing-history-not-available-industrial-and-provident-society", "something-new"]) {
      filings = { items: [], total_count: 0, filing_history_status };
      expect((await refusal(slug, byNumber)).message).toContain(`"${filing_history_status}"`);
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
