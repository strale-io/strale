/**
 * The identifier a register put in its record.
 *
 * A register can answer HTTP 200 without a record: `{}`, `[]` or a maintenance
 * message. That is a failed lookup, not a company, so it is thrown as one and
 * not sold. Never fill the gap with "" or with the number the buyer typed: a
 * bundle reads this field as proof that there is a company record
 * (COMPANY_RECORD_FIELD in db/kyb-solution-builders.ts).
 */
export function registerIdentifier(value: unknown, register: string): string {
  const identifier = typeof value === "string" || typeof value === "number" ? String(value).trim() : "";
  if (!identifier) throw new Error(`${register} answered without a company record. It may be unavailable; please try again later.`);
  return identifier;
}
