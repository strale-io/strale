import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";

import { NORTHERN_IRELAND_VAT, TAX_FORMATS, withVatPrefix } from "../lib/tax-id-formats.js";

const FORMATS: typeof TAX_FORMATS = { ...TAX_FORMATS, XI: NORTHERN_IRELAND_VAT };

// Where the hyphens stand tells these numbers from others of the same length:
// 12-3456789 is an EIN, 123-45-6789 is grouped like a social security number.
const GROUPING_MATTERS = new Set(["US", "CA", "KR"]);

registerCapability("tax-id-validate", async (input: CapabilityInput) => {
  const taxId = ((input.tax_id as string) ?? (input.task as string) ?? "").trim();
  if (!taxId) throw inputRefusal("'tax_id' is required.", "tax_id", "Send 'tax_id' as the number is written, with or without its country prefix.");

  const compact = taxId.replace(/\s/g, "").toUpperCase();
  let countryCode = ((input.country_code as string) ?? "").trim().toUpperCase();

  // Try to auto-detect country from prefix
  if (!countryCode) {
    const prefix = compact.slice(0, 2);
    if (Object.hasOwn(FORMATS, prefix)) countryCode = prefix;
    else if (prefix === "EL") countryCode = "GR";
  }
  if (countryCode === "EL") countryCode = "GR";

  if (!countryCode) {
    throw inputRefusal(
      "'country_code' is required (or include the country prefix in the tax_id, e.g. 'SE556703748501').",
      "country_code",
      "Send 'country_code' as a two-letter country code.",
    );
  }

  if (!Object.hasOwn(FORMATS, countryCode)) {
    // Without a pattern for the country there is no verdict to give.
    throw inputRefusal(
      "'country_code' must be a country this tool has a number format for.",
      "country_code",
      "Send 'country_code' as one of: SE, FI, NO, DK, DE, FR, GB, NL, BE, AT, IT, ES, PT, PL, CZ, IE, HU, RO, BG, HR, EE, LV, LT, SI, SK, MT, CY, LU, GR, CH, US, CA, AU, IN, BR, MX, JP, KR, SG, XI.",
    );
  }
  const format = FORMATS[countryCode];

  // As written, then without the dots and hyphens some countries print, then
  // with the country prefix a national number leaves out.
  const bare = GROUPING_MATTERS.has(countryCode) ? compact : compact.replace(/[.\-/]/g, "");
  const prefixed = withVatPrefix(countryCode, bare);
  const fits = [compact, bare, prefixed].find((c) => c !== null && format.pattern.test(c));
  const normalized = fits ?? compact;
  const suggestions = fits && fits === prefixed ? [`Try with country prefix: ${fits}`] : undefined;

  return {
    output: {
      valid: fits !== undefined,
      tax_id: taxId,
      country_code: countryCode,
      format_name: format.name,
      checksum_valid: format.checksum ? format.checksum(normalized) : null,
      normalized,
      suggestions,
    },
    provenance: { source: "strale-tax-validator", fetched_at: new Date().toISOString() },
  };
});
