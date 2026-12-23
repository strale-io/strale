/**
 * The list of checked calendars against the bundled holiday table: every day of
 * every year on it, so an entry cannot be added without its official dates, nor
 * a table updated past them.
 */
import { describe, expect, it } from "vitest";
import data from "./verified-calendars.json" with { type: "json" };
import { businessCalendar, holidayCoverage, publicHolidays } from "./public-holidays.js";
import {
  checkedCountriesText, NOT_CHECKED, officialCheck, VERIFIED_CALENDARS, VERIFIED_CALENDARS_AS_OF, VERIFIED_COUNTRIES, verifiedCalendar, verifiedRegions, verifiedSummary, verifiedYears,
  type VerifiedCalendar,
} from "./verified-calendars.js";
import { readTextManifests } from "./manifest-text-sync.js";
import { judgeDay, UNCONFIRMED_WEEKEND, WEEKEND_SINCE } from "../capabilities/business-day-check.js";

const label = (c: VerifiedCalendar) => `${c.country}${c.regions ? `-${c.regions.join("/")}` : ""} ${c.from}-${c.to}`;
const datesOf = (perYear: Readonly<Record<string, string>> | undefined) =>
  Object.entries(perYear ?? {}).flatMap(([year, days]) => days.split(" ").map((d) => `${year}-${d}`));
const isWeekday = (date: string) => ![0, 6].includes(new Date(`${date}T00:00:00Z`).getUTCDay());

/** Every day on which the table's answer is not the official one. */
function differences(c: VerifiedCalendar): string[] {
  const closed = new Set(datesOf(c.closed));
  const open = new Set(datesOf(c.open_weekend));
  const regional = new Set(datesOf(c.regional));
  const wrong: string[] = [];
  for (const region of c.regions ?? [undefined]) {
    for (let year = c.from; year <= c.to; year++) {
      const calendar = businessCalendar(c.country, [year])!;
      for (let d = new Date(Date.UTC(year, 0, 1)); d.getUTCFullYear() === year; d = new Date(d.getTime() + 86_400_000)) {
        const date = d.toISOString().slice(0, 10);
        if (c.unsettled?.[date]) continue; // refused, whatever the table says
        const verdict = judgeDay(c.country, date, calendar, holidayCoverage(c.country)!.regions, region).is;
        const official = closed.has(date) || (!isWeekday(date) && !open.has(date)) ? "off" : "working";
        // Without a region, a day only some regions keep is asked about; that is never a wrong answer.
        const right = verdict === official ? !regional.has(date) : verdict === "region" && !region && !closed.has(date);
        if (!right) wrong.push(`${region ?? c.country} ${date}: official ${regional.has(date) ? "regional" : official}, table ${verdict}`);
      }
    }
  }
  return wrong;
}

describe("checked calendars", () => {
  it.each(VERIFIED_CALENDARS.map((c) => [label(c), c] as const))("%s: the table gives the official answer on every day", (_name, c) => {
    expect(differences(c)).toEqual([]);
  });

  it("notices a day the table lacks, one it has too many, and a year without dates", () => {
    const se = verifiedCalendar("SE", 2026)!;
    const only2026 = { ...se, from: 2026, to: 2026 };
    expect(differences(only2026)).toEqual([]);
    expect(differences({ ...only2026, closed: { "2026": `${se.closed["2026"]} 06-03` } })).toEqual(["SE 2026-06-03: official off, table working"]);
    expect(differences({ ...only2026, closed: { "2026": se.closed["2026"].replace("05-01 ", "") } })).toEqual(["SE 2026-05-01: official working, table off"]);
    expect(differences({ ...only2026, closed: {} }).length).toBeGreaterThan(5);
    // The countries whose missing closing days led to this list: Bangladesh Bank's circulars, and Nigeria's declared days.
    const closing = (country: string, days: string) => ({ ...only2026, country, closed: { "2026": days } });
    expect(differences(closing("BD", "03-19 05-26 05-27 05-31 07-01 10-20 10-21 12-31"))).toContain("BD 2026-03-19: official off, table working");
    expect(differences(closing("NG", "05-27 05-28"))).toContain("NG 2026-05-27: official off, table working");
  });

  it("has a source, a link and official dates for every year, and one entry per place and year", () => {
    const places = new Set<string>();
    for (const c of VERIFIED_CALENDARS) {
      expect(c.source.length, label(c)).toBeGreaterThan(15);
      expect(c.url, label(c)).toMatch(/^https?:\/\/\S+$/);
      expect(c.basis, label(c)).not.toBe("");
      const years = Array.from({ length: c.to - c.from + 1 }, (_, i) => String(c.from + i));
      expect(Object.keys(c.closed), label(c)).toEqual(years);
      for (const date of [...datesOf(c.closed), ...datesOf(c.open_weekend), ...datesOf(c.regional), ...Object.keys(c.unsettled ?? {})]) {
        expect(new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10), label(c)).toBe(date);
        expect(years, `${label(c)} ${date}`).toContain(date.slice(0, 4));
      }
      expect(datesOf(c.closed).filter((d) => !isWeekday(d) || c.unsettled?.[d]), label(c)).toEqual([]);
      for (const y of years) expect(c.closed[y].split(" ").length, `${label(c)} ${y}`).toBeGreaterThan(4);
      const regions = holidayCoverage(c.country)!.regions;
      for (const place of c.regions ?? ["*"]) {
        if (place !== "*") expect(regions, label(c)).toContain(place);
        for (const y of years) {
          expect(places.has(`${c.country} ${place} ${y}`), `${label(c)} twice`).toBe(false);
          places.add(`${c.country} ${place} ${y}`);
        }
      }
    }
  });

  it("holds no country whose weekend is not confirmed, nor a year before its weekend took effect", () => {
    for (const c of VERIFIED_CALENDARS) {
      expect(UNCONFIRMED_WEEKEND.has(c.country), c.country).toBe(false);
      expect(`${c.from}-01-01` >= (WEEKEND_SINCE[c.country] ?? ""), label(c)).toBe(true);
    }
  });

  it("is dated", () => {
    expect(data.read).toBe(VERIFIED_CALENDARS_AS_OF);
  });
});

