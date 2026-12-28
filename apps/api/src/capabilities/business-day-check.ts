import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { DAY_AFTER, decideDay, REGION_DECISIONS } from "../lib/business-day-decisions.js";
import {
  businessCalendar, holidayCoverage, PUBLIC_HOLIDAYS_PROVENANCE, regionWeekend, type BusinessCalendar, type CalendarDay,
} from "../lib/public-holidays.js";
import {
  districtDay, districtsByState, NOT_CHECKED, sourceUrl, VERIFIED_CALENDARS_AS_OF, verifiedCalendar, verifiedDistricts, verifiedRegions, verifiedSummary, verifiedYears,
  type VerifiedCalendar,
} from "../lib/verified-calendars.js";

// Weekend days per country. Every country not listed here is treated as a
// Saturday-Sunday weekend. Checked on 2026-11-06; update when a country
// changes its working week and move this date. Public holidays are not held
// here: they come from the bundled table (lib/public-holidays.ts).
export const WEEKEND_TABLE_AS_OF = "2026-11-06";

// Countries with a Friday-Saturday weekend, each with the source it was
// checked against. A row confirmed only by general press coverage, or not at
// all, is marked unverified; its value is kept, not guessed at.
export const FRI_SAT_WEEKEND: ReadonlySet<string> = new Set([
  "AF", // unverified as of 2026-11-06: reports conflict (Fri-Sat vs Thu-Fri); no official source found
  "DZ", // 2009 government decree moving the weekend to Fri-Sat, as reported by Gulf News (gulfnews.com/world/mena/algeria-government-issues-decree-shifting-weekend-days-1.502315); decree text not reached
  "BH", // Central Bank of Bahrain contact page: working hours Sunday to Thursday (cbb.gov.bh/?p=1105, read through a search index; direct fetch refused)
  "BD", // Bangladesh Bank schedules: weekly holiday Friday and Saturday, as reported by Prothom Alo and The Financial Express (2023-2026)
  "EG", // unverified as of 2026-11-06 against an official source; press: The National, "When is the weekend in the Arab world", 2021-12-07
  "IQ", // unverified as of 2026-11-06 against an official source; press: The National, 2021-12-07
  "JO", // unverified as of 2026-11-06 against an official source; press: The National, 2021-12-07
  "KW", // Central Bank of Kuwait notice of 2025-02-16: closed Tue-Thu 25-27 Feb, resumes Sunday 2 March (cbk.gov.kw)
  "LY", // unverified as of 2026-11-06 against an official source; press: The National, 2021-12-07
  "MV", // unverified as of 2026-11-06 against an official source; press reports Fri-Sat (Maldives Immigration Saturday-service notice)
  "OM", // Council of Ministers statement: Fri-Sat from 1 May 2013 for public and private sectors, as reported by Gulf News (2013)
  "QA", // Qatar Central Bank: Thursday 1 January 2026 a holiday, work resumes Sunday, as reported by The Peninsula (2025-12-29)
  "SA", // SAMA Rulebook, Working Hours of Banks' Remittance Centers: business days Sunday to Thursday, Friday off, Saturday optional (rulebook.sama.gov.sa)
  "SD", // unverified as of 2026-11-06: no official or press source found; refused below
  "SY", // unverified as of 2026-11-06: no official or press source found; refused below
  "YE", // unverified as of 2026-11-06: no official or press source found; refused below
]);
// The United Arab Emirates (AE) moved from Fri-Sat to Sat-Sun on 1 January
// 2022: UAE Government Media Office announcement of 2021-12-07, reported by
// The National (thenationalnews.com/uae/government/2021/12/07/breaking-uae-makes-major-changes-to-working-week).
// The federal government works a half day on Friday, so Friday is a business day.

// Countries with a Friday-only weekend.
export const FRI_ONLY_OFF: ReadonlySet<string> = new Set([
  "IR", // unverified as of 2026-11-06: Friday-only for government; a 2024 Fri-Sat bill was rejected by the Guardian Council and a 2025 Thu-Fri bill's status is unknown
]);

/**
 * Whether a date falls on the weekend the tables above give its country, or on
 * the region's own weekend where the holiday table holds one (Kedah, Kelantan
 * and Terengganu in Malaysia, and Johor until 2024: Friday and Saturday).
 */
export function isWeekend(date: Date, countryCode: string, region: string | null = null): boolean {
  const day = date.getUTCDay(); // 0=Sun, 6=Sat; UTC, because dates are parsed as UTC midnight
  const own = region && regionWeekend(countryCode, region, formatDate(date));
  if (own) return own.includes(String(day));
  if (FRI_SAT_WEEKEND.has(countryCode)) return day === 5 || day === 6;
  if (FRI_ONLY_OFF.has(countryCode)) return day === 5;
  return day === 0 || day === 6; // Standard Sat-Sun
}

