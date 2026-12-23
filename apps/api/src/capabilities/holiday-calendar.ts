import { inputRefusal } from "../lib/capability-refusal.js";
import { holidayCoverage, PUBLIC_HOLIDAYS_PROVENANCE, publicHolidays, type PublicHoliday } from "../lib/public-holidays.js";
import { registerCapability, type CapabilityInput } from "./index.js";

/** One year's holidays, or an unbilled refusal naming the input the table does not cover. */
export function getHolidays(countryCode: string, year: number): PublicHoliday[] {
  const holidays = publicHolidays(countryCode, year);
  if (holidays) return holidays;
  const coverage = holidayCoverage(countryCode);
  if (!coverage) {
    throw inputRefusal(
      `'country_code' must be a country the holiday calendar covers; it holds none for '${countryCode}'.`,
      "country_code",
      "Send 'country_code' as a 2-letter ISO country code such as SE, US or DE.",
    );
  }
  throw inputRefusal(
    `'year' must be between ${coverage.from} and ${coverage.to} for ${countryCode}.`,
    "year",
    "Send 'year' as a 4-digit year inside the range the message names.",
  );
}

registerCapability("holiday-calendar", async (input: CapabilityInput) => {
  const rawCountry = ((input.country_code as string) ?? (input.country as string) ?? (input.task as string) ?? "").trim().toUpperCase();
  if (!rawCountry) {
    throw new Error("'country_code' is required (ISO 2-letter code).");
  }

  const codeMatch = rawCountry.match(/\b([A-Z]{2})\b/);
  const countryCode = codeMatch ? codeMatch[1] : rawCountry.slice(0, 2);

  const currentYear = new Date().getFullYear();
  const year = input.year != null
    ? typeof input.year === "number" ? input.year : parseInt(String(input.year), 10)
    : currentYear;

  if (isNaN(year) || year < 1900 || year > 2100) {
    throw new Error("'year' must be between 1900 and 2100.");
  }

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
    },
    provenance: { ...PUBLIC_HOLIDAYS_PROVENANCE, fetched_at: new Date().toISOString() },
  };
});
