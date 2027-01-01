import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0226 — store us-bank-check's test certificate numbers as text
 * (2027-01-01).
 *
 * The manifest now declares certificate_number as text only. The boot-time
 * manifest sync (manifest-text-sync.ts) writes the new input_schema to the
 * row, but nothing syncs test_suites from a manifest. Left alone, the stored
 * inputs 628 and 24735 would fail the scheduled schema check against it.
 *
 * Only this tool's suites whose certificate_number is a JSON number change,
 * and only in that one value. The tool reads 628 and "628" the same way, so
 * the baselines stay. At most a handful of rows, so not a bulk operation
 * (DEC-20260504-B).
 */
export async function runMigration0226_usBankCheckTextNumber(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();

  const res = await tx.execute(sql`
    UPDATE test_suites
       SET input = jsonb_set(input, '{certificate_number}', to_jsonb(input->>'certificate_number')),
           updated_at = now()
     WHERE capability_slug = 'us-bank-check'
       AND jsonb_typeof(input->'certificate_number') = 'number'
    RETURNING id
  `);
  const rows = Array.isArray(res) ? res.length : ((res as { rows?: unknown[] }).rows?.length ?? 0);

  return {
    block: "0226_usBankCheckTextNumber",
    outcome: `stored the certificate number as text on ${rows} suite(s)`,
    rows_affected: rows,
    duration_ms: Date.now() - startedAt,
  };
}
