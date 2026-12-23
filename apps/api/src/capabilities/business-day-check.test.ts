/**
 * business-day-check answers from the bundled holiday table and the weekend
 * table: no request leaves the process, so a paid answer never depends on a
 * holiday source being up. Which days count, and what is refused, is pinned here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { assertBillableOutput, outcomeFromError } from "../lib/execution-outcome.js";
import { holidayCoverage } from "../lib/public-holidays.js";
import { getDirectExecutor } from "./index.js";
import { daysOff, UNCONFIRMED_WEEKEND, WEEKEND_SINCE } from "./business-day-check.js";

const check = getDirectExecutor("business-day-check")!;
const run = async (country_code: string, date: string) => (await check({ date, country_code })).output;

const fetchMock = vi.fn(async () => {
  throw new Error("no request expected");
});
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

async function expectRefusal(country_code: string, date: string, message: RegExp) {
  const err = await run(country_code, date).then((o) => { throw new Error(`answered: ${JSON.stringify(o)}`); }, (e: unknown) => e as Error);
  expect(err.message).toMatch(message);
  expect(isCapabilityRefusal(err.message)).toBe(true);
  expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "capability_refused", counts_against_capability: false });
}

describe("business-day-check answers", () => {
  it("names the holiday, and carries the source's licence", async () => {
    const r = await check({ date: "2026-12-25", country_code: "SE" });
    expect(r.output).toEqual({
      date: "2026-12-25", country_code: "SE", is_business_day: false, reason: "public_holiday: Christmas Day",
      next_business_day: "2026-12-28", previous_business_day: "2026-12-23",
    });
    expect(() => assertBillableOutput("business-day-check", r.output)).not.toThrow();
    expect(r.provenance).toMatchObject({ source: "strale-calendar+vacanza/holidays", license: "MIT", attribution: expect.stringContaining("Vacanza Team") });
  });

  it("counts the adjacent year's holidays in both directions", async () => {
    expect(await run("SE", "2026-12-30")).toMatchObject({ is_business_day: true, next_business_day: "2027-01-04", previous_business_day: "2026-12-29" });
    expect(await run("SE", "2027-01-04")).toMatchObject({ is_business_day: true, next_business_day: "2027-01-05", previous_business_day: "2026-12-30" });
  });

  it.each([
    ["AT", "2026-11-11", "Saint Martin's Day, a regional school day"],
    ["NL", "2026-05-05", "Liberation Day, optional"],
    ["PT", "2026-02-17", "Carnival, optional"],
    ["US", "2026-05-08", "Truman Day, one state"],
    ["US", "2026-02-12", "Lincoln's Birthday, five states"],
    ["US", "2026-04-03", "Good Friday, a minority of states"],
    ["DE", "2026-06-04", "Corpus Christi, six of sixteen states"],
  ])("%s %s is a business day: %s", async (cc, date) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: true, reason: null });
  });

  it.each([
    ["CH", "2026-04-03", "Good Friday"],
    ["GB", "2026-01-01", "New Year's Day"],
    ["NL", "2026-04-03", "Good Friday"],
    ["CA", "2026-05-18", "Victoria Day"],
    ["US", "2026-10-12", "Columbus Day"],
    ["TH", "2026-04-13", "Songkran Festival"],
    ["AE", "2026-12-02", "National Day"],
  ])("%s %s is not a business day: %s, nationwide or in at least half the regions", async (cc, date, name) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: false, reason: `public_holiday: ${name}` });
  });

  it("counts a regional holiday from half of the regions up, whatever each region calls it", () => {
    const day = (name: string, counties: string[]) => ({ date: "2026-06-04", name, localName: name, types: ["Public" as const], fixed: false, global: false, counties });
    expect(daysOff([day("One", ["XX-1"])], 4).size).toBe(0);
    expect(daysOff([day("One", ["XX-1"]), day("Two", ["XX-1"])], 4).size).toBe(0);
    expect(daysOff([day("One", ["XX-1"]), day("Two", ["XX-2", "XX-3"])], 4).get("2026-06-04")).toBe("Two");
  });
});

describe("business-day-check refusals: unbilled, not counted against the tool", () => {
  it("refuses a country without a calendar or without a confirmed weekend", async () => {
    await expectRefusal("ZZ", "2026-12-25", /^'country_code' must be a country Strale holds .* it holds none for 'ZZ'.*2026-12-25/);
    for (const cc of UNCONFIRMED_WEEKEND) {
      expect(holidayCoverage(cc), `${cc}: stale row, no calendar`).not.toBeNull();
      await expectRefusal(cc, "2026-06-03", new RegExp(`holds none for '${cc}'`));
    }
  });

  it("refuses dates its calendar, or the search around them, does not reach", async () => {
    await expectRefusal("SE", "1975-06-02", /^'date' must be between 1976-01-16 and 2076-12-16 for SE/);
    await expectRefusal("SE", "1976-01-15", /^'date' must be between/);
    await expectRefusal("SE", "2076-12-17", /^'date' must be between/);
    await expect(run("SE", "1976-01-16")).resolves.toMatchObject({ is_business_day: true });
    await expect(run("SE", "2076-12-16")).resolves.toMatchObject({ is_business_day: true });
  });

  it("refuses dates before the weekend it knows took effect", async () => {
    await expectRefusal("AE", "2021-06-04", /^'date' must be between 2022-01-16 and/);
    for (const [cc, since] of Object.entries(WEEKEND_SINCE)) await expectRefusal(cc, since, /^'date' must be between/);
    await expect(run("AE", "2026-06-05")).resolves.toMatchObject({ is_business_day: true });
    await expect(run("SA", "2026-06-05")).resolves.toMatchObject({ is_business_day: false, reason: "weekend" });
  });

  it.each(["1!", "Ö1", ".."])("refuses the country code %s", async (code) => {
    await expectRefusal(code, "2026-06-03", /^'country_code' must be a 2-letter ISO country code/);
  });
});
