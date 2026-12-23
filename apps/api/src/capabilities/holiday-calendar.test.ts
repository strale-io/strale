/**
 * holiday-calendar and public-holiday-lookup answer from the bundled table
 * (lib/public-holidays.ts): no request leaves the process, countries their
 * earlier source did not hold (Thailand, India, the UAE) are answered, and an
 * input the table does not cover is an unbilled refusal.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { getDirectExecutor } from "./index.js";
import "./holiday-calendar.js";
import "./public-holiday-lookup.js";

const calendar = getDirectExecutor("holiday-calendar")!;
const lookup = getDirectExecutor("public-holiday-lookup")!;

const fetchMock = vi.fn(async () => {
  throw new Error("no request expected");
});
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const LICENCE = {
  source: "vacanza/holidays",
  license: "MIT",
  license_url: "https://github.com/vacanza/holidays/blob/v0.111/LICENSE",
  attribution: expect.stringContaining("Vacanza Team"),
};

async function expectRefusal(promise: Promise<unknown>, message: RegExp) {
  const err = await promise.then(() => { throw new Error("expected a refusal"); }, (e: unknown) => e as Error);
  expect(err.message).toMatch(message);
  expect((err as { details?: { field: string; fix: string } }).details).toMatchObject({ fix: expect.stringMatching(/^Send '(year|country_code)' as .*\.$/) });
  expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "capability_refused", counts_against_capability: false });
}

describe.each([["holiday-calendar", calendar], ["public-holiday-lookup", lookup]] as const)("%s input", (_slug, tool) => {
  it.each([
    ["se", "SE"], ["UK", "GB"], [" DE ", "DE"], ["Austria", "AT"], ["germany", "DE"],
    ["South Korea", "KR"], ["Cote d'Ivoire", "CI"], ["USA", "US"], ["UAE", "AE"],
  ])("reads %s as %s", async (country_code, code) => {
    expect((await tool({ country_code, year: 2021 })).output).toMatchObject({ country_code: code, year: 2021 });
  });

  it.each([
    "in Germany", "holidays in Germany", "Germany, DE", "Austri", "Congo", "SWE", "276", "S", "1!", "constructor", "", " ", 276, null, undefined,
  ])("refuses the country %j, unbilled, instead of guessing one", async (country_code) => {
    await expectRefusal(tool({ country_code, year: 2026 }), /^'country_code' must be a 2-letter ISO country code or a country's full English name/);
  });

  it("applies the same rule to a country given in another field", async () => {
    await expectRefusal(tool({ task: "holidays in Austria" }), /'holidays in Austria' is neither/);
    expect((await tool({ country: "Austria", year: "2026" })).output).toMatchObject({ country_code: "AT", year: 2026 });
  });

  it.each(["2026abc", "26", "", 2026.5, 1899, 2101, Number.NaN, {}])("refuses the year %j", async (year) => {
    await expectRefusal(tool({ country_code: "SE", year }), /^'year' must be a 4-digit year between 1900 and 2100/);
  });

  it("refuses Ukraine from 2023, given or by default, and says why", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-23T12:00:00Z") });
    const why = /^'year' must be between 1991 and 2022 for UA\..*under martial law/;
    for (const input of [{ year: 2023 }, { year: 2026 }, { year: 2077 }, {}]) await expectRefusal(tool({ country_code: "UA", ...input }), why);
    await expectRefusal(tool({ country_code: "UA", year: 1990 }), /for UA\.$/);
    expect((await tool({ country_code: "UA", year: 2021 })).output.total_holidays).toBeGreaterThan(8);
  });
});

describe("holiday-calendar", () => {
  it("returns the documented shape and the source's licence", async () => {
    const r = await calendar({ country_code: "SE", year: 2026 });
    const holidays = r.output.holidays as Array<Record<string, unknown>>;
    expect(r.output).toMatchObject({ country_code: "SE", year: 2026, total_holidays: holidays.length });
    expect(holidays.find((h) => h.date === "2026-06-06")).toEqual({
      date: "2026-06-06", name: "National Day", local_name: "Nationaldagen", type: "Public", fixed: true, global: true, counties: null,
    });
    expect(r.provenance).toMatchObject(LICENCE);
  });

  it.each([["TH", "2026-04-13"], ["IN", "2026-01-26"], ["AE", "2026-12-02"], ["MY", "2026-08-31"]])(
    "answers %s, which the earlier source did not hold", async (country_code, date) => {
      const { output } = await calendar({ country_code, year: 2026 });
      expect((output.holidays as Array<{ date: string }>).map((h) => h.date)).toContain(date);
    },
  );

  it("refuses, unbilled, a country or a year the table does not hold", async () => {
    await expectRefusal(calendar({ country_code: "ZZ", year: 2026 }), /^'country_code' must be a country the holiday calendar covers; it holds none for 'ZZ'/);
    await expectRefusal(calendar({ country_code: "SE", year: 1975 }), /^'year' must be between 1976 and 2076 for SE/);
    await expectRefusal(calendar({ country_code: "DE", year: 1990 }), /^'year' must be between 1991 and 2076 for DE/);
  });
});

describe("public-holiday-lookup", () => {
  it("returns the documented shape, the next holiday and the source's licence", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-06-20T12:00:00Z") });
    const r = await lookup({ country_code: "SE", year: 2027 });
    const holidays = r.output.holidays as Array<Record<string, unknown>>;
    expect(holidays[0]).toEqual({ date: "2027-01-01", name: "New Year's Day", local_name: "Nyårsdagen", type: "Public", fixed: true, global: true });
    expect(r.output).toMatchObject({ country_code: "SE", year: 2027, total_holidays: holidays.length, next_upcoming: { date: "2027-06-25", name: "Midsummer Eve", days_until: 5 } });
    expect(r.provenance).toMatchObject(LICENCE);
  });

  it("joins the types a day has", async () => {
    const { output } = await lookup({ country_code: "US", year: 2026 });
    expect((output.holidays as Array<Record<string, unknown>>).find((h) => h.name === "Thanksgiving Day")).toMatchObject({ date: "2026-11-26", type: "Public, Authorities" });
  });

  it("refuses, unbilled, a country the table does not hold", async () => {
    await expectRefusal(lookup({ country_code: "ZZ", year: 2026 }), /it holds none for 'ZZ'/);
  });
});

describe.each([["holiday-calendar", calendar], ["public-holiday-lookup", lookup]] as const)("%s says whether its list was checked", (_slug, tool) => {
  it("names the official source for a checked country and year", async () => {
    const { official_check } = (await tool({ country_code: "SE", year: 2027 })).output;
    expect(official_check).toMatchObject({ checked: true, source: expect.stringContaining("Riksbank"), source_url: expect.stringMatching(/^https:/), checked_on: "2026-12-23" });
  });

  it.each([["BD", 2026], ["NG", 2026], ["QA", 2026], ["SE", 2030], ["AU", 2026]])("%s %i: unchecked, and a missing date is only 'not in our list'", async (country_code, year) => {
    const { official_check } = (await tool({ country_code, year })).output;
    expect(official_check).toMatchObject({ checked: false, source: null, note: expect.stringContaining("can be shorter than the official one: a date missing from it is not in our list") });
  });

  it("does not present announced years as official in its source note", async () => {
    expect(JSON.stringify((await tool({ country_code: "BD", year: 2026 })).provenance)).not.toMatch(/officially announced/);
  });
});