/**
 * Countries the holiday table covers but whose working week no source here
 * confirms. A wrong weekend makes a wrong answer, so none of them may be added
 * to lib/verified-calendars.json before a source is found (tested there).
 */
export const UNCONFIRMED_WEEKEND: ReadonlySet<string> = new Set([
  "AF", "IR", "JO", "MV", "SD", "SY", "YE", // see the unverified rows above
  "BN", // Friday and Sunday, which the tables above cannot state
  "KP", // not published
  "IL", "NP", "PS", // no row and no source read
  "DJ", // Friday-Saturday in the holiday library; no source found 2026-12-23
  "SO", // Saturday-Sunday in the holiday library; no source found 2026-12-23
  "CD", "NE", "TK", // the holiday library says Sunday only; no source for either weekend could be read 2026-12-23
]);

/**
 * First date the weekend above applies in countries that changed it; no earlier
 * year may be added to lib/verified-calendars.json (tested there). A source
 * that gives only a month or a year is rounded up.
 */
export const WEEKEND_SINCE: Readonly<Record<string, string>> = {
  AE: "2022-01-01", // see the note on the UAE above
  BD: "2005-09-09", // Saturday added to Friday, as reported by The Daily Star (2005-09-06)
  BH: "2006-09-01", // from Thu-Fri, as reported by Dawn/AFP
  DZ: "2009-08-14", // from Thu-Fri, as reported by Gulf News and The Media Line (2009)
  HK: "2006-09-04", // five-day clearing week of the Hong Kong Association of Banks; government offices from 1 July 2006
  IQ: "2005-03-01", // Saturday added to Friday in late February 2005, as reported by Al Jazeera (2005-02-28)
  KW: "2007-09-01", // cabinet decision for government offices, as reported by Asharq Al-Awsat (2007-05-27)
  LY: "2007-01-01", // Saturday added to Friday in 2006, as reported by The National (2021-12-07)
  MR: "2014-10-01", // from Fri-Sat to Sat-Sun, as reported by Financial Afrik (2014-09-12)
  OM: "2013-05-01", // see the OM row above
  QA: "2003-08-01", // as reported by Arab News (2003-07-21)
  SA: "2013-06-29", // royal order of 2013-06-23, as reported by Crowell & Moring and Arab News
  TW: "2001-01-01", // two-day weekend for all government bodies, as described in a study at koreascience.kr (JAKO200217033967408)
};

function formatDate(d: Date): string {
  return d.toISOString().split("T")[0];
}

function addDays(d: Date, n: number): Date {
  const result = new Date(d);
  result.setUTCDate(result.getUTCDate() + n);
  return result;
}

/** Days searched either side of the date for the next and previous business day. */
const SEARCH_DAYS = 15;

/** What the calendar says about one date. "region" and "doubt" are refused. */
export type DayVerdict =
  | { is: "off"; reason: string }
  | { is: "working" }
  | { is: "region"; day: string } // regions differ and none was sent
  | { is: "doubt"; day: string }; // off for some, not for others, and no written decision

/**
 * Judges one date, in one region or, when none is given, in all of them: the
 * answer for a country is the answer every one of its regions gives, unless
 * REGION_DECISIONS says otherwise.
 */
export function judgeDay(countryCode: string, date: string, calendar: BusinessCalendar, regions: readonly string[], region?: string): DayVerdict {
  const decision = REGION_DECISIONS[countryCode];
  const entries: CalendarDay[] = calendar.days.filter((d) => d.date === date);
  const extra = DAY_AFTER[countryCode];
  if (extra && calendar.days.some((d) => d.name === extra.after && formatDate(addDays(new Date(`${d.date}T00:00:00Z`), 1)) === date)) {
    entries.push({ date, name: extra.name, kinds: ["Optional"], regions: null });
  }
  const skipping = decision?.nationalEverywhere ? [] : (calendar.skips.get(date) ?? []);

  const judge = (code: string | null): DayVerdict => {
    if (!calendar.workdays.has(date) && isWeekend(new Date(`${date}T00:00:00Z`), countryCode, code)) return { is: "off", reason: "weekend" };
    const held = entries
      .filter((e) => (e.regions === null ? true : code !== null && e.regions.includes(code)))
      .sort((a, b) => Number(b.regions === null) - Number(a.regions === null))
      .map((e) => ({ name: e.name, counted: e.kinds.includes("Public") || e.kinds.includes("Bank"), nationwide: e.regions === null, off: decideDay(countryCode, e) }))
      .filter((e) => !(e.counted && e.nationwide && code !== null && skipping.includes(code)));
    const off = held.find((e) => e.off);
    if (off) return { is: "off", reason: `public_holiday: ${off.name}` };
    const open = held.find((e) => e.off === undefined);
    return open ? { is: "doubt", day: open.name } : { is: "working" };
  };

  const ignored = decision?.ignore ?? [];
  const asked = region ? [region] : ignored === "all" ? [] : regions.filter((r) => !ignored.includes(r));
  if (asked.length === 0) return judge(null);
  const verdicts = asked.map(judge);
  if (verdicts.every((v) => v.is === verdicts[0].is)) {
    // The regions can call the day by different names: report the most common one.
    const label = (v: DayVerdict) => (v.is === "off" ? v.reason : v.is === "working" ? "" : v.day);
    const count = (v: DayVerdict) => verdicts.filter((w) => label(w) === label(v)).length;
    return verdicts.reduce((a, b) => (count(b) > count(a) ? b : a));
  }
  const some = verdicts.find((v) => v.is === "off") ?? verdicts.find((v) => v.is === "doubt")!;
  return { is: "region", day: some.is === "off" ? some.reason.replace("public_holiday: ", "") : (some as { day: string }).day };
}