describe("what the tools say about the list", () => {
  it("names every checked country once in the summary", () => {
    const summary = verifiedSummary();
    for (const cc of VERIFIED_COUNTRIES) expect(summary.split(/\W+/).filter((w) => w === cc), cc).toHaveLength(1);
    expect(summary).toContain("AU (only NSW, QLD, SA, WA)");
    expect(verifiedYears("SE")).toBe("2025-2028");
    expect(verifiedRegions("ES", 2027)).not.toContain("EX");
  });

  it("says that an unchecked list can be short, and that a missing date is not a working day", () => {
    expect(NOT_CHECKED).toContain("against an official list");
    for (const [cc, year] of [["BD", 2026], ["SE", 2029], ["AU", 2026]] as const) {
      const check = officialCheck(cc, year);
      expect(check).toMatchObject({ checked: false, source: null, source_url: null, checked_on: null });
      expect(check.note).toMatch(/can be shorter than the official one: a date missing from it is not in our list, which does not show that it is a working day/);
    }
    expect(officialCheck("AU", 2026).note).toContain("NSW, QLD, SA, WA");
  });

  it("names the source of a checked list, and the dates it leaves open", () => {
    expect(officialCheck("SE", 2026)).toMatchObject({ checked: true, source: expect.stringContaining("Riksbank"), checked_on: "2026-12-23", unsettled_dates: [] });
    expect(officialCheck("NL", 2027)).toMatchObject({ checked: true, unsettled_dates: ["2027-05-05"] });
    expect(officialCheck("US", 2026).note).toContain("Days kept in some regions only were not checked");
    expect(officialCheck("PL", 2026).note).not.toMatch(/regions|Listed here|missing here/);
  });

  // The Friday after Ascension is a Danish bank closing day the library lacks; Ash Wednesday an optional day Brazil's banks open on.
  it("names every weekday on which a returned list and its official one differ", () => {
    expect(officialCheck("DK", 2026).note).toContain("Closed on the official list and missing here: 2026-05-15.");
    expect(officialCheck("BR", 2026).note).toMatch(/Listed here and not on the official list: 2026-02-18,/);
    for (const c of VERIFIED_CALENDARS.filter((v) => !v.regions)) {
      for (let year = c.from; year <= c.to; year++) {
        const { note, unsettled_dates } = officialCheck(c.country, year);
        const listed = new Set(publicHolidays(c.country, year)!.filter((h) => h.global && isWeekday(h.date)).map((h) => h.date));
        const official = new Set(datesOf(c.closed).filter((d) => d.startsWith(String(year))));
        const apart = [...new Set([...listed, ...official])].filter((d) => listed.has(d) !== official.has(d) && !unsettled_dates.includes(d));
        expect(apart.filter((d) => !note.includes(d)), `${c.country} ${year}`).toEqual([]);
      }
    }
  });

  it.each(["business-day-check", "holiday-calendar", "public-holiday-lookup"])("%s: the manifest names the same countries", async (slug) => {
    const manifest = await (await readTextManifests()).find((m) => m.slug === slug)!.load();
    // Written by scripts/holidays/write-checked-countries.ts; run it after changing the list.
    expect(manifest.limitations.find((l) => l.title === "Checked countries and years")?.text).toBe(checkedCountriesText(slug));
  });

  it("shows a real check in the manifest's example answer", async () => {
    const manifest = await (await readTextManifests()).find((m) => m.slug === "public-holiday-lookup")!.load();
    const { example } = manifest.output_schema as { example?: { official_check?: unknown } };
    expect(example?.official_check).toEqual(officialCheck("SE", 2027));
  });
});
