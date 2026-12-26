/**
 * The bundled holiday table and its decoder. Expected dates are checked
 * against official calendars, not against the table: gov.uk/bank-holidays.json,
 * opm.gov's federal-holiday calendar and calendrier.api.gouv.fr, read 2026-12-23.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { businessCalendar, COVERAGE_NOTES, holidayCoverage, PUBLIC_HOLIDAY_COUNTRIES, PUBLIC_HOLIDAYS_AS_OF, PUBLIC_HOLIDAYS_PROVENANCE, publicHolidays, regionWeekend } from "./public-holidays.js";
import table from "./public-holidays.data.json" with { type: "json" };

const weekday = (date: string) => ![0, 6].includes(new Date(date).getUTCDay());
const dates = (cc: string, year: number, keep: (h: NonNullable<ReturnType<typeof publicHolidays>>[number]) => boolean) =>
  [...new Set(publicHolidays(cc, year)!.filter(keep).map((h) => h.date))];

describe("official calendars", () => {
  it.each([
    ["GB-ENG", 2022, ["2022-01-03", "2022-04-15", "2022-04-18", "2022-05-02", "2022-06-02", "2022-06-03", "2022-08-29", "2022-09-19", "2022-12-26", "2022-12-27"]],
    ["GB-SCT", 2026, ["2026-01-01", "2026-01-02", "2026-04-03", "2026-05-04", "2026-05-25", "2026-06-15", "2026-08-03", "2026-11-30", "2026-12-25", "2026-12-28"]],
    ["GB-SCT", 2027, ["2027-01-01", "2027-01-04", "2027-03-26", "2027-05-03", "2027-05-31", "2027-08-02", "2027-11-30", "2027-12-27", "2027-12-28"]],
    ["GB-NIR", 2026, ["2026-01-01", "2026-03-17", "2026-04-03", "2026-04-06", "2026-05-04", "2026-05-25", "2026-07-13", "2026-08-31", "2026-12-25", "2026-12-28"]],
  ])("%s %i: the weekdays off are gov.uk's", (region, year, official) => {
    expect(dates("GB", year, (h) => (h.global || h.counties!.includes(region)) && weekday(h.date))).toEqual(official);
  });

  it("US 2026: the nationwide weekdays off are OPM's federal holidays, 3 July (observed) included", () => {
    expect(dates("US", 2026, (h) => h.global && h.types.includes("Public") && weekday(h.date))).toEqual([
      "2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25",
    ]);
  });

  it("FR 2026: the nationwide days are the government's list", () => {
    expect(dates("FR", 2026, (h) => h.global)).toEqual([
      "2026-01-01", "2026-04-06", "2026-05-01", "2026-05-08", "2026-05-14", "2026-05-25", "2026-07-14", "2026-08-15", "2026-11-01", "2026-11-11", "2026-12-25",
    ]);
  });
});

describe("table and decoder", () => {
  it("holds every country in a readable record: valid dates in order, known types, regions named", () => {
    expect(PUBLIC_HOLIDAY_COUNTRIES).toHaveLength(247);
    const problems: string[] = [];
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      const { from, to } = holidayCoverage(cc)!;
      for (const year of [from, Math.min(to, Math.max(from, 2026)), to]) {
        const list = publicHolidays(cc, year)!;
        for (const h of list) {
          const valid = new Date(`${h.date}T00:00:00Z`);
          if (Number.isNaN(valid.getTime()) || valid.toISOString().slice(0, 10) !== h.date) problems.push(`${cc} ${h.date}: not a date`);
          if (!h.name || !h.localName || h.types.length === 0 || h.types.includes(undefined as never)) problems.push(`${cc} ${h.date}: incomplete`);
          if (h.global !== (h.counties === null)) problems.push(`${cc} ${h.date}: regions`);
        }
        if (list.some((h, i) => i > 0 && h.date < list[i - 1].date)) problems.push(`${cc} ${year}: order`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("has no year without a holiday: an empty list would claim a country keeps none", () => {
    const empty: string[] = [];
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) {
      const { from, to } = holidayCoverage(cc)!;
      for (let year = from; year <= to; year++) if (publicHolidays(cc, year)!.length === 0) empty.push(`${cc} ${year}`);
    }
    expect(empty).toEqual([]);
  }, 60_000);

  it("says why the list of Ukraine stops in 2022", () => {
    expect(holidayCoverage("UA")).toMatchObject({ from: 1991, to: 2022 });
    expect(COVERAGE_NOTES.UA).toContain("martial law");
  });

  it("reads one-off, moving and regional days", () => {
    const gb = publicHolidays("GB", 2022)!;
    expect(gb.find((h) => h.date === "2022-09-19")).toMatchObject({ name: "State Funeral of Queen Elizabeth II", fixed: false, global: true });
    expect(publicHolidays("GB", 2023)!.some((h) => h.date === "2023-09-19")).toBe(false);
    expect(publicHolidays("DE", 2026)!.find((h) => h.date === "2026-06-04")).toMatchObject({
      name: "Corpus Christi", localName: "Fronleichnam", types: ["Public"], fixed: false, global: false,
      counties: ["DE-Augsburg", "DE-BW", "DE-BY", "DE-HE", "DE-NW", "DE-RP", "DE-SL"],
    });
  });

  it("calls a day fixed when it keeps its date, not when a substitute day repeats", () => {
    const christmas = publicHolidays("GB", 2021)!.filter((h) => h.date.startsWith("2021-12-2"));
    expect(christmas.map((h) => [h.date, h.fixed])).toEqual([["2021-12-25", true], ["2021-12-26", true], ["2021-12-27", false], ["2021-12-28", false]]);
  });

  it("keeps the kinds of day the source knows: a new one needs a decision in the generator", () => {
    expect(table.left_out).toEqual(["school", "unofficial", "workday"]);
    const kinds = new Set<string>();
    for (const cc of PUBLIC_HOLIDAY_COUNTRIES) for (const day of businessCalendar(cc, [2024, 2025, 2026, 2027].filter((y) => y <= holidayCoverage(cc)!.to))!.days) day.kinds.forEach((k) => kinds.add(k));
    expect([...kinds].sort()).toEqual([
      "Authorities", "Bank", "Optional", "Public", "albanian", "armed_forces", "armenian", "bosnian", "catholic", "christian", "half_day", "hebrew", "hindu",
      "islamic", "optional_women", "orthodox", "roma", "sabian", "serbian", "turkish", "vlach", "yazidi",
    ]);
  });

  it("gives business-day-check the days the list tools leave out, the regions that skip a day, and the swapped weekend days", () => {
    const se = businessCalendar("SE", [2026])!;
    expect(se.days.find((d) => d.date === "2026-12-23")).toEqual({ date: "2026-12-23", name: "Day before Christmas Eve (from 2pm)", kinds: ["half_day"], regions: null });
    expect(publicHolidays("SE", 2026)!.some((h) => h.date === "2026-12-23")).toBe(false);
    expect(businessCalendar("US", [2026])!.skips.get("2026-10-12")).toContain("TX");
    expect(businessCalendar("US", [2026])!.skips.has("2026-12-25")).toBe(false);
    expect(businessCalendar("CN", [2026])!.workdays.has("2026-02-14")).toBe(true);
    expect(businessCalendar("ZZ", [2026])).toBeNull();
    expect(holidayCoverage("GB")!.regions).toEqual(["ENG", "NIR", "SCT", "WLS"]);
    expect(holidayCoverage("SE")!.regions).toEqual([]);
    expect([regionWeekend("MY", "01", "2024-12-31"), regionWeekend("MY", "01", "2025-01-01"), regionWeekend("MY", "10", "2026-01-01")]).toEqual(["56", "60", null]);
  });

  it("has no answer outside its countries and years", () => {
    expect(publicHolidays("ZZ", 2026)).toBeNull();
    expect(publicHolidays("constructor", 2026)).toBeNull();
    expect(publicHolidays("SE", 1975)).toBeNull();
    expect(publicHolidays("LK", 2028)).toBeNull();
    expect(publicHolidays("SE", 2026.5)).toBeNull();
    expect(holidayCoverage("LK")).toMatchObject({ from: 2003, to: 2027 });
  });

  it("ships the library's licence notice beside the table, and names it in provenance", () => {
    const notice = readFileSync(new URL("./public-holidays.LICENSE.txt", import.meta.url), "utf8");
    expect(notice).toContain("Copyright (c) Vacanza Team and individual contributors");
    expect(notice).toContain("Copyright (c) dr-prodigy <dr.prodigy.github@gmail.com>, 2017-2023\nCopyright (c) ryanss <ryanssdev@icloud.com>, 2014-2017\n");
    expect(notice).toContain("The above copyright notice and this permission notice shall be included in");
    expect(notice).toContain(`version ${table.version}`);
    expect(table.released).toBe(PUBLIC_HOLIDAYS_AS_OF);
    expect(PUBLIC_HOLIDAYS_PROVENANCE).toMatchObject({ license: "MIT", license_url: `https://github.com/vacanza/holidays/blob/v${table.version}/LICENSE` });
  });
});
