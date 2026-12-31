/**
 * hong-kong-company-data against a stand-in for the register that behaves as the
 * real one did on 2026-12-24. __fixtures__/hong-kong-company-data holds what it
 * answered then: records of five large companies, and the one page it gives for
 * every request it cannot answer. Companies named "Example" are invented.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withCallCost, setCostDeadline } from "../lib/call-cost.js";
import { isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { finalAdvice } from "../lib/failure-advice.js";
import { executeWithTransientRetry } from "../lib/retry.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { metadataFromManifest, publishedInputExample } from "../lib/x402-discovery-metadata.js";
import yaml from "js-yaml";
import { getDirectExecutor } from "./index.js";
import "./hong-kong-company-data.js";

const fixture = (name: string) => readFileSync(new URL(`./__fixtures__/hong-kong-company-data/${name}`, import.meta.url), "utf8");
type Row = Record<string, string | null>;
const RECORDED = JSON.parse(fixture("local.json")) as Row[];
const PAGE_400 = fixture("http-400.html");

const local = (Brn: string, english: string, chinese = "NULL"): Row => ({
  Brn, Chinese_Company_Name: chinese, English_Company_Name: english, Address_of_Registered_Office: "1 EXAMPLE ROAD, HONG KONG",
  Company_Type: "Private company limited by shares", Date_of_Incorporation: "02-01-2020", "Re-domiciliation_Date": null,
});
/** The keys are the register's own, from the example in its documentation. */
const foreign = (Brn: string, more: Row = {}): Row => ({
  Brn, Corporate_Name: "範例有限公司", "Approved_name_for_carrying_on_business_in_H.K._Corporate": null,
  Other_Corporate_Name_s: "Example Bridge Co., Ltd.", "Approved_name_for_carrying_on_business_in_H.K._Other_Corporate": null,
  "Principal_Place_of_Business_in_H.K.": "2 EXAMPLE ROAD, HONG KONG", Place_of_Incorporation: "CHINA",
  Company_Type: "Registered non-Hong Kong company", Date_of_Registration: "12-09-2023", ...more,
});

let companies: Row[];
let foreigners: Row[];
let asked: string[];

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const page = (status = 400, body = PAGE_400) => new Response(body, { status, headers: { "content-type": "text/html" } });

/** Capitals do not matter, a leading "the" is dropped, 100 records at most, names on the local list only. */
function register(url: URL): Response {
  const list = url.pathname.split("/").at(-2);
  const [key, operator, value] = ["key1", "key2", "key3"].map((k) => url.searchParams.get(`query[0][${k}]`)!);
  asked.push(`${list} ${key} ${operator} ${value}`);
  const rows = list === "local" ? companies : foreigners;
  let found: Row[] = [];
  if (key === "Brn" && operator === "equal") found = rows.filter((r) => r.Brn === value);
  if (key === "Comp_name" && operator === "begins_with" && list === "local") {
    const start = value.toUpperCase().replace(/^THE /, "");
    found = rows.filter((r) => [r.English_Company_Name, r.Chinese_Company_Name].some((n) => n!.toUpperCase().startsWith(start)));
  }
  return found.length === 0 ? page() : json(found.slice(0, 100));
}

const run = async (input: Record<string, unknown>) => (await getDirectExecutor("hong-kong-company-data")!(input));
const output = async (input: Record<string, unknown>) => (await run(input)).output as Record<string, any>;
const failure = (input: Record<string, unknown>) => run(input).then(() => { throw new Error("answered"); }, (err: Error) => err);
const candidates = (err: Error) => (refusalDetails(err)?.candidates ?? []) as { name: string; id: string; match: string }[];

