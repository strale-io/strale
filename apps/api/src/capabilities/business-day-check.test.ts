/**
 * business-day-check answers from the bundled holiday table and the weekend
 * table: no request leaves the process, so a paid answer never depends on a
 * holiday source being up. Which days count, and what is refused, is pinned here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { assertBillableOutput, outcomeFromError } from "../lib/execution-outcome.js";
import { holidayCoverage, PUBLIC_HOLIDAY_COUNTRIES } from "../lib/public-holidays.js";
import table from "../lib/public-holidays.data.json" with { type: "json" };
import { getDirectExecutor } from "./index.js";
import { daysOff, isWeekend, UNCONFIRMED_WEEKEND, WEEKEND_SINCE } from "./business-day-check.js";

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
  expect((err as { details?: { field: string; fix: string } }).details).toMatchObject({ fix: expect.stringMatching(/^Send '(date|country_code)' as .*\.$/) });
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
    ["PL", "2026-12-24", "Christmas Eve"],
  ])("%s %s is not a business day: %s, nationwide or in at least half the regions", async (cc, date, name) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: false, reason: `public_holiday: ${name}` });
  });

  it("counts Poland's Christmas Eve only from 2025, when it became a holiday", async () => {
    expect(await run("PL", "2024-12-24")).toMatchObject({ is_business_day: true, reason: null });
    expect(await run("PL", "2025-12-24")).toMatchObject({ is_business_day: false });
  });

  it("counts a regional holiday from half of the regions up, whatever each region calls it", () => {
    const day = (name: string, counties: string[]) => ({ date: "2026-06-04", name, localName: name, types: ["Public" as const], fixed: false, global: false, counties });
    expect(daysOff([day("One", ["XX-1"])], 4).size).toBe(0);
    expect(daysOff([day("One", ["XX-1"]), day("Two", ["XX-1"])], 4).size).toBe(0);
    expect(daysOff([day("One", ["XX-1"]), day("Two", ["XX-2", "XX-3"])], 4).get("2026-06-04")).toBe("Two");
  });
});

describe("business-day-check refusals: unbilled, not counted against the tool", () => {
  it("refuses a country without a calendar", async () => {
    await expectRefusal("ZZ", "2026-12-25", /^'country_code' must be a country Strale holds .* it holds none for 'ZZ'.*2026-12-25/);
  });

  // Written out, so that dropping a country from the set fails here.
  const REFUSED = ["AF", "BN", "CD", "DJ", "IL", "IR", "JO", "KP", "MV", "NE", "NP", "PS", "SD", "SO", "SY", "TK", "YE"];
  it.each(REFUSED)("refuses %s, whose weekend is not confirmed", async (cc) => {
    expect(holidayCoverage(cc), `${cc}: stale row, no calendar`).not.toBeNull();
    await expectRefusal(cc, "2026-06-03", new RegExp(`holds none for '${cc}'`));
  });
  it("refuses no other country for its weekend", () => {
    expect([...UNCONFIRMED_WEEKEND].sort()).toEqual(REFUSED);
  });

  it("refuses dates its calendar, or the search around them, does not reach", async () => {
    await expectRefusal("SE", "1975-06-02", /^'date' must be between 1976-01-16 and 2076-12-16 for SE/);
    await expectRefusal("SE", "1976-01-15", /^'date' must be between/);
    await expectRefusal("SE", "2076-12-17", /^'date' must be between/);
    await expect(run("SE", "1976-01-16")).resolves.toMatchObject({ is_business_day: true });
    await expect(run("SE", "2076-12-16")).resolves.toMatchObject({ is_business_day: true });
  });

  // The last refused and the first answered date: the search reaches 15 days back.
  it.each([
    ["AE", "2022-01-15", "2022-01-16"],
    ["BD", "2005-09-23", "2005-09-24"],
    ["BH", "2006-09-15", "2006-09-16"],
    ["DZ", "2009-08-28", "2009-08-29"],
    ["HK", "2006-09-18", "2006-09-19"],
    ["IQ", "2005-03-15", "2005-03-16"],
    ["KW", "2007-09-15", "2007-09-16"],
    ["LY", "2007-01-15", "2007-01-16"],
    ["MR", "2014-10-15", "2014-10-16"],
    ["OM", "2013-05-15", "2013-05-16"],
    ["QA", "2003-08-15", "2003-08-16"],
    ["SA", "2013-07-13", "2013-07-14"],
    ["TW", "2001-01-15", "2001-01-16"],
  ])("refuses %s until %s, before the weekend it knows took effect, and answers from %s", async (cc, refused, answered) => {
    await expectRefusal(cc, refused, new RegExp(`^'date' must be between ${answered} and`));
    await expect(run(cc, answered)).resolves.toMatchObject({ country_code: cc });
  });

  it.each([
    ["AE", "2026-06-05", null], ["AE", "2026-06-06", "weekend"],
    ["SA", "2026-06-05", "weekend"], ["SA", "2026-06-07", null],
    ["DZ", "2026-06-05", "weekend"], ["DZ", "2026-06-07", null],
    ["MR", "2026-06-05", null], ["MR", "2026-06-07", "weekend"],
  ])("%s %s: reason %s, by the weekend in force", async (cc, date, reason) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: reason === null, reason });
  });

  it("refuses Ukraine after 2022, and says why", async () => {
    const why = /^'date' must be between 1991-01-16 and 2022-12-16 for UA.*under martial law/;
    await expectRefusal("UA", "2022-12-17", why);
    await expectRefusal("UA", "2026-08-24", why);
    await expect(run("UA", "2021-08-24")).resolves.toMatchObject({ is_business_day: false, reason: "public_holiday: Independence Day" });
  });

  it.each(["2026-02-30", "2026-6-3", "3 June 2026", "2026-06-03T10:00"])("refuses the date %s", async (date) => {
    const err = await run("SE", date).then((o) => { throw new Error(`answered: ${JSON.stringify(o)}`); }, (e: unknown) => e as Error);
    expect(err.message).toBe("Invalid date format. Use YYYY-MM-DD.");
    expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "capability_refused" });
  });

  it.each(["1!", "Ö1", ".."])("refuses the country code %s", async (code) => {
    await expectRefusal(code, "2026-06-03", /^'country_code' must be a 2-letter ISO country code/);
  });
});

/**
 * The weekend of every answered country, for every date answered, against the
 * holiday library's own. The library is a second opinion, not the authority: a
 * difference needs a source, written here.
 */
