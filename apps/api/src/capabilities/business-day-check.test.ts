/**
 * business-day-check answers from the bundled holiday table and the weekend
 * table: no request leaves the process, so a paid answer never depends on a
 * holiday source being up. Which days count, and what is refused, is pinned here.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { assertBillableOutput, outcomeFromError } from "../lib/execution-outcome.js";
import { BANK_DAYS_REFUSED, DAY_AFTER, DAY_DECISIONS, decideDay, REGION_DECISIONS } from "../lib/business-day-decisions.js";
import { businessCalendar, holidayCoverage, PUBLIC_HOLIDAY_COUNTRIES, type BusinessCalendar } from "../lib/public-holidays.js";
import { VERIFIED_COUNTRIES, verifiedRegions } from "../lib/verified-calendars.js";
import table from "../lib/public-holidays.data.json" with { type: "json" };
import { getDirectExecutor } from "./index.js";
import { isWeekend, judgeDay, UNCONFIRMED_WEEKEND, WEEKEND_SINCE } from "./business-day-check.js";

const check = getDirectExecutor("business-day-check")!;
const run = async (country_code: string, date: string, region?: string) => (await check({ date, country_code, ...(region && { region }) })).output;

/** What the table and the decisions say about a day, whether or not the country's calendar was checked. */
const judged = (cc: string, date: string, region?: string) =>
  judgeDay(cc, date, businessCalendar(cc, [Number(date.slice(0, 4))])!, holidayCoverage(cc)!.regions, region);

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
    ["NL", "2026-04-27", "King's Day"],
    ["CA", "2026-05-18", "Victoria Day"],
    ["CA", "2026-10-12", "Thanksgiving Day"],
    ["BR", "2026-02-17", "Carnival"],
    ["BR", "2027-05-27", "Corpus Christi"],
    ["DK", "2026-06-05", "Constitution Day"],
    ["US", "2026-10-12", "Columbus Day"],
    ["PL", "2027-12-24", "Christmas Eve"],
  ])("%s %s is not a business day: %s, in the whole country", async (cc, date, name) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: false, reason: `public_holiday: ${name}` });
  });

  it("walks over a long holiday and across a year's end", async () => {
    expect(await run("HK", "2026-04-02")).toMatchObject({ is_business_day: true, next_business_day: "2026-04-08" });
    expect(await run("CN", "2026-12-31")).toMatchObject({ is_business_day: true, next_business_day: "2027-01-04" });
    expect(await run("DK", "2026-04-01")).toMatchObject({ is_business_day: true, next_business_day: "2026-04-07" });
  });
});

