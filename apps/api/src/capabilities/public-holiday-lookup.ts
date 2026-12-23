import { registerCapability, type CapabilityInput } from "./index.js";
import { PUBLIC_HOLIDAYS_PROVENANCE } from "../lib/public-holidays.js";
import { getHolidays } from "./holiday-calendar.js";

// Answers from the bundled holiday table (lib/public-holidays.ts).

registerCapability("public-holiday-lookup", async (input: CapabilityInput) => {
  const rawCountry =
    (input.country_code as string) ??
    (input.country as string) ??
    (input.task as string) ??
    "";
  if (typeof rawCountry !== "string" || !rawCountry.trim()) {
    throw new Error(
      "'country_code' is required. Provide a 2-letter country code (e.g. 'SE', 'DE', 'US').",
    );
  }

  // Try to extract a 2-letter country code from the input
  let countryCode = rawCountry.trim().toUpperCase();
  const codeMatch = countryCode.match(/\b([A-Z]{2})\b/);
  if (codeMatch) {
    countryCode = codeMatch[1];
  }

  const currentYear = new Date().getFullYear();
  const year =
    input.year != null
      ? typeof input.year === "number"
        ? input.year
        : parseInt(String(input.year), 10)
      : currentYear;

  if (isNaN(year) || year < 1900 || year > 2100) {
    throw new Error("'year' must be a valid year between 1900 and 2100.");
  }

  const data = getHolidays(countryCode, year);

  // Format holidays
  const holidays = data.map((h) => ({
    date: h.date,
    name: h.name,
    local_name: h.localName,
    type: h.types.join(", "),
    fixed: h.fixed,
    global: h.global,
  }));

  // Calculate next upcoming holiday from today
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD
  let nextUpcoming: {
    date: string;
    name: string;
    days_until: number;
  } | null = null;

  for (const h of data) {
    if (h.date >= today) {
      const holidayDate = new Date(h.date + "T00:00:00Z");
      const todayDate = new Date(today + "T00:00:00Z");
      const diffMs = holidayDate.getTime() - todayDate.getTime();
      const daysUntil = Math.ceil(diffMs / (1000 * 60 * 60 * 24));

      nextUpcoming = {
        date: h.date,
        name: h.name,
        days_until: daysUntil,
      };
      break;
    }
  }

  return {
    output: {
      country_code: countryCode,
      year,
      holidays,
      total_holidays: holidays.length,
      next_upcoming: nextUpcoming,
    },
    provenance: {
      ...PUBLIC_HOLIDAYS_PROVENANCE,
      fetched_at: new Date().toISOString(),
    },
  };
});
