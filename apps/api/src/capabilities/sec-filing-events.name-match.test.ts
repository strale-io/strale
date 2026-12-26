/**
 * A ticker or a name resolves to the company that was asked for, or the call
 * refuses. A title that starts with or contains the text is another company.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import { _resetSecTickerMapCacheForTests } from "../lib/sec-ticker-map.js";
import "./sec-filing-events.js";

const ROWS = [
  [1018724, "AMZN", "AMAZON COM INC"],
  [37996, "F", "FORD MOTOR CO"],
  [38009, "FORD", "Forward Industries, Inc."],
  [1067983, "BRK-B", "BERKSHIRE HATHAWAY INC"],
  [11, "HRBR", "Harbour Lights Corp"],
  [22, "CDR", "CEDAR TOOLS INC /DE/"],
  [22, "CDR-PA", "CEDAR TOOLS INC /DE/"],
  [33, "AMBR", "Amber Logistics Inc"],
  [44, "AMBX", "Amber Logistics Corp"],
  [55, "LNDN", "Linden Holdings Inc"],
  [66, "SPRC", "Maple Inc"],
  [77, "MAPLE", "Thornfield Industries"],
  [88, "NRDN", "Nordén Water Inc."],
  [1326801, "META", "Meta Platforms, Inc."],
  [320193, "AAPL", "Apple Inc."],
  [1090727, "UPS", "UNITED PARCEL SERVICE INC"],
] as const;

beforeEach(() => {
  _resetSecTickerMapCacheForTests();
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
    if (String(url).includes("company_tickers")) {
      return new Response(JSON.stringify(Object.fromEntries(ROWS.map(([cik_str, ticker, title], i) => [i, { cik_str, ticker, title }]))));
    }
    return new Response(JSON.stringify({ filings: { recent: {} } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const run = (input: Record<string, unknown>) => getDirectExecutor("sec-filing-events")!(input);
const cikOf = async (input: Record<string, unknown>) => Number((await run(input)).output.cik);
const refusal = (input: Record<string, unknown>) =>
  run(input).then(
    (r) => { throw new Error(`answered with CIK ${String(r.output.cik)}`); },
    (e: unknown) => {
      expect(e).toBeInstanceOf(CapabilityRefusalError);
      return e as CapabilityRefusalError;
    },
  );
const candidates = (e: CapabilityRefusalError) => e.details?.candidates?.map((c) => Number(c.id)) ?? [];

describe("sec-filing-events: ticker", () => {
  it.each(["HARB", "Harbour", "Amazon", "Forward Industries"])("matches tickers only, so refuses %s", async (ticker) => {
    const err = await refusal({ ticker });
    expect(err.details?.field).toBe("ticker");
  });

  it.each([["hrbr", 11], ["cdr-pa", 22], ["BRK-B", 1067983], ["BRK.B", 1067983], ["brk.b", 1067983]])("finds %s", async (ticker, cik) => {
    expect(await cikOf({ ticker })).toBe(cik);
  });

  it("uses the name when the ticker sent with it is unknown", async () => {
    const { output } = await run({ ticker: "ZZZZ", company_name: "Harbour Lights" });
    expect(output).toMatchObject({ cik: "0000000011", ticker: "HRBR" });
  });
});

describe("sec-filing-events: company_name", () => {
  it.each([
    ["Amazon.com, Inc.", 1018724], ["amazon com", 1018724], ["Ford Motor Company", 37996], ["Ford Motor", 37996],
    ["Cedar Tools", 22], ["Amber Logistics Corp", 44], ["Amber Logistics Incorporated", 33], ["Linden Holdings", 55],
    ["Norden Water", 88],
  ])("finds %s", async (company_name, cik) => {
    expect(await cikOf({ company_name })).toBe(cik);
  });

  it.each([["HRBR", 11], ["F", 37996], ["BRK.B", 1067983], ["META", 1326801], ["AAPL", 320193], ["UPS", 1090727]])("reads %s in capitals as a ticker", async (company_name, cik) => {
    expect(await cikOf({ company_name })).toBe(cik);
  });

  it("refuses FORD: the ticker is another company's than the one the word names", async () => {
    const err = await refusal({ company_name: "FORD" });
    expect(err.message).toMatch(/^No confident US registry match/);
    expect(err.message).toContain("ticker of Forward Industries");
    expect(err.details?.field).toBe("cik");
    expect(candidates(err)).toEqual([37996, 38009]);
  });

  it("takes the company with the name over the holder of the ticker", async () => {
    expect(await cikOf({ company_name: "MAPLE" })).toBe(66);
  });

  it.each(["hrbr", "Har", "Lights", "arbour Lights"])("refuses %s, which is only part of a name or not in capitals", async (company_name) => {
    await refusal({ company_name });
  });

  it.each([
    ["Amazon", 1018724],
    ["Ford Motor Credit Co LLC", 37996],
    ["Linden", 55],
    ["Harbour Lights Holdings", 11],
    ["Harbour Lights Group", 11],
    ["Cedar Tools Ltd", 22],
  ])("refuses %s and offers the close name as a candidate", async (company_name, cik) => {
    const err = await refusal({ company_name });
    expect(err.message).toMatch(/^No confident US registry match/);
    expect(err.details?.field).toBe("cik");
    expect(candidates(err)).toEqual([cik]);
  });

  it("refuses with candidates when two companies have the name", async () => {
    const err = await refusal({ company_name: "Amber Logistics" });
    expect(err.message).toMatch(/^Ambiguous US company name/);
    expect(candidates(err)).toEqual([33, 44]);
  });

  it("refuses a name no listed company is close to", async () => {
    await refusal({ company_name: "Quillfeather Bakery" });
  });

  it.each([{ company_name: 42 }, { ticker: 42 }])("refuses the number in %o without a read", async (input) => {
    await expect(run(input)).rejects.toThrow(/Provide 'company_name', 'ticker', or 'cik'/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("takes a CIK sent as a number", async () => {
    expect(await cikOf({ cik: 320193 })).toBe(320193);
  });

  it("does not call a ticker unknown when the list could not be read", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 503 })));
    await expect(run({ ticker: "HRBR" })).rejects.toThrow(/Could not load SEC company tickers list/);
  });
});
