import { inputRefusal } from "../lib/capability-refusal.js";
import { NORTHERN_IRELAND_VAT, TAX_FORMATS } from "../lib/tax-id-formats.js";
import { registerCapability, type CapabilityInput } from "./index.js";

// EU VAT number format validation — pure algorithmic, no external API
// Validates format against country-specific rules (does NOT check against VIES)
// Use vat-validate for full VIES verification

interface VatFormat {
  country: string;
  example: string;
}

// The patterns are the ones tax-id-validate uses, so the two never disagree.
// EU rows checked on VAT_FORMATS_CHECKED_ON against HMRC's table (gov.uk, "VAT EU
// country codes, VAT numbers and VAT in other languages"). XI is Northern
// Ireland's prefix for trade in goods with the EU, with UK numbers behind it.
export const VAT_FORMATS_CHECKED_ON = "2026-12-24";
const VAT_FORMATS: Record<string, VatFormat> = {
  AT: { country: "Austria", example: "ATU12345678" },
  BE: { country: "Belgium", example: "BE0123456789" },
  BG: { country: "Bulgaria", example: "BG123456789" },
  CY: { country: "Cyprus", example: "CY12345678A" },
  CZ: { country: "Czech Republic", example: "CZ12345678" },
  DE: { country: "Germany", example: "DE123456789" },
  DK: { country: "Denmark", example: "DK12345678" },
  EE: { country: "Estonia", example: "EE123456789" },
  EL: { country: "Greece", example: "EL123456789" },
  ES: { country: "Spain", example: "ESA12345678" },
  FI: { country: "Finland", example: "FI12345678" },
  FR: { country: "France", example: "FRXX123456789" },
  HR: { country: "Croatia", example: "HR12345678901" },
  HU: { country: "Hungary", example: "HU12345678" },
  IE: { country: "Ireland", example: "IE1234567A" },
  IT: { country: "Italy", example: "IT12345678901" },
  LT: { country: "Lithuania", example: "LT123456789" },
  LU: { country: "Luxembourg", example: "LU12345678" },
  LV: { country: "Latvia", example: "LV12345678901" },
  MT: { country: "Malta", example: "MT12345678" },
  NL: { country: "Netherlands", example: "NL123456789B01" },
  PL: { country: "Poland", example: "PL1234567890" },
  PT: { country: "Portugal", example: "PT123456789" },
  RO: { country: "Romania", example: "RO1234567890" },
  SE: { country: "Sweden", example: "SE123456789012" },
  SI: { country: "Slovenia", example: "SI12345678" },
  SK: { country: "Slovakia", example: "SK1234567890" },
  // Non-EU but commonly validated
  GB: { country: "United Kingdom", example: "GB123456789" },
  XI: { country: "Northern Ireland", example: "XI123456789" },
  CH: { country: "Switzerland", example: "CHE123456789MWST" },
  NO: { country: "Norway", example: "NO123456789MVA" },
};

registerCapability("vat-format-validate", async (input: CapabilityInput) => {
  const raw = (input.vat_number as string) ?? (input.vat as string) ?? "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw inputRefusal("'vat_number' is required.", "vat_number", "Send 'vat_number' with its country prefix, for example 'SE556703748501'.");
  }

  const cleaned = raw.trim().toUpperCase().replace(/[\s.-]/g, "");

  // Extract country code (first 2-3 letters)
  const countryMatch = cleaned.match(/^([A-Z]{2,3})/);
  if (!countryMatch) {
    return {
      output: {
        valid: false,
        vat_number: cleaned,
        country_code: null,
        country_name: null,
        format_valid: false,
        error: "VAT number must start with a country code (e.g. SE, DE, FR).",
      },
      provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
    };
  }

  // Handle CHE (Switzerland) and NO...MVA specially
  let countryKey = countryMatch[1].slice(0, 2);
  if (cleaned.startsWith("CHE")) countryKey = "CH";

  const format = VAT_FORMATS[countryKey];
  const pattern = (countryKey === "XI" ? NORTHERN_IRELAND_VAT : TAX_FORMATS[countryKey === "EL" ? "GR" : countryKey])?.pattern;
  if (!format || !pattern) {
    // Without a pattern for the country there is no verdict to give.
    throw inputRefusal(
      "'vat_number' must be from a country this tool has a number format for.",
      "vat_number",
      "Send 'vat_number' with one of these prefixes: AT, BE, BG, CY, CZ, DE, DK, EE, EL, ES, FI, FR, HR, HU, IE, IT, LT, LU, LV, MT, NL, PL, PT, RO, SE, SI, SK, GB, XI, CH, NO (Greek numbers start with EL). For LI numbers use vat-validate.",
    );
  }

  const formatValid = pattern.test(cleaned);

  return {
    output: {
      valid: formatValid,
      vat_number: cleaned,
      country_code: countryKey,
      country_name: format.country,
      format_valid: formatValid,
      expected_format: format.example,
      note: formatValid
        ? "Format is valid. Use vat-validate for full VIES verification."
        : `Invalid format for ${format.country}. Expected pattern like: ${format.example}`,
    },
    provenance: {
      source: "algorithmic",
      fetched_at: new Date().toISOString(),
    },
  };
});
