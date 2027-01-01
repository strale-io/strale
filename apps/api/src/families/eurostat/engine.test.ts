/** What the engine refuses. Each case changes one thing in a real recorded answer. */
import { describe, expect, it } from "vitest";
import { getRegisteredCount } from "../../capabilities/index.js";
import { loadRecording } from "../recordings.js";
import type { SourceFetch } from "../types.js";
import { ConfigSchema, eurostatEngine, type Config } from "./engine.js";
import { readFacts, wording, type Facts } from "./wording.js";

const CONFIG = ConfigSchema.parse({
  dataset: "lc_lci_lev", place: "country", period: "year", fixed: { unit: "EUR", lcstruct: "D1_D4_MD5" },
  choice: { name: "economic_activity", dimension: "nace_r2", default: "B-S_X_O", options: ["B-S_X_O", "C", "F"] },
});
const RECORDED = Object.values(loadRecording("eurostat", "eu-hourly-labour-cost")!.answers);
const FACTS = readFacts(CONFIG, RECORDED);

/* eslint-disable @typescript-eslint/no-explicit-any -- these tests bend a publisher's raw answer. */
/** Sweden 2025, 43.1, as Eurostat answered it. */
function answer(change: (body: any) => void = () => {}): any {
  const recorded = Object.entries(loadRecording("eurostat", "eu-hourly-labour-cost")!.answers).find(([url]) => url.includes("geo=SE") && url.includes("=2025"))![1];
  const body = structuredClone(recorded.body) as any;
  change(body);
  return body;
}
const asked: Array<[string, ReadonlyArray<readonly [string, string]>]> = [];
const call = (body: unknown, input: Record<string, unknown> = { country: "SE", year: 2025 }, status = 200) => {
  const fetch: SourceFetch = async (table, filters) => { asked.push([table, filters]); return { status, body, url: "https://ec.europa.eu/x" }; };
  return eurostatEngine.run(CONFIG, FACTS, input, { fetch });
};
const relabel = (dimension: string, code: string, label: string) => (body: any) => {
  body.dimension[dimension].category = { index: { [code]: 0 }, label: { [code]: label } };
};
/** The same country for several years, newest last. */
const years = (values: Record<number, number>, ...names: string[]) => (body: any) => {
  body.size = [1, 1, 1, 1, 1, names.length];
  body.value = values;
  body.dimension.time.category = { index: Object.fromEntries(names.map((n, i) => [n, i])), label: Object.fromEntries(names.map((n) => [n, n])) };
};

describe("the answer", () => {
  it("is the figure, with what Eurostat calls it", async () => {
    const { output } = await call(answer());
    expect(output).toMatchObject({ value: 43.1, unit: "EUR per hour worked", place: "SE", place_name: "Sweden", period: "2025", note: null, economic_activity: "B-S_X_O",
      definition: { unit: "Euro", lcstruct: "Labour cost for LCI (compensation of employees plus taxes minus subsidies)", nace_r2: "Industry, construction and services (except public administration, defense, compulsory social security)" },
      dataset_doi: "10.2908/LC_LCI_LEV" });
    expect(output.measure).toMatch(/^Labour cost levels by NACE Rev\. 2 activity\. Labour costs structure: .*except public administration/);
  });

  it("without a date is the newest year that has a figure, not an empty one", async () => {
    const { output } = await call(answer(years({ 0: 40.2, 1: 43.1 }, "2024", "2025", "2026")), { country: "SE" });
    expect(output).toMatchObject({ value: 43.1, period: "2025" });
    expect(asked.at(-1)![1]).toContainEqual(["lastTimePeriod", "4"]);
  });

  it("says in words what Eurostat's marks on the figure mean", async () => {
    expect((await call(answer((b) => { b.status = { 0: "bp" }; }))).output.note).toBe("break in the time series; provisional");
  });

  it("says whether Eurostat's own source statement was there to check", async () => {
    expect((await call(answer())).output.metadata_limitations).toMatch(/^Source declarations checked/);
    const silent = answer((b) => { delete b.source; b.extension.annotation = []; });
    expect((await call(silent)).output.metadata_limitations).toMatch(/^No source declaration exposed/);
  });

  it("keeps a real zero", async () => {
    expect((await call(answer((b) => { b.value = { 0: 0 }; }))).output.value).toBe(0);
  });
});

