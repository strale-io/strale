import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";
import { EXAMPLE_OUTPUTS_0215 } from "../data/example-outputs-0215.js";

/**
 * Block 0215: hand-written public examples where the boot sync does not write (2026-12-31).
 *
 * `output_schema.example` is public. The test runner used to fill it with a
 * test answer when the manifest had none. A tool that may not show a stored
 * answer (lib/example-output-policy.ts) now has an example in its manifest, and
 * the boot sync (lib/manifest-text-sync.ts) puts that in place of the captured
 * one. It does so for every such tool except these five: for compliance texts
 * it only reports the difference.
 *
 * None of the five ever had an example in its manifest, so an example in the
 * row is a captured one. Only the example is replaced, never the rest of the
 * schema; a row without one is left alone. Once (run policy), so a later
 * example is not undone. updated_at is not moved: the tool's behaviour is the
 * same. Only strings are bound (DEC-20260504-A).
 */
export async function runMigration0215_writtenExamples(tx: MigrationExecutor): Promise<BlockResult> {
  // migration-data: apps/api/src/startup-migrations/data/example-outputs-0215.ts
  const startedAt = Date.now();
  let rows = 0;
  for (const [slug, example] of Object.entries(EXAMPLE_OUTPUTS_0215)) {
    const json = JSON.stringify(example);
    const res = await tx.execute(sql`
      UPDATE capabilities
         SET output_schema = jsonb_set(output_schema, '{example}', ${json}::jsonb)
       WHERE slug = ${slug}
         AND output_schema -> 'example' IS NOT NULL
         AND output_schema -> 'example' <> ${json}::jsonb
    `);
    rows += (res as { count?: number }).count ?? 0;
  }
  return {
    block: "0215_writtenExamples",
    outcome: rows > 0 ? `${rows} captured example(s) replaced by the hand-written one` : "no change (no captured example in these rows)",
    rows_affected: rows,
    duration_ms: Date.now() - startedAt,
  };
}
