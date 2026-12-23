/**
 * business-day-check answers from the bundled holiday table and the weekend
 * table: no request leaves the process, so a paid answer never depends on a
 * holiday source being up. Which days count, and what is refused, is pinned here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { assertBillableOutput, outcomeFromError } from "../lib/execution-outcome.js";
import { DAY_AFTER, DAY_DECISIONS, decideDay, REGION_DECISIONS } from "../lib/business-day-decisions.js";
import { businessCalendar, holidayCoverage, PUBLIC_HOLIDAY_COUNTRIES, type BusinessCalendar } from "../lib/public-holidays.js";
import table from "../lib/public-holidays.data.json" with { type: "json" };
import { getDirectExecutor } from "./index.js";
import { isWeekend, judgeDay, UNCONFIRMED_WEEKEND, WEEKEND_SINCE } from "./business-day-check.js";

const check = getDirectExecutor("business-day-check")!;
const run = async (country_code: string, date: string, region?: string) => (await check({ date, country_code, ...(region && { region }) })).output;

const fetchMock = vi.fn(async () => {
  throw new Error("no request expected");
});
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  expect(fetchMock).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

async function expectRefusal(country_code: string, date: string, message: RegExp, region?: string) {
  const err = await run(country_code, date, region).then((o) => { throw new Error(`answered: ${JSON.stringify(o)}`); }, (e: unknown) => e as Error);
  expect(err.message).toMatch(message);
  expect((err as { details?: { field: string; fix: string } }).details).toMatchObject({ fix: expect.stringMatching(/^Send ('(date|country_code|region)' as .*|the same request without 'region')\.$/) });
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
    ["US", "2026-05-08", "Truman Day, one state: only federal holidays count without a region"],
    ["US", "2026-04-03", "Good Friday, a minority of states"],
    ["US", "2026-12-24", "Christmas Eve, federal offices closed by executive order"],
    ["IT", "2026-06-29", "a patron saint's day in Rome: only the national list counts without a region"],
    ["FR", "2026-12-28", "after a day off in Alsace-Moselle that fell on a Saturday"],
    ["SE", "2026-05-15", "squeeze day"],
    ["SE", "2026-12-23", "banks close at 14"],
    ["DK", "2026-05-01", "Workers' Day, banks open"],
    ["BR", "2026-02-18", "Ash Wednesday"],
    ["CN", "2027-03-08", "half a day for women"],
  ])("%s %s is a business day: %s", async (cc, date) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: true, reason: null });
  });

  it.each([
    ["GB", "2026-12-25", "Christmas Day"],
    ["NL", "2026-04-03", "Good Friday"],
    ["CA", "2026-05-18", "Victoria Day"],
    ["CA", "2026-10-12", "Thanksgiving Day"],
    ["BR", "2026-02-17", "Carnival"],
    ["BR", "2026-06-04", "Corpus Christi"],
    ["ID", "2026-12-24", "Christmas Joint Holiday"],
    ["DK", "2026-06-05", "Constitution Day"],
    ["DK", "2026-05-15", "Day after Ascension Day"],
    ["US", "2026-10-12", "Columbus Day"],
    ["TH", "2026-04-13", "Songkran Festival"],
    ["AE", "2026-01-01", "New Year's Day"],
    ["PL", "2026-12-24", "Christmas Eve"],
  ])("%s %s is not a business day: %s, in the whole country", async (cc, date, name) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: false, reason: `public_holiday: ${name}` });
  });

  it("counts Poland's Christmas Eve only from 2025, when it became a holiday", async () => {
    expect(await run("PL", "2024-12-24")).toMatchObject({ is_business_day: true, reason: null });
    expect(await run("PL", "2025-12-24")).toMatchObject({ is_business_day: false });
  });

  it("gives Denmark's bank closing days of 2026 and 2027 as Danmarks Nationalbank lists them", async () => {
    // 1 and 2 January 2026 rest on 31 December 2025, which the lists do not reach.
    expect(await daysOffIn("DK", 2026, "2026-01-03")).toEqual(["04-02", "04-03", "04-06", "05-14", "05-15", "05-25", "06-05", "12-24", "12-25", "12-31"]);
    expect(await daysOffIn("DK", 2027)).toEqual(["01-01", "03-25", "03-26", "03-29", "05-06", "05-07", "05-17", "12-24", "12-31"]);
  });
});

/** The weekdays of a year the tool calls a day off, asked one by one; a refusal fails. */
async function daysOffIn(cc: string, year: number, from = ""): Promise<string[]> {
  const off: string[] = [];
  for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d = new Date(d.getTime() + 86_400_000)) {
    if ([0, 6].includes(d.getUTCDay())) continue;
    const date = d.toISOString().slice(0, 10);
    if (date < from) continue;
    if (!(await run(cc, date)).is_business_day) off.push(date.slice(5));
  }
  return off;
}