describe("no figure is never an answer", () => {
  it.each([
    ["the cell is missing", (b: any) => { b.value = {}; }],
    ["the cell is null", (b: any) => { b.value = { 0: null }; }],
    ["only another year came back", years({ 0: 40.2 }, "2024")],
  ])("when %s", async (_, change) => {
    await expect(call(answer(change))).rejects.toThrow("Not found: Eurostat has no figure for SE in 2025");
  });
});

describe("an answer that is not exactly what was asked for is refused, as the source's fault", () => {
  it.each([
    ["another unit under the same code", relabel("unit", "EUR", "Million euro")],
    ["another unit code", relabel("unit", "PPS", "Purchasing power standard")],
    ["another indicator under the same code", relabel("lcstruct", "D1_D4_MD5", "Wages and salaries (total)")],
    ["a swapped indicator code", relabel("lcstruct", "D11", "Wages and salaries (total)")],
    ["a split we did not know about", (b: any) => { b.id.push("sex"); b.size.push(1); b.dimension.sex = { label: "Sex", category: { index: { T: 0 }, label: { T: "Total" } } }; }],
    ["a split that is gone", (b: any) => { b.id.splice(2, 1); b.size.splice(2, 1); delete b.dimension.lcstruct; }],
    ["an error in the body", (b: any) => { b.error = [{ status: 400 }]; }],
    ["figures from somebody else", (b: any) => { b.source = "OECD"; }],
    ["a table under another name", (b: any) => { b.extension.id = "NAMA_10_GDP"; }],
  ])("%s", async (_, change) => {
    await expect(call(answer(change))).rejects.toMatchObject({ name: "UpstreamUnavailableError", retryable: false });
  });

  it("a refusal or a page instead of a table", async () => {
    await expect(call({ error: [{ status: 404 }] }, undefined, 404)).rejects.toMatchObject({ name: "UpstreamUnavailableError" });
    await expect(call([])).rejects.toMatchObject({ name: "UpstreamUnavailableError" });
  });
});

describe("the question", () => {
  it.each([["Sweden", "SE"], ["se", "SE"], ["GR", "EL"], ["Greece", "EL"], ["EU", "EU27_2020"]])("reads %s as %s", async (country, code) => {
    await Promise.allSettled([call(answer(), { country, year: 2025 })]);
    expect(asked.at(-1)![1]).toContainEqual(["geo", code]);
  });

  it.each([[{}], [{ country: "US" }], [{ country: "XK" }], [{ country: "SE&geo=US" }], [{ country: 46 }], [{ country: "SE", year: "last year" }], [{ country: "SE", year: "2025&geo=US" }], [{ country: "SE", economic_activity: "G" }], [{ country: "SE", economic_activity: "constructor" }]])(
    "refuses %j before asking Eurostat", async (input) => {
      const before = asked.length;
      await expect(call(answer(), input)).rejects.toThrow(/^Invalid input: /);
      expect(asked.length).toBe(before);
    });
});

describe("settings", () => {
  it.each([
    ["a table off the curated list", { dataset: "ext_lt_intertrd" }, /curated/],
    ["a fixed place", { fixed: { ...CONFIG.fixed, geo: "US" } }, /place or the date/],
    ["no unit", { fixed: { lcstruct: "D1_D4_MD5" } }, /must fix the unit/],
    ["their own name for a code", { fixed: { ...CONFIG.fixed, unit: { EUR: "US dollars" } } }, /Expected string/],
    ["a measure, a unit or any other wording", { measure: "Total wage bill", unit: "EUR million" }, /Unrecognized key/],
    ["a default that is no option", { choice: { ...CONFIG.choice, default: "G" } }, /one of the options/],
  ])("may not have %s", (_, change, message) => {
    const read = ConfigSchema.safeParse({ ...CONFIG, ...change });
    expect(read.success).toBe(false);
    expect(JSON.stringify(read.error?.issues)).toMatch(message);
  });
});