beforeEach(() => {
  companies = [...RECORDED];
  foreigners = [foreign("75698252")];
  asked = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string) => register(new URL(url))));
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe("hong-kong-company-data by number", () => {
  it("[success] gives the record of a local company, unchanged, with source and date", async () => {
    const result = await run({ business_registration_number: "21318567" });
    expect(result.output).toEqual({
      business_registration_number: "21318567", company_name: "CLP HOLDINGS LIMITED", english_name: "CLP HOLDINGS LIMITED", chinese_name: "中電控股有限公司",
      other_corporate_name: null, approved_name_in_hong_kong: null, approved_other_name_in_hong_kong: null,
      register_list: "live local companies", company_type: "Public company limited by shares",
      registered_office_address: "CLP HEADQUARTERS, 43 SHING KAI ROAD, KAI TAK, KOWLOON, HONG KONG", principal_place_of_business: null, place_of_incorporation: null,
      date_of_incorporation: "1997-10-24", re_domiciliation_date: null, date_of_registration: null, jurisdiction: "HK", matched_by: "business_registration_number",
      retrieved_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT/), attribution: expect.stringMatching(/Companies Registry.*Government.*DATA\.GOV\.HK/),
    });
    expect(result.provenance).toMatchObject({ license_url: "https://data.gov.hk/en/terms-and-conditions", attribution: (result.output as Row).attribution });
    expect(asked).toEqual(["local Brn equal 21318567"]);
  });

  it.each([
    ["21318567", 21318567], ["21318567", " 2131 8567 "], ["21318567", "２１３１８５６７"], ["00173611", "00173611"], ["C1234567", "c1234567"],
  ])("finds %s when sent as %j", async (number, sent) => {
    companies.push(local("C1234567", "EXAMPLE FOUNDATION LIMITED"));
    expect((await output({ business_registration_number: sent })).business_registration_number).toBe(number);
  });

  it("gives null where the register writes NULL, and keeps its way to write a name", async () => {
    expect(await output({ business_registration_number: "00173611" })).toMatchObject({
      company_name: "HONGKONG AND SHANGHAI BANKING CORPORATION LIMITED -THE-", chinese_name: null,
    });
    companies.push(local("70000001", "NULL", "範例有限公司"));
    expect(await output({ business_registration_number: "70000001" })).toMatchObject({ company_name: "範例有限公司", english_name: null });
  });

  it("gives a company registered abroad from the second list, with its own fields", async () => {
    foreigners.push(foreign("70000002", { "Approved_name_for_carrying_on_business_in_H.K._Corporate": "範例（香港）" }));
    expect(await output({ business_registration_number: "70000002" })).toMatchObject({
      register_list: "registered non-Hong Kong companies", company_name: "範例有限公司", other_corporate_name: "Example Bridge Co., Ltd.",
      approved_name_in_hong_kong: "範例（香港）", principal_place_of_business: "2 EXAMPLE ROAD, HONG KONG", place_of_incorporation: "CHINA",
      date_of_registration: "2023-09-12", registered_office_address: null, date_of_incorporation: null, english_name: null, chinese_name: null,
    });
    expect(asked).toEqual(["local Brn equal 70000002", "foreign Brn equal 70000002"]);
  });

  it("gives a re-domiciliation date when the register has one", async () => {
    companies.push({ ...local("70000003", "EXAMPLE LIMITED"), "Re-domiciliation_Date": "01-08-2025" });
    expect((await output({ business_registration_number: "70000003" })).re_domiciliation_date).toBe("2025-08-01");
  });

  it("[not-found] refuses a number on neither list, free of charge, and says what that does not show", async () => {
    const err = await failure({ business_registration_number: "99999998" });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(isCapabilityRefusal(err.message)).toBe(true);
    expect(err.message).toMatch(/neither list.*does not show that the company never existed/);
    // The same page would come from a service that is out of order, so both lists were tried with a known number.
    expect(asked.slice(2, 4).sort()).toEqual(["foreign Brn equal 75698252", "local Brn equal 21318567"]);
    // And then the question itself once more.
    expect(asked.slice(4).sort()).toEqual(["foreign Brn equal 99999998", "local Brn equal 99999998"]);
  });

  it.each([
    ["12345678-000-12-24-A", /certificate/], ["2131856700012247", /certificate/], ["213185670", /certificate/], ["0622909", /CR number.*leading zeros/], [173611, /CR number.*leading zeros/],
    ["F0001234", /eight digits/], ["CLP Holdings Limited", /eight digits/], ["N/A", /eight digits/], ["unknown", /eight digits/], [["21318567"], /neither text nor a number/],
  ])("refuses %j as a number without asking the register", async (sent, why) => {
    const err = await failure({ business_registration_number: sent, company_name: "CLP Holdings Limited" });
    expect(isCapabilityRefusal(err.message)).toBe(true);
    expect(err.message).toMatch(why);
    expect(asked).toEqual([]);
  });

  it("lets the number decide when a name is sent too", async () => {
    expect(await output({ business_registration_number: "30958055", company_name: "CLP Holdings Limited" })).toMatchObject({
      company_name: "MTR CORPORATION LIMITED", matched_by: "business_registration_number",
    });
    expect(asked).toEqual(["local Brn equal 30958055"]);
  });
});

