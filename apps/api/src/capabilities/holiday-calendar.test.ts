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
  expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "capability_refused", counts_against_capability: false });
}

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