/**
 * The official lists in full, weekend days included, read 2026-12-23: gov.hk
 * and 1823.gov.hk (general holidays), gov.mo (public holidays and compensatory
 * rest days; the afternoons off are not in it).
 */
const GENERAL_HOLIDAYS: Record<string, Record<number, string>> = {
  HK: {
    2024: "01-01 02-10 02-12 02-13 03-29 03-30 04-01 04-04 05-01 05-15 06-10 07-01 09-18 10-01 10-11 12-25 12-26",
    2025: "01-01 01-29 01-30 01-31 04-04 04-18 04-19 04-21 05-01 05-05 05-31 07-01 10-01 10-07 10-29 12-25 12-26",
    2026: "01-01 02-17 02-18 02-19 04-03 04-04 04-06 04-07 05-01 05-25 06-19 07-01 09-26 10-01 10-19 12-25 12-26",
    2027: "01-01 02-06 02-08 02-09 03-26 03-27 03-29 04-05 05-01 05-13 06-09 07-01 09-16 10-01 10-08 12-25 12-27",
  },
  MO: {
    2024: "01-01 02-10 02-11 02-12 02-13 02-14 03-29 03-30 04-01 04-04 05-01 05-15 06-10 09-18 10-01 10-02 10-11 11-02 11-04 12-08 12-09 12-20 12-21 12-23 12-24 12-25",
    2025: "01-01 01-29 01-30 01-31 04-04 04-18 04-19 04-21 05-01 05-05 05-31 06-02 10-01 10-02 10-07 10-29 11-02 11-03 12-08 12-20 12-21 12-22 12-23 12-24 12-25",
    2026: "01-01 02-17 02-18 02-19 04-03 04-04 04-05 04-06 04-07 05-01 05-24 05-25 06-19 09-26 09-28 10-01 10-02 10-18 10-19 11-02 12-08 12-20 12-21 12-22 12-24 12-25",
    2027: "01-01 02-06 02-07 02-08 02-09 02-10 03-26 03-27 03-29 04-05 05-01 05-03 05-13 06-09 09-16 10-01 10-02 10-04 10-08 11-02 12-08 12-20 12-22 12-24 12-25 12-27",
  },
};

describe("Hong Kong and Macao against the government's lists, every weekday of 2024 to 2027", () => {
  it.each(["HK", "MO"].flatMap((cc) => [2024, 2025, 2026, 2027].map((year) => [cc, year] as const)))("%s %i", async (cc, year) => {
    const official = GENERAL_HOLIDAYS[cc][year].split(" ").filter((d) => ![0, 6].includes(new Date(`${year}-${d}T00:00:00Z`).getUTCDay()));
    expect(await daysOffIn(cc, year)).toEqual(official);
  });

  it("walks over them", async () => {
    expect(await run("HK", "2026-04-02")).toMatchObject({ is_business_day: true, next_business_day: "2026-04-08" });
  });
});