describe("hong-kong-company-data by name", () => {
  it.each([
    ["CLP Holdings Limited", "21318567"], ["clp  holdings ltd.", "21318567"], ["CLP Holdings", "21318567"], ["中電控股有限公司", "21318567"], ["中電控股", "21318567"],
    ["The Hongkong and Shanghai Banking Corporation Limited", "00173611"], ["Hongkong and Shanghai Banking Corporation Ltd", "00173611"],
    ["HONGKONG AND SHANGHAI BANKING CORPORATION LIMITED -THE-", "00173611"],
  ])("answers %j with %s", async (company_name, number) => {
    expect(await output({ company_name, business_registration_number: null })).toMatchObject({ business_registration_number: number, matched_by: "company_name" });
  });

  it.each(["Example Trading Co. Ltd", "Example Trading Company Limited", "Example Trading Co., Limited"])("reads %j as the same legal form", async (company_name) => {
    companies.push(local("70000001", "EXAMPLE TRADING CO., LIMITED"), local("70000002", "EXAMPLE TRADING LIMITED"));
    expect((await output({ company_name })).business_registration_number).toBe("70000001");
  });

  it("refuses a name that several companies have, with their numbers", async () => {
    companies.push(local("70000001", "EXAMPLE TRADING CO., LIMITED"), local("70000002", "EXAMPLE TRADING LIMITED"));
    const err = await failure({ company_name: "Example Trading" });
    expect(err.message).toMatch(/^Ambiguous .*2 live companies/);
    expect(candidates(err).map((c) => [c.id, c.match])).toEqual([["70000001", "exact"], ["70000002", "exact"]]);
  });

  it.each([
    ["another legal form", "Example Trading Company Limited", "EXAMPLE TRADING LIMITED"],
    ["a form the company does not have", "Example Society Limited", "EXAMPLE SOCIETY"],
    ["an article it does not have", "The Example Trading Limited", "EXAMPLE TRADING LIMITED"],
    ["one word more", "Example Trading Limited", "EXAMPLE TRADING ASIA LIMITED"],
    ["and for &", "Example and Sons Trading Limited", "EXAMPLE & SONS TRADING LIMITED"],
    ["a dot more", "Example St. Trading Limited", "EXAMPLE ST TRADING LIMITED"],
  ])("refuses a close name: %s", async (_what, company_name, name) => {
    companies.push(local("70000001", name));
    const err = await failure({ company_name });
    expect(isCapabilityRefusal(err.message)).toBe(true);
    expect(err.message).toMatch(/^No confident .*no live local company found has exactly this name/);
    expect(candidates(err)).toEqual([expect.objectContaining({ name, id: "70000001", id_field: "business_registration_number", match: "close" })]);
  });

  it("accepts a name without its legal form when one company has it under any form, and shows the registered name", async () => {
    companies.push(local("70000001", "EXAMPLE COMPANY LIMITED"));
    expect(await output({ company_name: "Example" })).toMatchObject({ business_registration_number: "70000001", company_name: "EXAMPLE COMPANY LIMITED" });
  });

  it.each([
    ["EXAMPLE有限公司", "EXAMPLE LIMITED", "別名有限公司", "EXAMPLE LIMITED"],
    ["Example Limited", "OTHER NAME LIMITED", "EXAMPLE有限公司", "EXAMPLE有限公司"],
  ])("offers the company that has %j only in the other language, and does not answer with it", async (company_name, english, chinese, shown) => {
    companies.push(local("70000001", english, chinese));
    const err = await failure({ company_name });
    expect(err.message).toMatch(/^No confident /);
    expect(candidates(err)).toEqual([expect.objectContaining({ id: "70000001", name: shown, match: "close" })]);
    // The company that does have it in the language asked in is still answered.
    companies.push(company_name.startsWith("EXAMPLE") ? local("70000002", "THIRD NAME LIMITED", company_name) : local("70000002", "EXAMPLE LIMITED"));
    expect((await output({ company_name })).business_registration_number).toBe("70000002");
  });

  it.each([
    ["Example Limited", "NULL", "EXAMPLE有限公司"], ["EXAMPLE有限公司", "EXAMPLE LIMITED", "NULL"],
  ])("does not match %j with a company that has a name in the other language only", async (company_name, english, chinese) => {
    companies.push(local("70000001", english, chinese));
    const err = await failure({ company_name });
    expect(err.message).toMatch(/^No confident /);
    expect(candidates(err)).toEqual([expect.objectContaining({ id: "70000001", match: "close" })]);
  });

  it.each([
    ["Ｅｘａｍｐｌｅ Limited", "EXAMPLE LIMITED", "NULL"], ["Example Limited", "ＥＸＡＭＰＬＥ LIMITED", "NULL"],
    ["Example’s Choice Limited", "EXAMPLE'S CHOICE LIMITED", "NULL"], ["Example's Choice Limited", "EXAMPLE’S CHOICE LIMITED", "NULL"],
    ["範例貿易（國際）有限公司", "NULL", "範例貿易(國際)有限公司"], ["範例貿易(國際)有限公司", "NULL", "範例貿易（國際）有限公司"],
  ])("reads %j as the name %s %s", async (company_name, english, chinese) => {
    companies.push(local("70000001", english, chinese));
    // The register itself may tell the two ways apart, so the search has to show the company first.
    if (english.startsWith("Ｅ")) vi.stubGlobal("fetch", vi.fn(async () => json(companies.slice(-1))));
    expect((await output({ company_name })).business_registration_number).toBe("70000001");
  });

  it("searches full-width brackets as they were sent when half-width ones find nothing", async () => {
    // So many begin like this that the part before the bracket does not help.
    for (let i = 0; i < 100; i += 1) companies.push(local(`810000${String(i).padStart(2, "0")}`, "NULL", `範例${i}有限公司`));
    companies.push(local("70000001", "NULL", "範例（國際）有限公司"));
    expect((await output({ company_name: "範例（國際）有限公司" })).business_registration_number).toBe("70000001");
    expect(asked.map((a) => a.replace("local Comp_name begins_with ", ""))).toEqual(["範例(國際)", "CLP HOLDINGS LIMITED", "範例(國際)", "範例（國際）"]);
  });

  describe("with a sign in it", () => {
    it.each([["Example & Example (Asia) Limited", "EXAMPLE & EXAMPLE (ASIA) LIMITED"], ["Example & Co. Foundation Limited", "Example & Co. Foundation Limited"]])("finds %j as it is written", async (company_name, name) => {
      companies.push(local("70000001", name));
      expect((await output({ company_name })).business_registration_number).toBe("70000001");
      expect(asked).toHaveLength(1);
    });

    /** A register that answers no search with "&" or a dot in it. */
    const refuseSigns = () => vi.mocked(fetch).mockImplementation(async (url) => {
      const answer = register(new URL(String(url)));
      return /[&.]/.test(new URL(String(url)).searchParams.get("query[0][key3]")!) ? page() : answer;
    });

    it("is searched by the part before the sign, and compared in full, when the register does not answer the sign", async () => {
      companies.push(local("70000001", "EXAMPLE & CO. FOUNDATION LIMITED"), local("70000002", "EXAMPLE FOUNDATION LIMITED"));
      refuseSigns();
      expect((await output({ company_name: "Example & Co. Foundation Limited" })).business_registration_number).toBe("70000001");
      for (let i = 0; i < 100; i += 1) companies.push(local(`800000${String(i).padStart(2, "0")}`, `EXAMPLE NO ${i} LIMITED`));
      expect((await failure({ company_name: "Example & Co. Foundation Limited" })).message).toMatch(/^Ambiguous .*more names that begin like this/);
    });

    it.each(["E.X. Example Limited", "Example & Nobody Limited"])("is never plainly absent: %j", async (company_name) => {
      refuseSigns();
      const err = await failure({ company_name });
      expect(isCapabilityRefusal(err.message)).toBe(true);
      expect(err.message).toMatch(/can write a name with signs in it another way, so this does not show that there is none/);
    });
  });

  it("names five companies at most", async () => {
    for (let i = 1; i <= 8; i += 1) companies.push(local(`7000000${i}`, `EXAMPLE TRADING ${i} LIMITED`));
    expect(candidates(await failure({ company_name: "Example Trading Limited" }))).toHaveLength(5);
  });

  describe("when the register shows only the first 100", () => {
    beforeEach(() => { for (let i = 0; i < 100; i += 1) companies.push(local(`800000${String(i).padStart(2, "0")}`, `EXAMPLE NO ${i} LIMITED`)); });

    it("asks again with the legal form, and answers from the list that is whole", async () => {
      companies.push(local("70000001", "EXAMPLE LIMITED"));
      expect((await output({ company_name: "Example Limited" })).business_registration_number).toBe("70000001");
      // Nobody is "EXAMPLE, LIMITED": the 400 page counts for that only when it comes again after a known search worked.
      expect(asked.map((a) => a.replace("local Comp_name begins_with ", ""))).toEqual(["EXAMPLE", "EXAMPLE LIMITED", "EXAMPLE, LIMITED", "BANK OF EAST ASIA, LIMITED", "EXAMPLE, LIMITED"]);
      companies.push(local("70000002", "EXAMPLE, LIMITED"));
      expect(candidates(await failure({ company_name: "Example Limited" }))).toHaveLength(2);
    });

    it.each([["Example Company Limited", "EXAMPLE CO., LIMITED", ""], ["範例有限公司", "NULL", "範例有限公司"]])("does so for %s", async (company_name, english, chinese) => {
      if (chinese) for (let i = 0; i < 100; i += 1) companies.push(local(`810000${String(i).padStart(2, "0")}`, "NULL", `範例${i}有限公司`));
      companies.push(local("70000001", english, chinese || "NULL"));
      expect((await output({ company_name })).business_registration_number).toBe("70000001");
    });

    /** The 400 page for the searches that `which` picks, at most `times` of them; the register otherwise. */
    const failSome = (which: (value: string) => boolean, times = Infinity) => vi.mocked(fetch).mockImplementation(async (url) => {
      const answer = register(new URL(String(url)));
      return which(new URL(String(url)).searchParams.get("query[0][key3]")!) && times-- > 0 ? page() : answer;
    });
    const narrower = (value: string) => value.endsWith("LIMITED") && value.startsWith("EXAMPLE");
    const control = "local Comp_name begins_with BANK OF EAST ASIA, LIMITED";

    it("does not answer with the one in view when the narrower searches get the 400 page", async () => {
      companies.unshift(local("70000001", "EXAMPLE LIMITED"));
      companies.push(local("70000002", "EXAMPLE, LIMITED"));
      failSome(narrower);
      const err = await failure({ company_name: "Example Limited" });
      expect(err.message).toMatch(/^Ambiguous .*more names that begin like this than it shows/);
      expect(candidates(err).map((c) => c.id)).toEqual(["70000001"]);
      expect(asked).toContain(control);
    });

    it("does not say that nobody has the name when the narrower searches get the 400 page", async () => {
      companies.push(local("70000001", "EXAMPLE LIMITED"));
      failSome(narrower);
      expect((await failure({ company_name: "Example Limited" })).message).toMatch(/^No confident .*more names that begin like this than it shows/);
      expect(asked).toContain(control);
      failSome((value) => value !== "EXAMPLE");
      expect(await failure({ company_name: "Example Limited" })).toBeInstanceOf(UpstreamUnavailableError);
    });

    it("does not take the comma form as empty when a known company with a comma gets the 400 page too", async () => {
      companies.push(local("70000001", "EXAMPLE LIMITED"), local("70000002", "EXAMPLE, LIMITED"));
      failSome((value) => value.includes(","));
      expect(await failure({ company_name: "Example Limited" })).toBeInstanceOf(UpstreamUnavailableError);
    });

    it("asks a narrower search again that got the 400 page for a moment", async () => {
      companies.push(local("70000001", "EXAMPLE LIMITED"), local("70000002", "EXAMPLE, LIMITED"));
      failSome((value) => value === "EXAMPLE, LIMITED", 1);
      const err = await failure({ company_name: "Example Limited" });
      expect(err.message).toMatch(/^Ambiguous .*2 live companies/);
    });

    it.each([["EXAMPLE LIMITED", "EXAMPLE, LIMITED"], ["EXAMPLE, LIMITED", "EXAMPLE LIMITED"]])("takes the narrower lists as cut when only that of %j is", async (cut, whole) => {
      companies.push(local("70000001", cut), local("70000002", `${whole} EDITIONS LIMITED`));
      for (let i = 0; i < 100; i += 1) companies.push(local(`820000${String(i).padStart(2, "0")}`, `${cut} EDITION ${i} LIMITED`));
      expect((await failure({ company_name: "Example Limited" })).message).toMatch(/^Ambiguous .*more names that begin like this than it shows/);
    });

    it("never takes a cut list as complete", async () => {
      companies.unshift(local("70000001", "EXAMPLE"));
      const alone = await failure({ company_name: "Example" });
      expect(alone.message).toMatch(/^Ambiguous .*more names that begin like this than it shows/);
      expect(candidates(alone)).toEqual([expect.objectContaining({ id: "70000001" })]);
      expect((await failure({ company_name: "Example N" })).message).toMatch(/^No confident .*more names that begin like this/);
    });
  });

  it("refuses a name nobody has, after a check that the register answers", async () => {
    const err = await failure({ company_name: "Zzqx No Such Firm Limited" });
    expect(err.message).toMatch(/^No confident .*registered abroad can only be looked up by its number/);
    expect(candidates(err)).toEqual([]);
    expect(asked).toEqual(["local Comp_name begins_with ZZQX NO SUCH FIRM", "local Comp_name begins_with CLP HOLDINGS LIMITED", "local Comp_name begins_with ZZQX NO SUCH FIRM"]);
  });

  it("does not answer with the unrelated companies the register gives for some searches", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(RECORDED)));
    expect((await failure({ company_name: "Example Limited" })).message).toMatch(/^No confident /);
  });

  it.each([[{}], [{ company_name: "  " }], [{ company_name: "N/A" }], [{ company_name: "unknown" }], [{ company_name: "The" }], [{ company_name: "X Limited" }], [{ company_name: "21318567" }],
    [{ company_name: 5 }], [{ company_name: `Example ${"x".repeat(300)}` }]])("refuses %j without asking the register", async (input) => {
    const err = await failure(input);
    expect(isCapabilityRefusal(err.message)).toBe(true);
    expect(asked).toEqual([]);
  });
});

