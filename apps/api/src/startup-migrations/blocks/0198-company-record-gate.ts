import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0198 — a company check stops, unbilled, when the register gives no
 * company record (2026-12-24).
 *
 * A bundle that starts with a company register is sold on that register's
 * record. When the register failed, the run went on, and one other answer (a
 * bank-code lookup, a sanctions check on the name the buyer typed) was enough to
 * charge the full bundle price: measured on the real routes with stubbed tools
 * for every one of these bundles that has such a step.
 *
 * What it writes: solution_steps.gate_condition, on the register step of the
 * bundles named below and nowhere else. The gate trips when the identifier that
 * the register puts in every record is missing; the executor then runs no other
 * step and both rails take no payment. New rows get the same gate from the
 * bundle definitions (db/kyb-solution-builders.ts); the values are frozen here so
 * a later edit there does not change what this block wrote.
 *
 * enhanced-due-diligence takes its company number as an option. Its gate also has
 * `without_input`: with no number sent the run goes on and says that no company
 * record was looked up.
 *
 * Guards: only a step that has no gate yet, runs alone and runs first, so a
 * bundle somebody rebuilt since is left as it is and named in the outcome.
 * Bundles that are off sale are included: they are safe when they come back.
 *
 * Once only (startup_migration_ledger key and run policy "once"): a gate that is
 * changed or removed later is not put back. At most 74 rows, so not a bulk
 * operation (DEC-20260504-B). Only strings and integers are bound and
 * timestamps are now() in SQL (DEC-20260504-A).
 */
export const RECORD_FIELD_0198: Readonly<Record<string, string>> = {
  "au-company-data": "abn",
  "austrian-company-data": "registration_number",
  "belgian-company-data": "registration_number",
  "canadian-company-data": "registration_number",
  "croatian-company-data": "mbs",
  "danish-company-data": "cvr_number",
  "dutch-company-data": "registration_number",
  "finnish-company-data": "business_id",
  "french-company-data": "siren",
  "german-company-data": "company_id",
  "greek-company-data": "org_number",
  "irish-company-data": "cro_number",
  "italian-company-data": "registration_number",
  "norwegian-company-data": "org_number",
  "polish-company-data": "krs_number",
  "portuguese-company-data": "registration_number",
  "singapore-company-data": "uen",
  "spanish-company-data": "company_name",
  "swedish-company-data": "org_number",
  "swiss-company-data": "uid",
  "uk-company-data": "company_number",
  "us-company-data": "cik",
};

const COUNTRIES = ["at", "au", "be", "ca", "ch", "de", "dk", "es", "fi", "fr", "gr", "hr", "ie", "it", "nl", "no", "pl", "pt", "se", "sg", "uk", "us"];

export const BUNDLES_0198: readonly string[] = [
  ...["kyb-essentials", "kyb-complete", "invoice-verify"].flatMap((family) => COUNTRIES.map((c) => `${family}-${c}`)),
  "kyc-sweden",
  "kyc-norway",
  "kyc-denmark",
  "kyc-finland",
  "verify-us-company",
  "vendor-risk-assess",
  "vendor-onboard",
  "enhanced-due-diligence",
];

export const REASON_0198 =
  "The company register gave us no complete company record, so the other checks were not run. You were not charged.";

/** Bundles that take companies of any country but ask one register: the reason names it. */
export const OWN_REASON_0198: Readonly<Record<string, string>> = {
  "enhanced-due-diligence":
    "This check looks up company numbers in the UK company register only. It gave us no complete company record, so the other checks were not run. You were not charged.",
};

/** Bundles whose register input may be left out: what the answer then says. */
export const WITHOUT_INPUT_0198: Readonly<Record<string, string>> = {
  "enhanced-due-diligence":
    "No `company_number` was sent, so the company record was not looked up in the UK company register. The other checks used the company name you sent.",
};

/** Block label and startup_migration_ledger key. */
const BLOCK = "0198_companyRecordGate";
export const LEDGER_KEY_0198 = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0198_companyRecordGate(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const prior = rowsOf(
    await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}`),
  );
  if (prior.length > 0) {
    return {
      block: BLOCK,
      outcome: "no change (already applied once; a gate that was changed since is not put back)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  // ::text first, so no driver encodes the JSON a second time.
  const gate = sql`(
    jsonb_build_object(
      'field', f.value,
      'equals', NULL,
      'reason', coalesce(${JSON.stringify(OWN_REASON_0198)}::text::jsonb ->> s.slug, ${REASON_0198}::text)
    ) || jsonb_strip_nulls(jsonb_build_object(
      'without_input', ${JSON.stringify(WITHOUT_INPUT_0198)}::text::jsonb ->> s.slug
    )))`;
  const gated = rowsOf(
    await tx.execute(sql`
      UPDATE solution_steps AS st
         SET gate_condition = ${gate}
        FROM solutions AS s, jsonb_each_text(${JSON.stringify(RECORD_FIELD_0198)}::text::jsonb) AS f
       WHERE st.solution_id = s.id
         AND s.slug IN (SELECT jsonb_array_elements_text(${JSON.stringify(BUNDLES_0198)}::text::jsonb))
         AND st.capability_slug = f.key
         AND st.gate_condition IS NULL
         AND st.parallel_group IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM solution_steps AS earlier
            WHERE earlier.solution_id = st.solution_id
              AND earlier.step_order <= st.step_order
              AND earlier.id <> st.id
         )
      RETURNING s.slug
    `),
  ).map((row) => String(row.slug));
  // A stop between the update and the ledger row leaves the gates in place, and
  // the next boot finds nothing to write. That is not a bundle left alone.
  const alreadyThere = rowsOf(
    await tx.execute(sql`
      SELECT s.slug
        FROM solution_steps AS st
        JOIN solutions AS s ON s.id = st.solution_id
        JOIN jsonb_each_text(${JSON.stringify(RECORD_FIELD_0198)}::text::jsonb) AS f ON f.key = st.capability_slug
       WHERE s.slug IN (SELECT jsonb_array_elements_text(${JSON.stringify(BUNDLES_0198)}::text::jsonb))
         AND st.gate_condition = ${gate}
    `),
  ).map((row) => String(row.slug)).filter((slug) => !gated.includes(slug));
  const left = BUNDLES_0198.filter((slug) => !gated.includes(slug) && !alreadyThere.includes(slug));

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${gated.length}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      `${gated.length} company check(s) now stop unbilled without a company record` +
      (alreadyThere.length ? `; already has this gate: ${alreadyThere.length}` : "") +
      (left.length ? `; left alone (absent, or not as expected): ${left.join(", ")}` : ""),
    rows_affected: gated.length,
    duration_ms: Date.now() - startedAt,
  };
}
