/**
 * Post-processing enrichment for company data outputs.
 *
 * Adds derived fields (like vat_number) to company data outputs
 * without modifying individual executors. Each executor calls
 * enrichCompanyOutput() before returning.
 */

import { deriveVatNumber } from "./vat-derivation.js";

/**
 * Map from country data capability slugs to their country code and
 * the output field containing the national identifier for VAT derivation.
 */
export const COUNTRY_ID_MAP: Readonly<Record<string, { countryCode: string; idField: string }>> = {
  "swedish-company-data": { countryCode: "SE", idField: "org_number" },
  "danish-company-data": { countryCode: "DK", idField: "cvr_number" },
  "finnish-company-data": { countryCode: "FI", idField: "business_id" },
  "french-company-data": { countryCode: "FR", idField: "siren" },
  "belgian-company-data": { countryCode: "BE", idField: "registration_number" },
  "spanish-company-data": { countryCode: "ES", idField: "registration_number" },
  "portuguese-company-data": { countryCode: "PT", idField: "registration_number" },
  "italian-company-data": { countryCode: "IT", idField: "registration_number" },
  // Countries where VAT derivation is NOT possible:
  // german-company-data: HRB ≠ VAT
  // dutch-company-data: KVK ≠ VAT
  // norwegian-company-data: Not in EU
  // irish-company-data: CRO ≠ VAT
  // polish-company-data: KRS ≠ NIP
  // swiss-company-data: Not in EU
  // uk-company-data: Not in EU
  // austrian-company-data: Already has eu_vat_ids
};

/** VAT prefix where it differs from the ISO 3166 code (Greece is EL, not GR). Dead today: COUNTRY_ID_MAP has no Greek slug. */
const VAT_PREFIX: Record<string, string> = { GR: "EL" };

/**
 * Enrich a company data output with derived fields.
 *
 * Currently adds vat_number for countries where it can be deterministically
 * derived from the national registration identifier.
 *
 * @param capabilitySlug - The capability that produced the output
 * @param output - The raw output from the capability executor
 * @returns Enriched output with vat_number added (if derivable)
 */
export function enrichCompanyOutput(
  capabilitySlug: string,
  output: Record<string, unknown>,
): Record<string, unknown> {
  const mapping = COUNTRY_ID_MAP[capabilitySlug];
  if (!mapping) return output;

  // Don't overwrite a vat_number the executor already set, except to give a
  // bare one its country prefix: the Openapi resolver returns `vatCode ??
  // <input digits>`, which for IT and PT is the bare number, and vat-validate
  // and vat-format-validate refuse a number with no prefix. Applied to the
  // bundle path only (the capability's own output is unchanged).
  if (output.vat_number) {
    const existing = output.vat_number;
    if (typeof existing !== "string" || /^[A-Za-z]{2}/.test(existing.trim())) return output;
    const bare = existing.replace(/[\s.\-]/g, "");
    if (!bare) return output;
    const prefix = VAT_PREFIX[mapping.countryCode] ?? mapping.countryCode;
    return { ...output, vat_number: `${prefix}${bare}` };
  }

  const nationalId = output[mapping.idField];
  if (typeof nationalId !== "string" || !nationalId) return output;

  const vatNumber = deriveVatNumber(mapping.countryCode, nationalId);
  if (vatNumber) {
    return { ...output, vat_number: vatNumber };
  }

  return output;
}
