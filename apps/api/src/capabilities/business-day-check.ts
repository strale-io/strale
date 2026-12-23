import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { COVERAGE_NOTES, holidayCoverage, PUBLIC_HOLIDAYS_PROVENANCE, publicHolidays, type PublicHoliday } from "../lib/public-holidays.js";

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

/** Whether a date falls on the weekend the tables above give its country. */
export function isWeekend(date: Date, countryCode: string): boolean {
  const day = date.getUTCDay(); // 0=Sun, 6=Sat; UTC, because dates are parsed as UTC midnight
  if (FRI_SAT_WEEKEND.has(countryCode)) return day === 5 || day === 6;
  if (FRI_ONLY_OFF.has(countryCode)) return day === 5;
  return day === 0 || day === 6; // Standard Sat-Sun
}

/**
 * Countries the holiday table covers but whose working week no source here
 * confirms. A wrong weekend makes a wrong answer, so they are refused.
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
 * First date the weekend above applies in countries that changed it; earlier
 * dates are refused. A source that gives only a month or a year is rounded up.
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

/**
 * Whether a calendar entry is a day off for business: a public or a bank
 * holiday. Optional days (Portugal's Carnival) and government-office days
 * (Christmas Eve in the United States) are listed too, and are ordinary working
 * days for most businesses.
 */
export function isDayOff(h: { types: readonly string[] }): boolean {
  return h.types.includes("Public") || h.types.includes("Bank");
}

/**
 * The days off of one year, keyed by date, with the name to report. A holiday
 * kept only in some regions counts for the country when at least half of its
 * regions keep a holiday that day (Good Friday in Switzerland), and does not
 * when fewer do (Corpus Christi in Germany), because there is no region input.
 */
export function daysOff(holidays: readonly PublicHoliday[], regions: number): Map<string, string> {
  const byDate = new Map<string, PublicHoliday[]>();
  for (const h of holidays.filter(isDayOff)) byDate.set(h.date, [...(byDate.get(h.date) ?? []), h]);
  const off = new Map<string, string>();
  for (const [date, entries] of byDate) {
    const nationwide = entries.find((h) => h.global);
    const keeping = new Set(entries.flatMap((h) => h.counties ?? []));
    if (!nationwide && keeping.size * 2 < regions) continue;
    const widest = entries.reduce((a, b) => ((b.counties?.length ?? 0) > (a.counties?.length ?? 0) ? b : a));
    off.set(date, (nationwide ?? widest).name);
  }
  return off;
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

  const coverage = holidayCoverage(countryCode);
  if (!coverage || UNCONFIRMED_WEEKEND.has(countryCode)) {
    throw inputRefusal(
      `'country_code' must be a country Strale holds a public-holiday calendar and a confirmed weekend for; it holds none for '${countryCode}', so it cannot say whether ${dateKey} is a business day.`,
      "country_code",
      "Send 'country_code' as a 2-letter ISO country code such as SE, US or DE.",
    );
  }

  // The next and previous business day are searched up to SEARCH_DAYS either
  // side, which can cross into the adjacent year: its holidays count too, and
  // the whole search must stay inside the calendar and the current weekend.
  const from = [`${coverage.from}-01-01`, WEEKEND_SINCE[countryCode] ?? ""].sort()[1];
  const [searchStart, searchEnd] = [addDays(date, -SEARCH_DAYS), addDays(date, SEARCH_DAYS)];
  if (formatDate(searchStart) < from || searchEnd.getUTCFullYear() > coverage.to) {
    const first = formatDate(addDays(new Date(`${from}T00:00:00Z`), SEARCH_DAYS));
    const last = formatDate(addDays(new Date(`${coverage.to}-12-31T00:00:00Z`), -SEARCH_DAYS));
    const note = searchEnd.getUTCFullYear() > coverage.to ? COVERAGE_NOTES[countryCode] : undefined;
    throw inputRefusal(
      `'date' must be between ${first} and ${last} for ${countryCode}, the dates its calendar covers.${note ? ` ${note}` : ""}`,
      "date",
      "Send 'date' as a YYYY-MM-DD date inside the range the message names.",
    );
  }
  const years = [...new Set([searchStart, date, searchEnd].map((d) => d.getUTCFullYear()))];
  const holidays = daysOff(years.flatMap((y) => publicHolidays(countryCode, y) ?? []), coverage.regions);

  const weekend = isWeekend(date, countryCode);
  const isHoliday = holidays.has(dateKey);
  const isBusinessDay = !weekend && !isHoliday;

  let reason: string | null = null;
  if (weekend) reason = "weekend";
  else if (isHoliday) reason = `public_holiday: ${holidays.get(dateKey)}`;

  // Find next business day
  let next = addDays(date, 1);
  for (let i = 1; i < SEARCH_DAYS; i++) {
    if (!isWeekend(next, countryCode) && !holidays.has(formatDate(next))) break;
    next = addDays(next, 1);
  }

  // Find previous business day
  let prev = addDays(date, -1);
  for (let i = 1; i < SEARCH_DAYS; i++) {
    if (!isWeekend(prev, countryCode) && !holidays.has(formatDate(prev))) break;
    prev = addDays(prev, -1);
  }

  return {
    output: {
      date: dateKey,
      country_code: countryCode,
      is_business_day: isBusinessDay,
      reason,
      next_business_day: formatDate(next),
      previous_business_day: formatDate(prev),
    },
    provenance: { ...PUBLIC_HOLIDAYS_PROVENANCE, source: "strale-calendar+vacanza/holidays", fetched_at: new Date().toISOString() },
  };
});