describe("weekend days made into working days", () => {
  it.each([
    ["CN", "2026-02-14"], ["CN", "2026-10-10"], ["HU", "2026-01-10"],
  ])("%s %s is a business day", async (cc, date) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: true, reason: null });
  });

  it("holds for every such day in the table, also as the next and previous business day", async () => {
    let seen = 0;
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      if (UNCONFIRMED_WEEKEND.has(cc)) continue;
      for (const date of businessCalendar(cc, [])!.workdays) {
        if (date < "2024") continue;
        const day = Date.parse(date);
        const at = (n: number) => new Date(day + n * 86_400_000).toISOString().slice(0, 10);
        // Some neighbours are refused for another reason; the day itself decides here.
        const verdict = judgeDay(cc, date, businessCalendar(cc, [Number(date.slice(0, 4))])!, holidayCoverage(cc)!.regions);
        expect(verdict, `${cc} ${date}`).toEqual({ is: "working" });
        expect(isWeekend(new Date(day), cc), `${cc} ${date} is a weekend day`).toBe(true);
        if (cc === "CN") {
          expect(await run(cc, date)).toMatchObject({ is_business_day: true });
          expect(await run(cc, at(-1))).toMatchObject({ next_business_day: date });
        }
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(60);
  });

  it("leaves an ordinary Saturday in the same country a weekend", async () => {
    expect(await run("CN", "2026-03-14")).toMatchObject({ is_business_day: false, reason: "weekend" });
  });
});

