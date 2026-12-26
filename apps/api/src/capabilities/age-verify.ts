import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { isIsoCalendarDate } from "./lib/calendar-date.js";

registerCapability("age-verify", async (input: CapabilityInput) => {
  const givenDob = input.date_of_birth ?? input.dob ?? input.task;
  if (givenDob != null && typeof givenDob !== "string") {
    throw inputRefusal("'date_of_birth' must be a date written YYYY-MM-DD.", "date_of_birth", "Send 'date_of_birth' as text, written YYYY-MM-DD.");
  }
  const givenReference = typeof input.reference_date === "string" ? input.reference_date.trim() : input.reference_date;
  if (givenReference != null && givenReference !== "" && (typeof givenReference !== "string" || !isIsoCalendarDate(givenReference))) {
    throw inputRefusal("'reference_date' must be a date written YYYY-MM-DD.", "reference_date", "Send 'reference_date' as YYYY-MM-DD, or omit it for today.");
  }
  if (input.minimum_age != null) {
    const minimum = typeof input.minimum_age === "string" && /^\s*\d+\s*$/.test(input.minimum_age) ? Number(input.minimum_age) : input.minimum_age;
    if (typeof minimum !== "number" || !Number.isInteger(minimum) || minimum < 0) {
      throw inputRefusal("'minimum_age' must be a whole number of years.", "minimum_age", "Send 'minimum_age' as a whole number, or omit it for 18.");
    }
    input = { ...input, minimum_age: minimum };
  }
  // Decided here, because the Date constructor below moves 30 February on to
  // 2 March and reads "1990" as 1 January.
  const dobText = (givenDob ?? "").trim();
  if (dobText && !isIsoCalendarDate(dobText)) {
    const written = /^\d{4}-\d{2}-\d{2}$/.test(dobText);
    return {
      output: {
        date_of_birth: dobText,
        date_of_birth_valid: false,
        age_years: null,
        age_months: null,
        age_days: null,
        meets_minimum: null,
        minimum_age_checked: input.minimum_age ?? 18,
        days_until_minimum: null,
        reference_date: givenReference || new Date().toISOString().split("T")[0],
        error: written ? "This date does not exist in the calendar." : "Invalid date format. Use YYYY-MM-DD.",
      },
      provenance: { source: "strale-age-calculator", fetched_at: new Date().toISOString() },
    };
  }

  const dobStr = ((input.date_of_birth as string) ?? (input.dob as string) ?? (input.task as string) ?? "").trim();
  if (!dobStr) {
    throw new Error("'date_of_birth' is required (YYYY-MM-DD format).");
  }

  const minimumAge = (input.minimum_age as number) ?? 18;
  const refStr = ((input.reference_date as string) ?? "").trim();
  const refDate = refStr ? new Date(refStr + "T00:00:00Z") : new Date();
  if (isNaN(refDate.getTime())) {
    throw inputRefusal("'reference_date' must be a date written YYYY-MM-DD.", "reference_date", "Send 'reference_date' as YYYY-MM-DD, or omit it for today.");
  }
  const referenceDate = refDate.toISOString().split("T")[0];

  const dob = new Date(dobStr + "T00:00:00Z");
  if (isNaN(dob.getTime())) {
    // The minimum and the reference date are known without a date of birth;
    // the age and whether it meets the minimum are not, so they are null.
    return {
      output: {
        date_of_birth: dobStr,
        date_of_birth_valid: false,
        age_years: null,
        age_months: null,
        age_days: null,
        meets_minimum: null,
        minimum_age_checked: minimumAge,
        days_until_minimum: null,
        reference_date: referenceDate,
        error: "Invalid date format. Use YYYY-MM-DD.",
      },
      provenance: { source: "strale-age-calculator", fetched_at: new Date().toISOString() },
    };
  }

  // Validate DOB is in the past
  if (dob > refDate) {
    return {
      output: {
        date_of_birth: dobStr,
        date_of_birth_valid: false,
        age_years: null,
        age_months: null,
        age_days: null,
        meets_minimum: null,
        minimum_age_checked: minimumAge,
        days_until_minimum: null,
        reference_date: referenceDate,
        error: "Date of birth is in the future.",
      },
      provenance: { source: "strale-age-calculator", fetched_at: new Date().toISOString() },
    };
  }

  // Calculate exact age
  let years = refDate.getUTCFullYear() - dob.getUTCFullYear();
  let months = refDate.getUTCMonth() - dob.getUTCMonth();
  let days = refDate.getUTCDate() - dob.getUTCDate();

  if (days < 0) {
    months--;
    // Days in the previous month of refDate
    const prevMonth = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), 0));
    // Born on the 31st and read on 1 March: February is shorter than what is missing.
    days = Math.max(0, days + prevMonth.getUTCDate());
  }
  if (months < 0) {
    years--;
    months += 12;
  }

  const meetsMinimum = years >= minimumAge;

  // Calculate days until minimum age is met
  let daysUntilMinimum: number | null = null;
  if (!meetsMinimum) {
    const minDate = new Date(Date.UTC(dob.getUTCFullYear() + minimumAge, dob.getUTCMonth(), dob.getUTCDate()));
    daysUntilMinimum = Math.ceil((minDate.getTime() - refDate.getTime()) / (24 * 60 * 60 * 1000));
    if (daysUntilMinimum < 0) daysUntilMinimum = 0;
  }

  return {
    output: {
      date_of_birth: dobStr,
      date_of_birth_valid: true,
      age_years: years,
      age_months: months,
      age_days: days,
      meets_minimum: meetsMinimum,
      minimum_age_checked: minimumAge,
      days_until_minimum: daysUntilMinimum,
      reference_date: referenceDate,
    },
    provenance: { source: "strale-age-calculator", fetched_at: new Date().toISOString() },
  };
});
