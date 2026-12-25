import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { parseBirthNumber } from "../lib/cz-validation.js";

registerCapability("cz-birth-number-validate", async (input: CapabilityInput) => {
  const given = input.birth_number ?? input.rodne_cislo;
  if (given != null && typeof given !== "string") {
    throw inputRefusal("'birth_number' must be text.", "birth_number", "Send 'birth_number' as text, so that a leading zero is kept, such as 750519/0110.");
  }
  const raw = (input.birth_number as string) ?? (input.rodne_cislo as string) ?? "";
  if (!raw || !raw.trim()) {
    throw new Error("'birth_number' is required. Provide a Czech rodné číslo (9 or 10 digits, optional slash).");
  }

  const parsed = parseBirthNumber(raw);
  if (!parsed) {
    return {
      output: {
        input: raw,
        normalized: null,
        is_valid: false,
        birth_year: null,
        birth_month: null,
        birth_day: null,
        gender: null,
        date_valid: null,
        has_check_digit: null,
        checksum_ok: null,
        reason: "Format invalid — expected 9 or 10 digits (optionally with slash/hyphen), e.g. '800101/1234'.",
      },
      provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
    };
  }

  // A nine-digit number has nothing to test beyond its format and its date.
  const isValid = parsed.is_valid_date && parsed.year_fits_length && parsed.checksum_ok !== false;
  return {
    output: {
      input: raw,
      normalized: parsed.normalized,
      is_valid: isValid,
      birth_year: parsed.year,
      birth_month: parsed.month,
      birth_day: parsed.day,
      gender: parsed.gender,
      date_valid: parsed.is_valid_date,
      has_check_digit: parsed.has_check_digit,
      checksum_ok: parsed.checksum_ok,
      reason: !parsed.is_valid_date
        ? "Embedded date is not a real calendar date."
        : !parsed.year_fits_length
          ? `Nine digits were only used for births before 1954, and the year reads as ${parsed.year}. A digit may be missing.`
          : parsed.checksum_ok === null
            ? parsed.year < 1900
              ? `Nine digits with this year are either a birth in ${parsed.year} or a ten-digit number with a digit missing. Nine-digit numbers have no check digit, so the number itself could not be checked.`
              : "Format and date are valid. Nine-digit numbers have no check digit, so the number itself could not be checked."
            : !parsed.checksum_ok
              ? "Mod-11 checksum on 10-digit number failed."
              : "Birth number is well-formed.",
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
});