/** Judges one settled date by a checked entry: a district's own days come from its list, every other day from the table. */
export function judgeListed(entry: VerifiedCalendar, date: string, calendar: BusinessCalendar, regions: readonly string[], region?: string): DayVerdict {
  const own = districtDay(entry, date);
  if (own === "working") return { is: "working" };
  if (own) return { is: "off", reason: `public_holiday: ${own}` };
  return judgeDay(entry.country, date, calendar, regions, entry.state ?? region);
}

registerCapability("business-day-check", async (input: CapabilityInput) => {
  const dateStr = ((input.date as string) ?? (input.task as string) ?? "").trim();
  if (!dateStr) {
    throw inputRefusal("'date' is required (YYYY-MM-DD format).", "date", "Send 'date' as a date in YYYY-MM-DD format.");
  }

  const countryCode = ((input.country_code as string) ?? (input.country as string) ?? "").trim().toUpperCase();
  if (!countryCode) {
    throw inputRefusal("'country_code' is required (ISO 2-letter code).", "country_code", "Send 'country_code' as a 2-letter ISO country code such as SE.");
  }
  if (!/^[A-Z]{2}$/.test(countryCode)) {
    throw inputRefusal("'country_code' must be a 2-letter ISO country code (letters A-Z).", "country_code", "Send 'country_code' as a 2-letter ISO country code such as SE.");
  }

  const date = new Date(dateStr + "T00:00:00Z");
  // 30 February would otherwise be read as 2 March.
  if (isNaN(date.getTime()) || formatDate(date) !== dateStr) {
    throw inputRefusal("Invalid date format. Use YYYY-MM-DD.", "date", "Send 'date' as a valid calendar date in YYYY-MM-DD format.");
  }

  const dateKey = formatDate(date);

  // Only a calendar compared with an official list is answered from: the
  // table can lack a closing day, and nothing in it says so.
  const coverage = holidayCoverage(countryCode);
  const checkedRegions = verifiedRegions(countryCode);
  const countryYears = verifiedYears(countryCode);
  if (!coverage || (!countryYears && checkedRegions.length === 0)) {
    throw inputRefusal(
      `'country_code' must be a country whose calendar we have checked, and for '${countryCode}' ${NOT_CHECKED}. Checked: ${verifiedSummary()}.`,
      "country_code",
      "Send 'country_code' as one of the country codes the message lists.",
    );
  }

  const regionInput = String(input.region ?? "").trim();
  const wanted = regionInput.toUpperCase().replace(new RegExp(`^${countryCode}-`), "");
  const answered = [...checkedRegions, ...verifiedDistricts(countryCode)];
  const region = answered.find((r) => r.toUpperCase() === wanted);
  const areas = districtsByState(countryCode);
  const regionList = checkedRegions.map((r) => `${r} ${verifiedYears(countryCode, r)}`).join(", ") + (areas && `. Checked cities and council areas: ${areas}`);
  if (regionInput && checkedRegions.length === 0) {
    throw inputRefusal(
      coverage.regions.length === 0
        ? `'region' must be left out for ${countryCode}: Strale holds one calendar for the whole country and none per region.`
        : `'region' must be left out for ${countryCode}: we have not checked the calendar of any of its regions against an official list.`,
      "region",
      "Send the same request without 'region'.",
    );
  }
  if (countryCode === "AU" && wanted === "CENTRAL COAST") {
    throw inputRefusal(
      "'region' must be Central Coast NSW for the council area in New South Wales: Tasmania has a council called Central Coast too, and its calendar was not checked.",
      "region",
      "Send 'region' as Central Coast NSW for the council area in New South Wales.",
    );
  }
  if (regionInput && !region) {
    throw inputRefusal(
      `'region' must be a region of ${countryCode} whose calendar we have checked against an official list. Checked regions: ${regionList}.`,
      "region",
      "Send 'region' as one of the region codes the message lists.",
    );
  }
  if (!regionInput && !countryYears) {
    throw inputRefusal(
      `'region' must be sent for ${countryCode}: we have checked the calendars of some of its regions against an official list, and none for the whole country. Checked regions: ${regionList}.`,
      "region",
      "Send 'region' as one of the region codes the message lists.",
    );
  }

  const [searchStart, searchEnd] = [addDays(date, -SEARCH_DAYS), addDays(date, SEARCH_DAYS)];
  const calendar = businessCalendar(countryCode, [...new Set([searchStart, searchEnd].map((d) => d.getUTCFullYear()))])!;
  const place = region ? `${countryCode}-${region}` : countryCode;

  // Every day the answer rests on must be certain and in a checked year: the
  // date itself and the days walked over to the next and previous business day.
  const verdict = (day: Date): "working" | string => {
    const key = formatDate(day);
    const walked = key === dateKey ? "" : ` The next or previous business day of ${dateKey} depends on it.`;
    const checked = verifiedCalendar(countryCode, day.getUTCFullYear(), region);
    if (!checked) {
      throw inputRefusal(
        `'date' must be in a year we have checked for ${place}, and for ${day.getUTCFullYear()} ${NOT_CHECKED}.${walked && ` ${key} is in that year.${walked}`} Checked years: ${verifiedYears(countryCode, region)}.`,
        "date",
        "Send 'date' as a YYYY-MM-DD date inside the years the message names.",
      );
    }
    const doubt = checked.unsettled?.[key];
    const v: DayVerdict = doubt ? { is: "doubt", day: doubt } : judgeListed(checked, key, calendar, coverage.regions, region);
    if (v.is === "off") return v.reason;
    if (v.is === "working") return v.is;
    const some = verifiedRegions(countryCode, day.getUTCFullYear());
    if (v.is === "region" && some.length > 0) {
      throw inputRefusal(
        `'region' must be sent for ${countryCode}: ${key} (${v.day}) is a day off in some of its regions and not in others.${walked} Regions checked for that year, the only ones answered: ${some.join(", ")}.`,
        "region",
        "Send 'region' as one of the region codes the message lists, for example BY for Bavaria in Germany.",
      );
    }
    const doubtful = `'date' must be a day whose answer is settled for ${place}: ${key} (${v.day}) is a day off for some and a working day for others.${walked}`;
    // Districts of the region whose own list settles the day.
    const settledIn = region ? verifiedDistricts(countryCode, region).filter((d) => !verifiedCalendar(countryCode, day.getUTCFullYear(), d)?.unsettled?.[key]) : [];
    if (settledIn.length > 0) {
      throw inputRefusal(
        `${doubtful} Settled for these cities and council areas, each sent as 'region': ${districtsByState(countryCode, settledIn)}.`,
        "region",
        "Send 'region' as one of the cities or council areas the message lists, or a 'date' that the day named in it does not affect.",
      );
    }
    throw inputRefusal(
      doubtful,
      "date",
      "Send 'date' as a YYYY-MM-DD date that the day named in the message does not affect.",
    );
  };
  const nearest = (step: 1 | -1): string => {
    for (let n = 1; n <= SEARCH_DAYS; n++) {
      const day = addDays(date, n * step);
      if (verdict(day) === "working") return formatDate(day);
    }
    throw inputRefusal(
      `'date' must be a date with a business day within ${SEARCH_DAYS} days either side of it; ${dateKey} has none in ${countryCode}.`,
      "date",
      "Send 'date' as another YYYY-MM-DD date.",
    );
  };

  const today = verdict(date);
  const isBusinessDay = today === "working";
  const reason = isBusinessDay ? null : today;
  const next = nearest(1);
  const previous = nearest(-1);

  const checked = verifiedCalendar(countryCode, date.getUTCFullYear(), region)!;

  return {
    output: {
      date: dateKey,
      country_code: countryCode,
      ...(region ? { region } : {}),
      is_business_day: isBusinessDay,
      reason,
      next_business_day: next,
      previous_business_day: previous,
    },
    provenance: {
      ...PUBLIC_HOLIDAYS_PROVENANCE,
      source: "strale-calendar+vacanza/holidays",
      source_note: `Calendar of ${place} for ${date.getUTCFullYear()} compared on ${VERIFIED_CALENDARS_AS_OF} with the official list of ${checked.basis}: ${checked.source} (${sourceUrl(checked, date.getUTCFullYear())}). A holiday declared after that date can be missing.${checked.note ? ` ${checked.note}` : ""}`,
      fetched_at: new Date().toISOString(),
    },
  };
});
