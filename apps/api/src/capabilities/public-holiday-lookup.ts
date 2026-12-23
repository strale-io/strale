import { registerCapability, type CapabilityInput } from "./index.js";
import { PUBLIC_HOLIDAYS_PROVENANCE } from "../lib/public-holidays.js";
import { officialCheck } from "../lib/verified-calendars.js";
import { countryInput, getHolidays, yearInput } from "./holiday-calendar.js";

// Answers from the bundled holiday table (lib/public-holidays.ts).

registerCapability("public-holiday-lookup", async (input: CapabilityInput) => {
  const countryCode = countryInput(input);
  const year = yearInput(input);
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
      official_check: officialCheck(countryCode, year),
    },
    provenance: {
      ...PUBLIC_HOLIDAYS_PROVENANCE,
      fetched_at: new Date().toISOString(),
    },
  };
});