describe("weekend days made into working days", () => {
  it.each([
    ["CN", "2026-02-14"], ["CN", "2026-10-10"], ["CN", "2027-01-31"],
  ])("%s %s is a business day", async (cc, date) => {
    expect(await run(cc, date)).toMatchObject({ is_business_day: true, reason: null });
  });

  it("is judged so for every such day in the table, and answered so in China, also as the next and previous business day", async () => {
    let seen = 0;
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      if (UNCONFIRMED_WEEKEND.has(cc)) continue;
      for (const date of businessCalendar(cc, [])!.workdays) {
        if (date < "2024") continue;
        const day = Date.parse(date);
        const at = (n: number) => new Date(day + n * 86_400_000).toISOString().slice(0, 10);
        expect(judged(cc, date), `${cc} ${date}`).toEqual({ is: "working" });
        expect(isWeekend(new Date(day), cc), `${cc} ${date} is a weekend day`).toBe(true);
        if (cc === "CN" && date > "2026-01-05") {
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
    ["DE", "2026-06-04", "Corpus Christi"], // six of sixteen states
    ["GB", "2026-08-03", "Summer Bank Holiday"],
    ["FR", "2029-12-26", "Saint Stephen's Day"],
    ["ES", "2026-04-02", "Maundy Thursday"],
    ["NZ", "2026-01-26", "Auckland Anniversary Day"],
  ])("%s %s is refused without a region, and names %s", async (cc, date, name) => {
    await expectRefusal(cc, date, new RegExp(`^'region' must be sent for ${cc}: ${date} \\(${name}\\).* Regions checked for that year, the only ones answered: `));
  });

  it("refuses the day before too, whose next business day depends on the region", async () => {
    await expectRefusal("DE", "2026-06-03", /^'region' must be sent for DE: 2026-06-04 \(Corpus Christi\).*The next or previous business day of 2026-06-03 depends on it/);
    expect(await run("DE", "2026-06-03", "BE")).toMatchObject({ is_business_day: true, next_business_day: "2026-06-04" });
    expect(await run("DE", "2026-06-03", "BY")).toMatchObject({ is_business_day: true, next_business_day: "2026-06-05" });
  });

  it.each([
    ["DE", "BW", "2026-06-04", false], ["DE", "BY", "2026-06-04", false], ["DE", "HE", "2026-06-04", false], ["DE", "BE", "2026-06-04", true],
    ["DE", "BE", "2027-03-08", false], ["DE", "HE", "2027-03-08", true],
    ["GB", "SCT", "2026-05-04", false], ["GB", "ENG", "2026-08-03", true],
    ["FR", "57", "2029-12-26", false], ["AU", "WA", "2026-03-02", false], ["AU", "NSW", "2026-03-02", true],
    ["ES", "CT", "2026-04-02", true], ["ES", "AN", "2026-04-02", false],
  ])("%s-%s %s: business day %s", async (cc, region, date, expected) => {
    expect(await run(cc, date, region)).toMatchObject({ region, is_business_day: expected });
  });

  it("answers without a region only what every checked region answers", async () => {
    const wrong: string[] = [];
    let answered = 0;
    for (const cc of VERIFIED_COUNTRIES) {
      const ignore = REGION_DECISIONS[cc]?.ignore ?? [];
      const calendar = businessCalendar(cc, [2026, 2027])!;
      const dates = new Set([...calendar.days.filter((d) => d.regions).map((d) => d.date), ...calendar.skips.keys(), "2026-06-05", "2026-06-07"]);
      for (const date of ignore === "all" ? [] : dates) {
        const country = await run(cc, date).catch(() => null);
        if (!country) continue;
        for (const region of verifiedRegions(cc, Number(date.slice(0, 4))).filter((r) => !ignore.includes(r))) {
          const own = await run(cc, date, region).catch((e: Error) => e.message);
          answered++;
          if (typeof own === "string" ? !/a year we have checked|settled/.test(own) : own.is_business_day !== country.is_business_day || own.next_business_day !== country.next_business_day || own.previous_business_day !== country.previous_business_day) {
            wrong.push(`${cc}-${region} ${date}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(answered).toBeGreaterThan(50);
  }, 60_000);

  it("reads the region with or without the country, in any case", async () => {
    for (const region of ["BY", "by", "DE-BY", "de-by"]) expect(await run("DE", "2026-06-04", region)).toMatchObject({ region: "BY" });
    expect(await run("DE", "2026-06-02", "BE")).not.toHaveProperty("region", undefined);
    expect(await run("SE", "2026-06-03")).not.toHaveProperty("region");
  });

  it("refuses a region it has no calendar for", async () => {
    for (const region of ["XX", "NW"]) {
      await expectRefusal("DE", "2026-06-02", /^'region' must be a region of DE whose calendar we have checked against an official list\. Checked regions: BE 2026-2027, /, region);
    }
    for (const [cc, region] of [["US", "TX"], ["IT", "RM"], ["CA", "ON"]]) {
      await expectRefusal(cc, "2026-06-10", new RegExp(`^'region' must be left out for ${cc}: we have not checked`), region);
    }
    await expectRefusal("AU", "2026-06-03", /^'region' must be sent for AU: .* Checked regions: NSW 2026-2027, .*, WA 2026-2027\. Checked cities and council areas: Queensland: Brisbane, .*; New South Wales: Central Coast NSW, .*Wollongong\.$/);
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

  it("holds for every nationwide weekday of 2024 to 2027, in every country of the table", () => {
    const wrong: string[] = [];
    let refused = 0;
    let decided = 0;
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      const calendar = businessCalendar(cc, YEARS)!;
      const { regions } = holidayCoverage(cc)!;
      const nationwide = calendar.days.filter((d) => d.regions === null);
      const off = new Set(nationwide.filter((d) => d.kinds.includes("Public")).map((d) => d.date));
      for (const e of nationwide) {
        if (off.has(e.date) || isWeekend(new Date(e.date), cc)) continue;
        const same = nationwide.filter((d) => d.date === e.date);
        const verdict = judgeDay(cc, e.date, calendar, regions).is;
        if (same.every((d) => settled(cc, d))) {
          decided++;
          const expected = same.some((d) => decideDay(cc, d)) ? "off" : "working";
          if (verdict !== expected && verdict !== "region") wrong.push(`${cc} ${e.date} ${e.name}: decided ${expected}`);
        } else {
          refused++;
          if (verdict === "working") wrong.push(`${cc} ${e.date} ${e.name}: a business day without a decision`);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(refused).toBeGreaterThan(200);
    expect(decided).toBeGreaterThan(200);
  }, 60_000);

  it("has a written line for every country with days off for banks only, and never counts one without a decision", () => {
    const missing: string[] = [];
    const seen = new Set<string>();
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      const bankOnly = businessCalendar(cc, YEARS)!.days.filter((d) => d.kinds.includes("Bank") && !d.kinds.includes("Public"));
      if (bankOnly.length === 0) continue;
      seen.add(cc);
      const rows = DAY_DECISIONS.filter((d) => d.country === cc && d.kind === "Bank").length;
      if (rows === 0 && !BANK_DAYS_REFUSED[cc]) missing.push(cc);
      if (BANK_DAYS_REFUSED[cc]) expect(bankOnly.map((d) => decideDay(cc, d)).filter((d) => d === true), cc).toEqual([]);
    }
    expect(missing).toEqual([]);
    expect(Object.keys(BANK_DAYS_REFUSED).filter((cc) => !seen.has(cc))).toEqual([]);
    expect(judged("UY", "2026-03-30")).toMatchObject({ is: "doubt" }); // Tourism Week, on which the state bank opens
    expect(judged("JP", "2026-12-31")).toEqual({ is: "off", reason: "public_holiday: Bank Holiday" });
  });

  it("refuses a kind of day nobody has decided, and answers it once somebody has", () => {
    const calendar = (kinds: string[]) => ({ days: [{ date: "2026-06-03", name: "New Day", kinds, regions: null }], skips: new Map(), workdays: new Set<string>() });
    for (const kind of ["Bank", "Optional", "Authorities", "armed_forces", "half_day", "a category of a later version"]) {
      expect(judgeDay("GB", "2026-06-03", calendar([kind]), [])).toEqual({ is: "doubt", day: "New Day" });
    }
    // Decisions that name their days do not cover a new one of the same kind.
    expect(judgeDay("US", "2026-06-03", calendar(["Authorities"]), [])).toEqual({ is: "doubt", day: "New Day" });
    expect(judgeDay("SE", "2026-06-03", calendar(["Optional"]), [])).toEqual({ is: "working" });
  });

  it.each([
    ["MA", "2026-01-01", "New Year's Day"], ["PT", "2026-02-17", "Carnival"], ["AE", "2026-05-25", "Eid al-Adha Holiday"], ["BE", "2026-04-03", "Good Friday"],
    ["BR", "2020-12-31", "New Year's Eve"], ["DK", "2025-06-05", "Constitution Day"], ["ID", "2025-08-18", "Independence Day Joint Holiday"], // before the date the source speaks for
  ])("%s %s is in doubt, and names %s", (cc, date, day) => {
    expect(judged(cc, date)).toEqual({ is: "doubt", day });
  });

  it.each([
    ["NL", "2026-05-05", "no law makes it a day off"], ["PT", "2026-02-17", "Carnival is optional"], ["AT", "2026-04-03", "not on the public holiday list"],
    ["IT", "2026-06-29", "patron saint's day of Rome"],
    ["NL", "2026-04-03", "no law makes it a day off"], ["NL", "2027-03-26", "no law makes it a day off"],
    ["CA", "2026-04-06", "Easter Monday is on the Canada Revenue Agency's list"], ["CA", "2027-03-29", "Easter Monday is on"],
    ["FR", "2026-04-03", "only in some municipalities of Alsace and Moselle"],
    ["MO", "2026-12-25", "private employers need not give"], ["MO", "2026-04-07", "public employees only"], ["MO", "2026-12-31", "an afternoon off for public employees"],
    ["IS", "2026-12-24", "on the European Medicines Agency's list, but a day off only from 1 pm"], ["IS", "2027-12-31", "on the European Medicines Agency's list"],
    ["CY", "2026-12-24", "on the European Medicines Agency's list, but only an optional day off"], ["CY", "2027-12-24", "on the European Medicines Agency's list"],
    ["IE", "2026-04-03", "on the European Medicines Agency's list, but not on the Official Journal's"], ["IE", "2027-03-26", "days that are not public holidays"],
    // Public offices closed and banks open, or the other way round.
    ["US", "2021-06-18", "Juneteenth falls on the Saturday"], ["US", "2021-12-24", "Christmas Day falls"], ["US", "2021-12-31", "New Year's Day falls"], ["US", "2023-11-10", "Veterans Day falls"],
    ["US", "2026-07-03", "Independence Day falls on the Saturday after it: federal offices are closed on this Friday and the Federal Reserve Banks are open"],
    ["US", "2027-06-18", "Reserve Banks are open"], ["US", "2027-12-24", "Reserve Banks are open"], ["US", "2027-12-31", "Reserve Banks are open"], ["US", "2028-11-10", "Reserve Banks are open"],
    ["US", "2024-12-24", "by executive order"], ["US", "2025-01-09", "by executive order"], ["US", "2025-12-24", "by executive order"], ["US", "2025-12-26", "by executive order"], ["US", "2026-12-24", "by executive order"],
    ["JP", "2026-12-29", "national government offices are closed"], ["JP", "2027-12-30", "national government offices are closed"],
    ["DK", "2026-05-15", "central bank's list of bank closing days, but not on"], ["DK", "2027-12-31", "central bank's list of bank closing days, but not on"],
    ["BR", "2026-04-20", "federal government offices by order of the ministry, on which banks are open"], ["BR", "2026-10-28", "Public Servant's Day"],
    ["PL", "2026-08-14", "civil service"], ["RO", "2027-05-31", "public employees by government decision"],
    ["DE", "2026-12-24", "banks are closed"], ["ES", "2026-12-31", "national government offices are closed"],
  ])("%s %s is refused, and says why: %s", async (cc, date, why) => {
    await expectRefusal(cc, date, new RegExp(`^'date' must be a day whose answer is settled for ${cc}: ${date} \\(.*${why}.*a day off for some and a working day for others`));
  });

  // A day off in part of the region: other districts have another day, or none.
  it.each([
    ["AU", "WA", "2026-08-03", "in Karratha and Port Hedland only"], ["AU", "WA", "2026-09-28", "except in Karratha and Port Hedland"],
    ["AU", "WA", "2027-09-27", "not announced yet"], ["AU", "WA", "2027-08-02", "may become the King's Birthday"], ["AU", "WA", "2027-08-09", "may become the King's Birthday"],
    ["AU", "NSW", "2026-11-03", "in one district only, for part of the day"], ["AU", "NSW", "2027-05-12", "in one district only"],
    ["AU", "QLD", "2026-07-06", "a show holiday"], ["AU", "QLD", "2026-08-12", "the Brisbane area only"],
    ["NZ", "CAN", "2026-09-28", "South Canterbury only \\(region 'South Canterbury'\\)"], ["NZ", "CAN", "2027-09-27", "South Canterbury only"],
    ["NZ", "CAN", "2026-11-13", "which South Canterbury keeps in September instead"], ["NZ", "CAN", "2027-11-12", "which South Canterbury keeps in September instead"],
    ["NZ", "CAN", "2026-11-02", "also kept in the Kaikōura district"], ["NZ", "CAN", "2027-11-01", "also kept in the Kaikōura district"],
    ["NZ", "WTC", "2026-02-02", "also kept in the Buller district"], ["NZ", "WTC", "2027-02-01", "also kept in the Buller district"],
    ["GB", "SCT", "2026-08-03", "in Scotland and not in England"], ["GB", "SCT", "2026-04-06", "in England and not in Scotland"],
    ["DE", "BE", "2027-12-31", "banks are closed"], ["ES", "MD", "2026-12-24", "national government offices are closed"],
    ["NZ", "OTA", "2026-03-23", "employment agreement or on custom"], ["NZ", "WTC", "2027-11-29", "varies in the rest of the region"],
    ["FR", "57", "2027-03-26", "only in municipalities with a Protestant or shared church"],
  ])("%s-%s %s is refused, and says why: %s", async (cc, region, date, why) => {
    await expectRefusal(cc, date, new RegExp(`settled for ${cc}-${region}: ${date} \\(.*${why}`), region);
  });

  it("refuses a date whose next or previous business day walks over one", async () => {
    await expectRefusal("NL", "2026-05-04", /: 2026-05-05 \(.*The next or previous business day of 2026-05-04 depends on it/);
    await expectRefusal("NL", "2026-05-06", /: 2026-05-05 \(.*The next or previous business day of 2026-05-06 depends on it/);
    await expect(run("NL", "2026-05-07")).resolves.toMatchObject({ previous_business_day: "2026-05-06" });
    await expectRefusal("US", "2026-07-02", /: 2026-07-03 \(.*The next or previous business day of 2026-07-02 depends on it/);
    await expectRefusal("US", "2026-07-06", /: 2026-07-03 \(.*The next or previous business day of 2026-07-06 depends on it/);
    // A holiday on a Sunday is kept on the Monday by offices and Reserve Banks alike.
    await expect(run("US", "2027-07-05")).resolves.toMatchObject({ is_business_day: false, next_business_day: "2027-07-06", previous_business_day: "2027-07-02" });
    await expect(run("NZ", "2026-09-28", "South Canterbury")).resolves.toMatchObject({ is_business_day: false });
    await expect(run("NZ", "2026-11-13", "South Canterbury")).resolves.toMatchObject({ is_business_day: true });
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

// The state's list gives each district its own show day, and the holiday table has only Brisbane's, for the whole state.
describe("one district of a state whose districts differ", () => {
  it.each([
    ["Brisbane", "2026-08-12", "Royal Queensland Show"], ["Brisbane", "2027-08-11", "Royal Queensland Show"],
    ["Moreton Bay", "2026-08-10", "Royal Queensland Show"], ["Logan", "2027-08-09", "Royal Queensland Show"], ["Redland", "2026-08-10", "Royal Queensland Show"],
    ["Gold Coast", "2026-08-28", "Gold Coast Show"], ["Gold Coast", "2027-08-27", "Gold Coast Show"],
    ["Ipswich", "2026-05-15", "Ipswich Annual Show"], ["Townsville", "2027-07-05", "Townsville Annual Show"], ["Cairns", "2026-07-17", "Cairns Annual Show"],
    ["Brisbane", "2026-05-04", "Labour Day"], ["Sydney", "2026-06-08", "King's Birthday"], ["Newcastle", "2027-10-04", "Labour Day"],
  ])("%s %s is a day off: %s", async (region, date, name) => {
    expect(await run("AU", date, region)).toMatchObject({ region, is_business_day: false, reason: `public_holiday: ${name}` });
  });

  it.each([
    ["Brisbane", "2026-08-10"], ["Brisbane", "2026-08-28"], ["Brisbane", "2026-05-15"], ["Gold Coast", "2026-08-12"], ["Logan", "2026-08-12"],
    ["Cairns", "2027-07-05"], ["Townsville", "2026-07-17"], ["Ipswich", "2027-08-09"], ["Sydney", "2026-11-03"], ["Sydney", "2027-05-12"], ["Wollongong", "2026-02-13"],
    ["Central Coast NSW", "2026-05-15"], ["Newcastle", "2027-05-14"],
  ])("%s %s is a business day: another district's holiday", async (region, date) => {
    expect(await run("AU", date, region)).toMatchObject({ region, is_business_day: true, reason: null });
  });

  it("walks by the district's own days, and says which area and list it used", async () => {
    expect(await run("AU", "2026-08-11", "brisbane")).toMatchObject({ region: "Brisbane", next_business_day: "2026-08-13", previous_business_day: "2026-08-10" });
    expect(await run("AU", "2026-08-11", "AU-Logan")).toMatchObject({ region: "Logan", next_business_day: "2026-08-12", previous_business_day: "2026-08-07" });
    const { provenance } = await check({ country_code: "AU", date: "2026-08-11", region: "Brisbane" });
    expect(provenance).toMatchObject({ source_note: expect.stringMatching(/^Calendar of AU-Brisbane for 2026 .*qld\.gov\.au\/recreation\/travel\/holidays\/show\).*"City of Brisbane"/) });
  });

  it("still refuses the state, and names the districts that settle the day", async () => {
    await expectRefusal("AU", "2026-08-12", /^'date' must be a day whose answer is settled for AU-QLD: .* Settled for these cities and council areas, each sent as 'region': Queensland: Brisbane, Cairns, .*Townsville\.$/, "QLD");
    await expectRefusal("AU", "2026-08-11", /settled for AU-QLD: 2026-08-12 .*The next or previous business day of 2026-08-11 depends on it\. Settled for these/, "QLD");
    await expectRefusal("AU", "2026-11-03", /settled for AU-NSW: .* each sent as 'region': New South Wales: Central Coast NSW, Newcastle, Sydney, Wollongong\.$/, "NSW");
    await expectRefusal("AU", "2026-08-12", /^'region' must be sent for AU: /);
  });

  // A name is matched whole: another place that starts or ends the same way must not get this one's answer.
  it.each([
    "Brisbane City", "Newcastle upon Tyne", "Central Coast Tasmania", "Central Coast TAS", "Central", "Sydney NSW", "North Sydney", "Bris", "Newcastle, Central Coast NSW",
  ])("refuses %s, which is not the name of an area on the list", async (region) => {
    await expectRefusal("AU", "2026-06-03", /^'region' must be a region of AU whose calendar we have checked .* New South Wales: Central Coast NSW, Newcastle, Sydney, Wollongong\.$/, region);
  });

  it("asks which Central Coast is meant, since Tasmania has one too", async () => {
    for (const region of ["Central Coast", "central coast", "AU-Central Coast"]) {
      const err = await run("AU", "2026-06-03", region).then(() => undefined, (e: unknown) => e as { details?: object });
      expect(err?.details).toMatchObject({ field: "region", fix: "Send 'region' as Central Coast NSW for the council area in New South Wales." });
      await expectRefusal("AU", "2026-06-03", /^'region' must be Central Coast NSW .*: Tasmania has a council called Central Coast too/, region);
    }
    expect(await run("AU", "2026-06-03", "central coast nsw")).toMatchObject({ region: "Central Coast NSW", is_business_day: true });
  });

  it.each([
    ["GB", "Newcastle"], ["GB", "Ipswich"], ["NZ", "Brisbane"], ["DE", "Sydney"],
  ])("does not take an Australian area for another country: %s %s", async (cc, region) => {
    await expectRefusal(cc, "2026-06-03", new RegExp(`^'region' must be a region of ${cc} whose calendar we have checked`), region);
  });

  it("refuses in a district what no list of districts settles, and a district it has not checked", async () => {
    await expectRefusal("AU", "2026-12-24", /settled for AU-Brisbane: 2026-12-24 \(a public holiday in the evening only\) is a day off for some and a working day for others\.$/, "Brisbane");
    await expectRefusal("AU", "2026-12-24", /settled for AU-QLD: 2026-12-24 .* for others\.$/, "QLD");
    await expectRefusal("AU", "2026-08-03", /settled for AU-Sydney: 2026-08-03 \(a holiday for banks only\)/, "Sydney");
    // Two show days in one council area, so no single answer.
    for (const region of ["Sunshine Coast", "Toowoomba", "Bundaberg"]) await expectRefusal("AU", "2026-06-03", /^'region' must be a region of AU whose calendar we have checked/, region);
    await expectRefusal("AU", "2028-01-05", /^'date' must be in a year we have checked for AU-Brisbane/, "Brisbane");
  });
});

describe("business-day-check refusals: unbilled, not counted against the tool", () => {
  const NOT = "we have not checked this country's calendar for that year against an official list";

  // Reported with closing days the table lacks: 19 March (BD), 27 May (NG), 23 March (QA).
  it.each([
    ["ZZ", "2026-12-25"], ["BD", "2026-03-19"], ["BD", "2027-05-20"], ["NG", "2026-05-27"], ["QA", "2026-03-23"], ["UY", "2026-03-30"],
    ["AE", "2026-06-05"], ["IN", "2026-06-05"], ["CH", "2026-06-05"], ["HU", "2026-06-05"], ["UA", "2021-08-24"],
  ])("refuses %s (%s), whose calendar was not checked, and lists what was", async (cc, date) => {
    await expectRefusal(cc, date, new RegExp(`^'country_code' must be a country whose calendar we have checked, and for '${cc}' ${NOT}\\. Checked: AT, .*SE 2025-2028`));
  });

  // The last answered and the first refused date at each end: a walk may not enter a year that was not checked.
  it.each([
    ["SE", "2025-01-02", "2025-01-03"], ["SE", "2028-12-29", "2028-12-28"], ["GB", "2029-12-31", "2029-12-28"], ["GR", "2026-01-02", "2026-01-05"],
    ["PL", "2026-01-01", "2026-01-05"], ["PL", "2027-12-31", "2027-12-30"], ["PL", "2025-06-03", "2026-06-03"], ["PL", "2028-06-06", "2027-06-03"],
  ])("%s: refuses %s and answers %s", async (cc, refused, answered) => {
    await expectRefusal(cc, refused, new RegExp(`^'date' must be in a year we have checked for ${cc}, and for \\d{4} ${NOT}\\..*Checked years: \\d{4}`));
    await expect(run(cc, answered)).resolves.toMatchObject({ date: answered });
  });

  it("names the official list its answer was compared with", async () => {
    const { provenance } = await check({ country_code: "AU", date: "2026-06-03", region: "WA" });
    expect(provenance).toMatchObject({ license: "MIT", source_note: expect.stringMatching(/^Calendar of AU-WA for 2026 compared on 2026-12-23 with the official list of public holidays: .*wa\.gov\.au.*In 2027 some regional areas/) });
    const at = async (country_code: string, date: string) => (await check({ country_code, date })).provenance.source_note;
    // The page printed is the one for the year asked about, and the notes say what the dates leave out.
    expect(await at("PL", "2026-06-03")).toContain("ctis-year-2026_en.pdf");
    expect(await at("PL", "2027-06-03")).toContain("ctis-2027_en.pdf");
    expect(await at("ES", "2026-07-08")).toContain("Each municipality has up to two local holidays a year, which are not included.");
    expect(await at("HK", "2026-06-03")).toContain("Employers must give only the statutory holidays");
  });

  it("refuses a region outside its own checked years", async () => {
    await expectRefusal("ES", "2027-06-01", /^'date' must be in a year we have checked for ES-EX, and for 2027 .*Checked years: 2026\./, "EX");
    await expect(run("ES", "2026-06-02", "EX")).resolves.toMatchObject({ is_business_day: true });
  });

  it.each([["AE", "2026-06-05", false], ["AE", "2026-06-06", true], ["SA", "2026-06-05", true], ["SA", "2026-06-07", false], ["DZ", "2026-06-05", true], ["MR", "2026-06-05", false]])(
    "%s %s is a weekend day: %s, by the weekend in force", (cc, date, weekend) => {
      expect(isWeekend(new Date(date), cc)).toBe(weekend);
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
