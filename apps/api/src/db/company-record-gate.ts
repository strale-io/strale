/**
 * The company record is what a company check is sold on. When the register step
 * gives none, because the register is down or does not know the company, the run
 * stops there and is not charged, whatever the other checks could have answered.
 *
 * The gate reads the one identifier each register tool puts in every record it
 * returns. Not the company name: a real record can lack it, and that run must
 * still count. An identifier read as null means there is no record at all.
 * `company-record-gate.test.ts` holds each field against the tool's manifest.
 */
export const COMPANY_RECORD_FIELD: Readonly<Record<string, string>> = {
  "au-company-data": "abn",
  "austrian-company-data": "registration_number",
  "belgian-company-data": "registration_number",
  "canadian-company-data": "registration_number",
  "croatian-company-data": "mbs",
  "danish-company-data": "cvr_number",
  "dutch-company-data": "registration_number",
  "finnish-company-data": "business_id",
  "french-company-data": "siren",
  // registration_number is null for a company that is not in the commercial register.
  "german-company-data": "company_id",
  "greek-company-data": "org_number",
  "irish-company-data": "cro_number",
  "italian-company-data": "registration_number",
  "norwegian-company-data": "org_number",
  "polish-company-data": "krs_number",
  "portuguese-company-data": "registration_number",
  "singapore-company-data": "uen",
  // nif is not in every record; the tool itself refuses a record without a name.
  "spanish-company-data": "company_name",
  "swedish-company-data": "org_number",
  "swiss-company-data": "uid",
  "uk-company-data": "company_number",
  "us-company-data": "cik",
};

export const NO_COMPANY_RECORD =
  "The company register gave us no company record, so the other checks were not run. You were not charged.";

/** The gate for a bundle's register step. Throws on a register the map does not know. */
export function companyRecordGate(registerSlug: string): { field: string; equals: null; reason: string } {
  const field = COMPANY_RECORD_FIELD[registerSlug];
  if (!field) throw new Error(`No company-record field is set for ${registerSlug}; add it to COMPANY_RECORD_FIELD.`);
  return { field, equals: null, reason: NO_COMPANY_RECORD };
}

/** Bundles whose first step is a register and that carry no gate, with the reason. */
export const BUNDLES_WITHOUT_RECORD_GATE: ReadonlyMap<string, string> = new Map([
  [
    "enhanced-due-diligence",
    "its UK company number is optional and the only thing its register reads, so a gate would refuse every company without one",
  ],
  [
    "prospect-profile",
    "a sales profile of a website; its register runs at the same time as the other steps, so a gate could not stop them",
  ],
]);
