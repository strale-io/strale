/** What the engine refuses. Each case changes one thing in a real recorded answer. */
import { describe, expect, it } from "vitest";
import { getRegisteredCount } from "../../capabilities/index.js";
import { loadRecording } from "../recordings.js";
import type { SourceFetch } from "../types.js";
import { ConfigSchema, eurostatEngine } from "./engine.js";

const CONFIG = ConfigSchema.parse({
  dataset: "nama_10_lp_ulc", measure: "Compensation of employees per hour worked", unit: "EUR per hour", place: "country", period: "year",
  fixed: { na_item: { D1_SAL_HW: "Compensation of employees per hour worked" }, unit: { EUR: "Euro" } },
});

/* eslint-disable @typescript-eslint/no-explicit-any -- these tests bend a publisher's raw answer. */
/** Sweden 2025, 34.5, as Eurostat answered it. */
function answer(change: (body: any) => void = () => {}): any {
  const recorded = Object.entries(loadRecording("eurostat", "eu-hourly-labour-cost")!.answers).find(([url]) => url.includes("geo=SE"))![1];
  const body = structuredClone(recorded.body) as any;
  change(body);
  return body;
}
const asked: Array<[string, ReadonlyArray<readonly [string, string]>]> = [];
const call = (body: unknown, input: Record<string, unknown> = { country: "SE", year: 2025 }, status = 200) => {
  const fetch: SourceFetch = async (table, filters) => { asked.push([table, filters]); return { status, body, url: "https://ec.europa.eu/x" }; };
  return eurostatEngine.run(CONFIG, input, { fetch });
};
const relabel = (dimension: string, code: string, label: string) => (body: any) => {
  body.dimension[dimension].category = { index: { [code]: 0 }, label: { [code]: label } };
};
/** The same country for several years, newest last. */
const years = (values: Record<number, number>, ...names: string[]) => (body: any) => {
  body.size = [1, 1, 1, 1, names.length];
  body.value = values;
  body.dimension.time.category = { index: Object.fromEntries(names.map((n, i) => [n, i])), label: Object.fromEntries(names.map((n) => [n, n])) };
};

describe("the answer", () => {
  it("is the figure, with what Eurostat calls it", async () => {
    const { output } = await call(answer());
    expect(output).toMatchObject({ value: 34.5, unit: "EUR per hour", place: "SE", place_name: "Sweden", period: "2025", note: null,
      definition: { na_item: "Compensation of employees per hour worked", unit: "Euro" }, dataset_doi: "10.2908/NAMA_10_LP_ULC" });
  });

  it("without a date is the newest year that has a figure, not an empty one", async () => {
    const { output } = await call(answer(years({ 0: 32.8, 1: 34.5 }, "2024", "2025", "2026")), { country: "SE" });
    expect(output).toMatchObject({ value: 34.5, period: "2025" });
    expect(asked.at(-1)![1]).toContainEqual(["lastTimePeriod", "4"]);
  });

  it("says in words what Eurostat's marks on the figure mean", async () => {
    expect((await call(answer((b) => { b.status = { 0: "bp" }; }))).output.note).toBe("break in the time series; provisional");
  });

  it("keeps a real zero", async () => {
    expect((await call(answer((b) => { b.value = { 0: 0 }; }))).output.value).toBe(0);
  });
});

describe("no figure is never an answer", () => {
  it.each([
    ["the cell is missing", (b: any) => { b.value = {}; }],
    ["the cell is null", (b: any) => { b.value = { 0: null }; }],
    ["only another year came back", years({ 0: 32.8 }, "2024")],
  ])("when %s", async (_, change) => {
    await expect(call(answer(change))).rejects.toThrow("Not found: Eurostat has no figure for SE in 2025");
  });
});

describe("an answer that is not exactly what was asked for is refused, as the source's fault", () => {
  it.each([
    ["another unit under the same code", relabel("unit", "EUR", "Million euro")],
    ["another unit code", relabel("unit", "PPS", "Purchasing power standard")],
    ["another indicator under the same code", relabel("na_item", "D1_SAL_HW", "Nominal unit labour cost")],
    ["a swapped indicator code", relabel("na_item", "NULC_HW", "Nominal unit labour cost")],
    ["a split we did not know about", (b: any) => { b.id.push("sex"); b.size.push(1); b.dimension.sex = { label: "Sex", category: { index: { T: 0 }, label: { T: "Total" } } }; }],
    ["a split that is gone", (b: any) => { b.id.splice(2, 1); b.size.splice(2, 1); delete b.dimension.na_item; }],
    ["an error in the body", (b: any) => { b.error = [{ status: 400 }]; }],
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

  it.each([[{}], [{ country: "US" }], [{ country: "XK" }], [{ country: "SE&geo=US" }], [{ country: 46 }], [{ country: "SE", year: "last year" }], [{ country: "SE", year: "2025&geo=US" }]])(
    "refuses %j before asking Eurostat", async (input) => {
      const before = asked.length;
      await expect(call(answer(), input)).rejects.toThrow(/^Invalid input: /);
      expect(asked.length).toBe(before);
    });
});

describe("settings", () => {
  it.each([
    ["a table off the curated list", { dataset: "ext_lt_intertrd" }, /curated/],
    ["a fixed place", { fixed: { ...CONFIG.fixed, geo: { US: "United States" } } }, /place or the date/],
    ["a unit that is not the publisher's", { unit: "USD per hour" }, /not how we write Eurostat's unit EUR/],
    ["a unit the engine has no wording for", { fixed: { ...CONFIG.fixed, unit: { PPS: "Purchasing power standard" } } }, /no wording/],
    ["no unit", { fixed: { na_item: CONFIG.fixed.na_item } }, /must fix the unit/],
    ["an unknown key", { url: "x" }, /Unrecognized key/],
  ])("may not have %s", (_, change, message) => {
    const read = ConfigSchema.safeParse({ ...CONFIG, ...change });
    expect(read.success).toBe(false);
    expect(JSON.stringify(read.error?.issues)).toMatch(message);
  });
});

it("registers no other tool when it is loaded, so a retired one stays off", () => expect(getRegisteredCount()).toBe(0));
