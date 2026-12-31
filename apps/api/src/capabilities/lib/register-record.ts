/**
 * The identifier a register put in its record.
 *
 * A register can answer HTTP 200 without a record: `{}`, `[]` or a maintenance
 * message. That is a failed lookup, not a company, so it is thrown as one and
 * not sold. An answer that names a company but leaves out its number is a
 * record, with null for the number. Never fill the gap with "" or with the
 * number the buyer typed: a bundle reads this field as proof that the record is
 * complete (COMPANY_RECORD_FIELD in db/kyb-solution-builders.ts).
 */
export function registerIdentifier(value: unknown, register: string, name: unknown): string | null {
  const [identifier, company] = [value, name].map((v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : ""));
  if (!identifier && !company) throw new Error(`${register} answered without a company record. It may be unavailable; please try again later.`);
  return identifier || null;
}