describe("regions", () => {
  it.each([
    ["DE", "2025-10-31", "Reformation Day"], // nine of sixteen states
    ["DE", "2026-06-04", "Corpus Christi"], // six of sixteen
    ["CH", "2026-04-03", "Good Friday"], // all cantons but two
    ["GB", "2026-08-03", "Summer Bank Holiday"],
    ["FR", "2026-04-03", "Good Friday"],
    ["MY", "2026-06-05", "weekend"],
  ])("%s %s is refused without a region, and names %s", async (cc, date, name) => {
    await expectRefusal(cc, date, new RegExp(`^'region' must be sent for ${cc}: ${date} \\(${name}\\).* Regions: `));
  });

  it("refuses the day before too, whose next business day depends on the region", async () => {
    await expectRefusal("DE", "2025-10-30", /^'region' must be sent for DE: 2025-10-31 \(Reformation Day\).*The next or previous business day of 2025-10-30 depends on it/);
    expect(await run("DE", "2025-10-30", "BY")).toMatchObject({ is_business_day: true, next_business_day: "2025-10-31" });
    expect(await run("DE", "2025-10-30", "NI")).toMatchObject({ is_business_day: true, next_business_day: "2025-11-03" });
  });

  it.each([
    ["DE", "BW", "2025-10-31", true], ["DE", "BY", "2025-10-31", true], ["DE", "HE", "2025-10-31", true], ["DE", "NW", "2025-10-31", true],
    ["DE", "NI", "2025-10-31", false], ["DE", "SN", "2025-10-31", false],
    ["GB", "SCT", "2026-08-03", false], ["GB", "ENG", "2026-08-03", true],
    ["US", "TX", "2026-04-03", false], ["US", "NY", "2026-04-03", true],
    ["US", "TX", "2026-10-12", false], // a federal holiday the state does not keep
    ["IT", "RM", "2026-06-29", false],
    ["MY", "02", "2026-06-05", false], ["MY", "02", "2026-06-07", true], // Kedah: Friday and Saturday
    ["MY", "10", "2026-06-05", true], ["MY", "10", "2026-06-07", false],
  ])("%s-%s %s: business day %s", async (cc, region, date, expected) => {
    expect(await run(cc, date, region)).toMatchObject({ region, is_business_day: expected });
  });

  it("answers without a region only when every region has the same answer, in 2026 and 2027", async () => {
    const wrong: string[] = [];
    let answered = 0;
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      const { regions } = holidayCoverage(cc)!;
      const ignore = REGION_DECISIONS[cc]?.ignore ?? [];
      if (UNCONFIRMED_WEEKEND.has(cc) || regions.length === 0 || ignore === "all") continue;
      const calendar = businessCalendar(cc, [2026, 2027])!;
      const dates = new Set([...calendar.days.filter((d) => d.regions).map((d) => d.date), ...calendar.skips.keys(), "2026-06-05", "2026-06-07"]);
      for (const date of dates) {
        const country = await run(cc, date).catch(() => null);
        if (!country) continue;
        answered++;
        for (const region of regions.filter((r) => !ignore.includes(r))) {
          const own = await run(cc, date, region).catch((e: Error) => e.message);
          if (typeof own === "string" || own.is_business_day !== country.is_business_day || own.next_business_day !== country.next_business_day || own.previous_business_day !== country.previous_business_day) {
            wrong.push(`${cc}-${region} ${date}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(answered).toBeGreaterThan(50);
  }, 60_000);

  it("reads the region with or without the country, in any case", async () => {
    for (const region of ["BY", "by", "DE-BY", "de-by"]) expect(await run("DE", "2025-10-31", region)).toMatchObject({ region: "BY" });
    expect(await run("DE", "2026-06-03", "BB")).not.toHaveProperty("region", undefined);
    expect(await run("SE", "2026-06-03")).not.toHaveProperty("region");
  });

  it("refuses a region it has no calendar for", async () => {
    await expectRefusal("DE", "2026-06-03", /^'region' must be a region of DE that Strale holds a calendar for\. Regions: BB, /, "XX");
    await expectRefusal("SE", "2026-06-03", /^'region' must be left out for SE/, "AB");
  });

  it("takes a day every region keeps under its own name as a day off, and a day some keep as a question", () => {
    const day = (name: string, regions: string[] | null, kinds = ["Public"]) => ({ date: "2026-06-04", name, kinds, regions });
    const judge = (days: ReturnType<typeof day>[], skips: string[] = [], region?: string) =>
      judgeDay("XX", "2026-06-04", { days, skips: new Map([["2026-06-04", skips]]), workdays: new Set() } satisfies BusinessCalendar, ["1", "2", "3"], region);
    expect(judge([day("One", ["1"]), day("Two", ["2", "3"])])).toEqual({ is: "off", reason: "public_holiday: Two" });
    expect(judge([day("Two", ["2", "3"])])).toEqual({ is: "region", day: "Two" });
    expect(judge([day("All", null)], ["1"])).toEqual({ is: "region", day: "All" });
    expect(judge([day("All", null)], ["1"], "1")).toEqual({ is: "working" });
    expect(judge([day("All", null)], ["1"], "2")).toEqual({ is: "off", reason: "public_holiday: All" });
    expect(judge([day("Some", ["1"], ["Optional"])])).toEqual({ is: "region", day: "Some" });
    expect(judge([day("Some", ["1"], ["Optional"])], [], "1")).toEqual({ is: "doubt", day: "Some" });
    expect(judge([day("Everyone", null, ["Optional"])])).toEqual({ is: "doubt", day: "Everyone" });
  });
});

/**
 * No day the table lists for the whole country, in a kind that is not simply a
 * day off, may come back as an ordinary business day unless a decision with a
 * source says so. Runs over the table as shipped: a day a new version adds is
 * covered without a change here.
 */
describe("days off for some only: decided with a source, or refused", () => {
  const YEARS = [2024, 2025, 2026, 2027];
  const settled = (cc: string, e: { date: string; name: string; kinds: string[] }) => decideDay(cc, e) !== undefined;

  it("holds for every nationwide weekday of 2024 to 2027", async () => {
    const wrong: string[] = [];
    let refused = 0;
    let decided = 0;
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      if (UNCONFIRMED_WEEKEND.has(cc)) continue;
      const calendar = businessCalendar(cc, YEARS)!;
      const [years, counted] = [holidayCoverage(cc)!, (k: string[]) => k.includes("Public") || k.includes("Bank")];
      const off = new Set(calendar.days.filter((d) => d.regions === null && counted(d.kinds)).map((d) => d.date));
      for (const e of calendar.days) {
        if (e.regions || counted(e.kinds) || off.has(e.date) || isWeekend(new Date(e.date), cc) || `${years.to}-12-16` < e.date) continue;
        const same = calendar.days.filter((d) => d.date === e.date && d.regions === null);
        const answer = await run(cc, e.date).catch((err: Error) => err);
        if (same.every((d) => settled(cc, d))) {
          decided++;
          const expected = !same.some((d) => decideDay(cc, d));
          if (answer instanceof Error ? !/^'(date|region)' must be /.test(answer.message) : answer.is_business_day !== expected) wrong.push(`${cc} ${e.date} ${e.name}: decided ${expected}`);
        } else if (!(answer instanceof Error)) {
          if (answer.is_business_day) wrong.push(`${cc} ${e.date} ${e.name}: answered without a decision`);
        } else {
          refused++;
          if (!/^'(date|region)' must be /.test(answer.message)) wrong.push(`${cc} ${e.date} ${e.name}: ${answer.message}`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(refused).toBeGreaterThan(200);
    expect(decided).toBeGreaterThan(200);
  }, 60_000);

  it("refuses a kind of day nobody has decided, and answers it once somebody has", () => {
    const calendar = (kinds: string[]) => ({ days: [{ date: "2026-06-03", name: "New Day", kinds, regions: null }], skips: new Map(), workdays: new Set<string>() });
    for (const kind of ["Optional", "Authorities", "armed_forces", "half_day", "a category of a later version"]) {
      expect(judgeDay("GB", "2026-06-03", calendar([kind]), [])).toEqual({ is: "doubt", day: "New Day" });
    }
    // Decisions that name their days do not cover a new one of the same kind.
    expect(judgeDay("US", "2026-06-03", calendar(["Authorities"]), [])).toEqual({ is: "doubt", day: "New Day" });
    expect(judgeDay("SE", "2026-06-03", calendar(["Optional"]), [])).toEqual({ is: "working" });
  });

  it.each([
    ["MA", "2026-01-01", "New Year's Day"], ["NL", "2026-05-05", "Liberation Day"], ["PT", "2026-02-17", "Carnival"], ["AE", "2026-05-25", "Eid al-Adha Holiday"],
    ["BR", "2020-12-31", "New Year's Eve"], ["DK", "2025-06-05", "Constitution Day"], ["ID", "2025-08-18", "Independence Day Joint Holiday"], // before the date the source speaks for
  ])("%s %s is refused, and names %s", async (cc, date, name) => {
    await expectRefusal(cc, date, new RegExp(`^'date' must be a day whose answer is settled for ${cc}: ${date} \\(${name}\\).*sources differ`));
  });

  it("refuses a date whose next or previous business day walks over one", async () => {
    await expectRefusal("NL", "2026-05-04", /2026-05-05 \(Liberation Day\).*The next or previous business day of 2026-05-04 depends on it/);
    await expectRefusal("NL", "2026-05-06", /2026-05-05 \(Liberation Day\).*The next or previous business day of 2026-05-06 depends on it/);
    await expect(run("NL", "2026-05-07")).resolves.toMatchObject({ previous_business_day: "2026-05-06" });
  });

  it("has a source for every decision, and a day in the table for each", () => {
    const stale: string[] = [];
    for (const d of DAY_DECISIONS) {
      expect(d.source.length, d.country).toBeGreaterThan(30);
      const { from, to } = holidayCoverage(d.country)!;
      const days = businessCalendar(d.country, Array.from({ length: to - from + 1 }, (_, i) => from + i))!.days.filter((e) => e.kinds.includes(d.kind));
      if (days.length === 0) stale.push(`${d.country} ${d.kind}`);
      for (const name of d.names ?? []) {
        if (name !== DAY_AFTER[d.country]?.name && !days.some((e) => e.name === name)) stale.push(`${d.country} ${name}`);
      }
    }
    for (const [cc, { ignore }] of Object.entries(REGION_DECISIONS)) {
      if (ignore !== "all") stale.push(...ignore.filter((r) => !holidayCoverage(cc)!.regions.includes(r)).map((r) => `${cc}-${r}`));
    }
    expect(stale).toEqual([]);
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
