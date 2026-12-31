import { inputRefusal } from "../lib/capability-refusal.js";
import { COVERAGE_NOTES, holidayCoverage, PUBLIC_HOLIDAYS_PROVENANCE, publicHolidays, type PublicHoliday } from "../lib/public-holidays.js";
import { officialCheck } from "../lib/verified-calendars.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { resolveCountryName } from "./lib/iso-3166.js";

/**
 * The country asked for: a two-letter code, or a country name that matches
 * exactly. Anything else is refused, because part of a word is another
 * country's code ("Austria" starts like Australia, "in Germany" like India).
 */
export function countryInput(input: CapabilityInput): string {
  const raw = input.country_code ?? input.country ?? input.task;
  const text = typeof raw === "string" ? raw.trim() : "";
  const code = resolveCountryName(text) ?? (/^[a-z]{2}$/i.test(text) ? text.toUpperCase() : null);
  if (code) return code;
  throw inputRefusal(
    `'country_code' must be a 2-letter ISO country code or a country's full English name${text ? `; '${text.slice(0, 40)}' is neither` : ""}.`,
    "country_code",
    "Send 'country_code' as a 2-letter ISO country code such as SE, US or DE.",
  );
}

/** The year asked for, the current one when none is given. */
export function yearInput(input: CapabilityInput): number {
  const raw = input.year ?? new Date().getUTCFullYear();
  const year = typeof raw === "string" && /^\s*\d{4}\s*$/.test(raw) ? Number(raw) : raw;
  if (typeof year === "number" && Number.isInteger(year) && year >= 1900 && year <= 2100) return year;
  throw inputRefusal("'year' must be a 4-digit year between 1900 and 2100.", "year", "Send 'year' as a 4-digit year such as 2026.");
}

/**
 * One year's holidays, or an unbilled refusal naming the input the table does
 * not cover. A year without any holiday is refused too: an empty list would
 * claim the country keeps none.
 */
export function getHolidays(countryCode: string, year: number): PublicHoliday[] {
  const holidays = publicHolidays(countryCode, year);
  if (holidays?.length) return holidays;
  const coverage = holidayCoverage(countryCode);
  if (!coverage) {
    throw inputRefusal(
      `'country_code' must be a country the holiday calendar covers; it holds none for '${countryCode}'.`,
      "country_code",
      "Send 'country_code' as a 2-letter ISO country code such as SE, US or DE.",
    );
  }
  const note = year > coverage.to ? COVERAGE_NOTES[countryCode] : undefined;
  throw inputRefusal(
    `'year' must be between ${coverage.from} and ${coverage.to} for ${countryCode}.${note ? ` ${note}` : ""}`,
    "year",
    "Send 'year' as a 4-digit year inside the range the message names.",
  );
}

registerCapability("holiday-calendar", async (input: CapabilityInput) => {
  const countryCode = countryInput(input);
  const year = yearInput(input);
  const holidays = getHolidays(countryCode, year);

  return {
    output: {
      country_code: countryCode,
      year,
      total_holidays: holidays.length,
      holidays: holidays.map((h) => ({
        date: h.date,
        name: h.name,
        local_name: h.localName,
        type: h.types[0],
        fixed: h.fixed,
        global: h.global,
        counties: h.counties,
      })),
      official_check: officialCheck(countryCode, year),
    },
    provenance: { ...PUBLIC_HOLIDAYS_PROVENANCE, fetched_at: new Date().toISOString() },
  };
});