describe("hong-kong-company-data when the register fails", () => {
  const both = [{ business_registration_number: "99999998" }, { company_name: "Zzqx No Such Firm Limited" }];

  it.each(both)("[upstream-failure] does not read the 400 page as an answer when known searches get it too: %j", async (input) => {
    vi.stubGlobal("fetch", vi.fn(async () => page()));
    const err = await failure(input);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(isCapabilityRefusal(err)).toBe(false);
    expect(err.message).toMatch(/not even one for a company it holds/);
  });

  it("does not call a number absent when only the foreign list is out of order", async () => {
    foreigners = [];
    expect(await failure({ business_registration_number: "99999998" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it.each([{ business_registration_number: "21318567" }, { company_name: "CLP Holdings Limited" }])("asks once more after a 400 page that was there for a moment only: %j", async (input) => {
    vi.mocked(fetch).mockImplementationOnce(async () => page());
    expect((await output(input)).business_registration_number).toBe("21318567");
  });

  it.each(["Registered Office Address", "400 Error"])("does not read a 400 page without %j as an answer, though known searches work", async (marker) => {
    expect(PAGE_400).toContain(marker);
    vi.mocked(fetch).mockImplementationOnce(async () => page(400, PAGE_400.replaceAll(marker, "")));
    expect(await failure({ business_registration_number: "99999998" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it.each(["NULL", "", "1234567", "123456789", "F1234567", "C123456"])("does not answer by name with a company whose number is %j", async (number) => {
    companies.push(local(number, "EXAMPLE LIMITED"));
    const err = await failure({ company_name: "Example Limited" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(isCapabilityRefusal(err)).toBe(false);
  });

  it("does not choose between two different records with one number", async () => {
    const both = [local("70000001", "EXAMPLE LIMITED"), local("70000001", "EXAMPLE OLD LIMITED")];
    for (const rows of [both, [...both].reverse()]) {
      companies = [...RECORDED, ...rows];
      expect(await failure({ company_name: "Example Limited" })).toBeInstanceOf(UpstreamUnavailableError);
    }
    companies = [...RECORDED, both[0], { ...both[0] }];
    expect((await output({ company_name: "Example Limited" })).company_name).toBe("EXAMPLE LIMITED");
  });

  describe("because a record is not as documented", () => {
    const without = (row: Row, key: string) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k === key ? `${k}_new` : k, v])) as Row;

    it.each(Object.keys(local("70000001", "EXAMPLE LIMITED")))("a local list without %s", async (key) => {
      vi.stubGlobal("fetch", vi.fn(async () => json([without(RECORDED[0], key)])));
      expect(await failure({ business_registration_number: "21318567" })).toBeInstanceOf(UpstreamUnavailableError);
      // One such record in a list spoils it, also when it is not the one asked for.
      vi.stubGlobal("fetch", vi.fn(async () => json([RECORDED[0], without(RECORDED[1], key)])));
      expect(await failure({ company_name: "CLP Holdings Limited" })).toBeInstanceOf(UpstreamUnavailableError);
    });

    it.each(Object.keys(foreign("75698252")))("a foreign list without %s", async (key) => {
      foreigners = [without(foreign("75698252"), key)];
      vi.mocked(fetch).mockImplementation(async (url) => String(url).includes("/foreign/") ? json(foreigners) : page());
      expect(await failure({ business_registration_number: "75698252" })).toBeInstanceOf(UpstreamUnavailableError);
    });

    it("but an empty value, NULL and null are values", async () => {
      companies.push({ ...local("70000001", "EXAMPLE LIMITED", ""), Address_of_Registered_Office: "NULL", Date_of_Incorporation: null });
      expect(await output({ business_registration_number: "70000001" })).toMatchObject({ chinese_name: null, registered_office_address: null, date_of_incorporation: null });
    });
  });

  it.each(both)("does not read another 400 page as an answer, though known searches work: %j", async (input) => {
    vi.mocked(fetch).mockImplementationOnce(async () => page(400, "<html>Request blocked</html>"));
    expect(await failure(input)).toBeInstanceOf(UpstreamUnavailableError);
  });

  it.each([
    ["another 400 page", () => page(400, "<html>Request blocked</html>")], ["a 500", () => page(500)], ["a 429", () => page(429, "")],
    ["a web page with status 200", () => page(200)], ["an object", () => json({ message: "ok" })], ["records without a number", () => json([{ English_Company_Name: "X" }])],
    ["another company", () => json([RECORDED[1]])], ["two records", () => json([RECORDED[0], RECORDED[0]])],
    ["a date that is none", () => json([{ ...RECORDED[0], Date_of_Incorporation: "31-02-1997" }])], ["no name", () => json([{ ...RECORDED[0], English_Company_Name: "NULL", Chinese_Company_Name: null }])],
    ["a number as a name", () => json([{ ...RECORDED[0], English_Company_Name: 5 }])],
    ["a lost connection", () => { throw new TypeError("fetch failed", { cause: { code: "ECONNRESET" } }); }],
  ])("fails, uncharged, on %s", async (_what, answer) => {
    vi.stubGlobal("fetch", vi.fn(async () => answer()));
    const err = await failure({ business_registration_number: "21318567" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(isCapabilityRefusal(err)).toBe(false);
  });
});

describe("hong-kong-company-data and time", () => {
  /** A register that answers a read after `ms`, or never. */
  const slowRegister = (ms: number) => vi.stubGlobal("fetch", vi.fn((url: string, init: RequestInit) => new Promise<Response>((answer, fail) => {
    const timer = setTimeout(() => answer(register(new URL(url))), ms);
    init.signal!.addEventListener("abort", () => { clearTimeout(timer); fail(init.signal!.reason); });
  })));
  /** As the platform calls a tool: a deadline of 30 seconds, and one retry when there is time. */
  const call = async (input: Record<string, unknown>, limitMs = 30_000) => {
    const start = Date.now();
    const done = withCallCost(() => { setCostDeadline(limitMs); return executeWithTransientRetry(run, input, { slug: "hong-kong-company-data", capabilityType: "stable_api" }).then((r) => r, (e: Error) => e); }, 1);
    await vi.advanceTimersByTimeAsync(60_000);
    return { result: await done, reads: vi.mocked(fetch).mock.calls.length, start };
  };
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
      const c = new AbortController();
      setTimeout(() => { ended.push(Date.now()); c.abort(new DOMException("timed out", "TimeoutError")); }, ms);
      return c.signal;
    });
    ended = [];
  });
  afterEach(() => vi.restoreAllMocks());
  let ended: number[] = [];

  it.each([30_000, 60_000])("gives up after 25 seconds, says that the call can be sent again, and does not start another read, with a limit of %i ms", async (limitMs) => {
    slowRegister(40_000);
    const { result, reads, start } = await call({ business_registration_number: "21318567" }, limitMs);
    expect(result).toBeInstanceOf(UpstreamUnavailableError);
    expect(result).toMatchObject({ code: "timeout", retryable: false });
    expect(finalAdvice(result), "it says to send the call again").toBeUndefined();
    expect((result as Error).message).toMatch(/sometimes slow for a while; the same call can be sent again/);
    expect(reads).toBe(1);
    expect(ended).toEqual([start + 25_000]);
  });

  it("holds all reads of a call within the 25 seconds", async () => {
    slowRegister(10_000);
    const { result, reads, start } = await call({ business_registration_number: "99999998" });
    expect(result).toMatchObject({ code: "timeout" });
    expect(reads).toBe(4);
    expect(Math.max(...ended)).toBe(start + 25_000);
  });

  it("asks nothing when the caller's time limit is too short for the register, and says so with the shortest that works", async () => {
    slowRegister(3_000);
    for (const limitMs of [5_000, 13_000]) {
      const { result, reads } = await call({ business_registration_number: "21318567" }, limitMs);
      expect(isCapabilityRefusal((result as Error).message)).toBe(true);
      expect((result as Error).message).toMatch(/^'timeout_seconds' must be at least 15 .*this call had \d+ seconds left.* was not asked/);
      expect((result as Error).message).not.toMatch(/did not answer/);
      expect(refusalDetails(result as Error)?.fix).toMatch(/^Send 'timeout_seconds' between 15 and 60/);
      expect(reads).toBe(0);
    }
    expect((await call({ business_registration_number: "21318567" }, 15_000)).result).toMatchObject({ output: { business_registration_number: "21318567" } });
  });

  it("ends as a supplier failure when no time is left to ask again before saying not found", async () => {
    slowRegister(8_000);
    const { result, reads } = await call({ business_registration_number: "99999998" });
    expect(result).toBeInstanceOf(UpstreamUnavailableError);
    expect(reads).toBe(6);
  });

  it("does not ask again after an answer that cannot be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => page(200)));
    const { result, reads } = await call({ business_registration_number: "21318567" });
    expect(result).toMatchObject({ code: "unparseable", retryable: false });
    expect(reads).toBe(1);
  });

  it.each([30_000, 60_000])("is tried once more after a quick failure, still within the 25 seconds, with a limit of %i ms", async (limitMs) => {
    slowRegister(40_000);
    const slow = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementationOnce(async () => { throw new TypeError("fetch failed"); }).mockImplementation(slow);
    const { reads, start } = await call({ business_registration_number: "21318567" }, limitMs);
    expect(reads).toBe(2);
    expect(Math.max(...ended)).toBeLessThanOrEqual(start + 25_000);
  });
});

describe("hong-kong-company-data as declared in its manifest", () => {
  const manifest = yaml.load(readFileSync(new URL("../../../../manifests/hong-kong-company-data.yaml", import.meta.url), "utf8")) as any;

  it("labels the names and the address an answer holds as personal data", () => {
    // A company name can contain a person's name; a registered office can be somebody's home.
    expect(Object.keys(manifest.output_schema.properties)).toEqual(expect.arrayContaining(["company_name", "registered_office_address"]));
    expect(manifest.processes_personal_data).toBe(true);
    expect(manifest.personal_data_categories).toEqual(["name", "address"]);
  });
  // The 400 answer to a badly formed x402 request shows it. The price quote does not: with this
  // tool's schemas the quote's header is over its 8,192 bytes, so the route leaves the sample out.
  it("has the listed company's number as its reviewed sample request, and no sample answer", () => {
    const metadata = metadataFromManifest(manifest);
    expect(metadata.inputExample).toEqual({ business_registration_number: "21318567" });
    expect(publishedInputExample({ kind: "capability", slug: "hong-kong-company-data" }, manifest.input_schema)).toEqual(metadata.inputExample);
    expect(metadata.outputExample).toBeUndefined();
  });
});