describe("what a tool is called comes from Eurostat's recorded names", () => {
  const config = (change: object) => ConfigSchema.parse({ ...CONFIG, ...change });
  const bent = (change: (body: any) => void) => RECORDED.map(({ status, body }) => { const copy = structuredClone(body) as any; change(copy); return { status, body: copy }; });
  it.each<[string, Config, any[], RegExp]>([
    ["a code Eurostat does not have", config({ choice: { ...CONFIG.choice, options: ["B-S_X_O", "C", "NOPE"] } }), RECORDED, /no recorded answer shows a code NOPE in nace_r2/],
    ["a monthly question to a yearly table", config({ period: "month" }), RECORDED, /shows a code M in freq/],
    ["a unit code that means something else", CONFIG, bent((b) => { b.dimension.unit.category.label.EUR = "Million euro"; }), /calls EUR "Million euro"/],
    ["a unit we have no wording for", config({ fixed: { ...CONFIG.fixed, unit: "NAC" } }), bent((b) => { b.dimension.unit.category.label = { NAC: "National currency" }; }), /no wording for Eurostat's unit NAC/],
    ["a split nobody fixed", config({ fixed: { unit: "EUR" } }), RECORDED, /also splits by lcstruct/],
    ["an input named after something else", config({ choice: { ...CONFIG.choice, name: "company_size" } }), RECORDED, /"company_size" is not in Eurostat's name/],
    ["a refused question", CONFIG, [...RECORDED, { status: 400, body: {} }], /refused a recorded question/],
  ])("refuses %s", (_, settings, answers, message) => expect(() => readFacts(settings, answers)).toThrow(message));

  const facts = (change: Partial<Facts>): Facts => ({ ...FACTS, ...change });
  it("puts the description together from the title and every code that leaves something out", () => {
    expect(wording(CONFIG, FACTS).description).toBe("Labour costs. Yearly, EUR per hour worked, by country and activity (default industry, construction and services except public administration). Source: Eurostat.");
  });
  describe("a choice that narrows the figure", () => {
    // Bands by use, as on the electricity price table: the title does not say that they exist.
    const bands = { MWH_LT20: "Consumption less than 20 MWh - band IA", "MWH500-1999": "Consumption from 500 MWh to 1 999 MWh - band IC" };
    const choice = { name: "energy_consumption", dimension: "nrg_cons", default: "MWH500-1999", options: Object.keys(bands) };
    const banded = (title: string, about = "") => facts({ title, about, dimensions: { ...FACTS.dimensions, nrg_cons: "Energy consumption" }, labels: { ...FACTS.labels, nrg_cons: bands } });
    const settings = { ...CONFIG, choice };
    it("is named with its default, and called annual only when Eurostat says so", () => {
      expect(wording(settings, banded("Prices")).description).toContain("by country and energy consumption (default 500-1999 MWh).");
      expect(wording(settings, banded("Prices", "classified by annual consumption bands")).description).toContain("by country and annual use (default 500-1999 MWh).");
      expect(eurostatEngine.inputSchema(settings, banded("Prices", "classified by annual consumption bands")).properties.energy_consumption.description).toMatch(/^Energy consumption in a year\. MWH_LT20/);
    });
    it("is never dropped to make the text fit", () => {
      expect(() => wording(settings, banded("Prices that everyone paid for everything everywhere, all at once"))).toThrow(/energy consumption \(default 500-1999 MWh\).*shorter template/);
      expect(() => wording({ ...settings, choice: { ...choice, default: "MWH_LT20" } }, banded("Prices that everyone paid for everything everywhere, all at once"))).toThrow(/default consumption less than 20 MWh/);
    });
  });

  it("does not promise a split that only Eurostat's title offers", () => {
    const schooled = (title: string, label: string) => facts({ title, dimensions: { ...FACTS.dimensions, isced11: "International Standard Classification of Education (ISCED 2011)" }, labels: { ...FACTS.labels, isced11: { TOTAL: label } } });
    const { choice: _, ...rest } = CONFIG;
    const settings = { ...rest, place: "region" as const, fixed: { ...CONFIG.fixed, isced11: "TOTAL" } };
    const title = "Labour cost by educational attainment level and NUTS 2 region";
    expect(wording(settings, schooled(title, "All ISCED 2011 levels")).description).toMatch(/^Labour cost by NUTS 2 region: all education levels\. /);
    expect(wording(settings, schooled(title, "Total")).description).toMatch(/^Labour cost by NUTS 2 region: every educational attainment level\. /);
    expect(wording({ ...settings, place: "country" }, schooled(title, "Total")).description).toMatch(/^Labour cost: /);
    expect(() => wording(settings, schooled("Labour cost by size of enterprise and NUTS 2 region", "Total"))).toThrow(/split by size of enterprise, and the settings neither offer nor fix that/);
  });

  it("names only the one of two things in the title that the tool gives", () => {
    const { choice: _, ...rest } = CONFIG;
    const settings = { ...rest, fixed: { unit: "PC", accomunit: "BEDRM" } };
    const rooms = (title: string, label = "Bedrooms") => wording(settings, facts({ title, dimensions: { unit: "Unit of measure", accomunit: "Accommodation unit" }, labels: { unit: { PC: "Percentage" }, accomunit: { BEDRM: label } } })).description;
    expect(rooms("Net occupancy rate of bed-places and bedrooms in hotels")).toMatch(/^Net occupancy rate of bedrooms in hotels\. /);
    // Two words on either side would be cut in half, so a pair that is not listed stays as it is.
    expect(rooms("Net occupancy rate of bedrooms and bed places")).toMatch(/^Net occupancy rate of bedrooms and bed places: bedrooms\. /);
    expect(rooms("Stock of motor vehicles and trailers", "Trailers")).toMatch(/^Stock of motor vehicles and trailers: trailers\. /);
    // A longer list, or a word that only contains the name, is left as Eurostat wrote it, with what the tool gives after it.
    expect(rooms("Number of establishments, bed-places and bedrooms in hotels")).toMatch(/^Number of establishments, bed-places and bedrooms in hotels: bedrooms\. /);
    expect(rooms("Bed-places and bedrooms and halls")).toMatch(/^Bed-places and bedrooms and halls: bedrooms\. /);
    expect(rooms("Use of halls and bedrooms-to-let")).toMatch(/^Use of halls and bedrooms-to-let: bedrooms\. /);
  });

  it("never leaves out an exception to make the text fit", () => {
    const { choice: _, ...rest } = CONFIG;
    const fixed = { ...rest, fixed: { ...CONFIG.fixed, nace_r2: "B-S_X_O" } };
    expect(wording(fixed, FACTS).description).toMatch(/^Labour costs: industry, construction and services except public administration\. /);
    const unlisted = "Industry and services (except public administration, defense, compulsory social security and the activities of households)";
    expect(() => wording(fixed, facts({ labels: { ...FACTS.labels, nace_r2: { "B-S_X_O": unlisted } } }))).toThrow(/except public administration, defense.*shorter template/);
  });
  it("gives no amount of money without saying per what", () => {
    expect(() => wording({ ...CONFIG, dataset: "nama_10_pc" }, FACTS)).toThrow(/without saying per what/);
    const perHour = facts({ labels: { ...FACTS.labels, lcstruct: { D1_D4_MD5: "Compensation of employees per hour worked" } } });
    const { choice: _, ...rest } = CONFIG;
    expect(wording({ ...rest, dataset: "nama_10_lp_ulc", fixed: { ...rest.fixed, nace_r2: "C" } }, perHour).unit).toBe("EUR per hour worked");
  });
});

it("registers no other tool when it is loaded, so a retired one stays off", () => expect(getRegisteredCount()).toBe(0));