describe("weekends against the holiday library", () => {
  const DIFFERENCES: Record<string, string> = {
    AI: "Library: Sunday only. Government offices open Monday to Friday (gov.ai, Inland Revenue Department).",
    HK: "Library: Sunday only. Banks clear Monday to Friday since 4 September 2006 (Hong Kong Association of Banks); government offices have a five-day week.",
    KN: "Library: Sunday only. Government offices open Monday to Friday (gov.kn).",
    LY: "Library: Saturday and Sunday, its default. Friday and Saturday since 2006 (The National, 2021-12-07).",
    MR: "Library: Friday and Saturday. Saturday and Sunday since 1 October 2014 (Financial Afrik, 2014-09-12).",
    PY: "Library: Sunday only. Central bank and its clearing house work Monday to Friday (bcp.gov.py).",
    VE: "Library: Sunday only. The labour law gives a five-day week with two days of rest.",
  };
  const DAY = 86_400_000;
  const days = (from: number, off: (date: Date) => boolean) =>
    [0, 1, 2, 3, 4, 5, 6].map((n) => new Date(from + n * DAY)).filter(off).map((d) => d.getUTCDay()).sort().join("");

  it("differs only where a reason is written", () => {
    const weekends: Record<string, string> = table.weekends;
    const differs: Record<string, string> = {};
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      if (UNCONFIRMED_WEEKEND.has(cc)) continue;
      const start = [`${holidayCoverage(cc)!.from}-01-01`, WEEKEND_SINCE[cc] ?? ""].sort()[1];
      // "2009-01-01:56" is Friday and Saturday from that date on; no entry is Saturday and Sunday.
      const changes = (weekends[cc] ?? "1976-01-01:60").split(",").map((c) => c.split(":"));
      const inForce = changes.filter(([since]) => since <= start).at(-1);
      for (const [since, library] of [[start, inForce?.[1] ?? "unknown"], ...changes.filter(([since]) => since > start)]) {
        const ours = days(Date.parse(since), (d) => isWeekend(d, cc));
        if (ours !== [...library].sort().join("")) differs[cc] = `${since}: ours ${ours}, library ${library}`;
      }
    }
    expect(Object.keys(differs).sort(), JSON.stringify(differs)).toEqual(Object.keys(DIFFERENCES).sort());
  });
});
