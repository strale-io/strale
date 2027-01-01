import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0217 — say in the catalogue how long risk-narrative-generate's
 * check_results may be (2027-01-01).
 *
 * The tool now takes 12,000 characters when it is called on its own. Every
 * other tool whose input limit changed in the same pull request gets its new
 * input_schema from the boot-time manifest sync (manifest-text-sync.ts). This
 * one does not: the sync only reports a tool of its class (`isReportOnly`,
 * manifest-publication-policy.ts). Without this block the tool would refuse a
 * long input that its published schema does not mention.
 *
 * What it writes: the description of the one input field, in
 * capabilities.input_schema, and nothing else in that schema. The test proves
 * the text equals the manifest's. It describes the size of an input and says
 * nothing about what the tool checks.
 *
 * Once only (startup_migration_ledger key and run policy "once"): a later edit
 * of the description is not undone. updated_at is not moved (a copy-only
 * change; blocks 0123, 0143, 0155). One row at most, so not a bulk operation
 * (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
export const CHECK_RESULTS_DESCRIPTION_0217 =
  "Structured check results from upstream capabilities. Up to 12,000 characters as JSON; less when most of it is numbers, symbols or Chinese, Japanese or Korean text.";

/** Block label and startup_migration_ledger key. */
const BLOCK = "0217_riskNarrativeInputLimit";

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0217_riskNarrativeInputLimit(tx: MigrationExecutor): Promise<BlockResult> {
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
      outcome: "no change (already applied once; a later edit is not undone)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const rows = rowsOf(
    await tx.execute(sql`
      UPDATE capabilities
         SET input_schema = jsonb_set(input_schema, '{properties,check_results,description}', to_jsonb(${CHECK_RESULTS_DESCRIPTION_0217}::text))
       WHERE slug = 'risk-narrative-generate'
         AND jsonb_typeof(input_schema #> '{properties,check_results}') = 'object'
      RETURNING slug
    `),
  ).length;

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${rows}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome: rows > 0 ? "published the input limit of risk-narrative-generate" : "no change (no such row or field)",
    rows_affected: rows,
    duration_ms: Date.now() - startedAt,
  };
}
