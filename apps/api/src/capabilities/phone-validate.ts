import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { readPhoneNumber } from "./lib/phone-number.js";

const RESERVED_NUMBER_RANGES = [
  {
    countryCallingCode: "1",
    pattern: /^\+1\d{3}55501\d{2}$/,
    reason: "reserved_fictional_range",
  },
] as const;

// Country name lookup
const COUNTRY_NAMES: Record<string, string> = {
  SE: "Sweden", NO: "Norway", DK: "Denmark", FI: "Finland", DE: "Germany",
  FR: "France", GB: "United Kingdom", US: "United States", NL: "Netherlands",
  BE: "Belgium", AT: "Austria", CH: "Switzerland", IE: "Ireland", ES: "Spain",
  IT: "Italy", PT: "Portugal", PL: "Poland", CZ: "Czech Republic",
  JP: "Japan", CN: "China", IN: "India", AU: "Australia", CA: "Canada",
  BR: "Brazil", MX: "Mexico", KR: "South Korea", SG: "Singapore",
};

registerCapability("phone-validate", async (input: CapabilityInput) => {
  const phoneNumber = ((input.phone_number as string) ?? (input.phone as string) ?? (input.task as string) ?? "").trim();
  if (!phoneNumber) {
    throw inputRefusal("'phone_number' is required.", "phone_number", "Send 'phone_number' as a phone-number string, including the country calling code or an ISO 2-letter 'country_code' hint.");
  }

  const phone = readPhoneNumber(phoneNumber, input.country_code, "phone_number", "country_code");

  const phoneType = phone.getType() ?? "unknown";
  const country = phone.country ?? null;
  const e164 = phone.format("E.164");
  const planValid = phone.isValid();
  // Only a number that is otherwise valid gets the fictional-range reason, so
  // an invalid area code is never reported as "fictional".
  const reservedRange = planValid
    ? RESERVED_NUMBER_RANGES.find(
        (range) => phone.countryCallingCode === range.countryCallingCode && range.pattern.test(e164),
      )
    : undefined;

  return {
    output: {
      valid: reservedRange ? false : planValid,
      input: phoneNumber,
      e164,
      national_format: phone.formatNational(),
      international_format: phone.formatInternational(),
      country_code: country,
      country_name: country ? COUNTRY_NAMES[country] ?? country : null,
      phone_type: phoneType,
      carrier: null, // carrier data requires paid service
      is_possible: phone.isPossible(),
      ...(reservedRange ? { reason: reservedRange.reason } : {}),
    },
    provenance: { source: "libphonenumber-js", fetched_at: new Date().toISOString() },
  };
});
