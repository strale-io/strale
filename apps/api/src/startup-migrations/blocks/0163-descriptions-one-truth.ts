import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";
import { EXAMPLE_OUTPUTS_0163 } from "../data/example-outputs-0163.js";

/**
 * Block 0163 — one truth for descriptions (audit item 1.4, 2026-12-21).
 *
 * Two things the catalogue told buyers that were not so:
 *
 *  1. Nine company-data capabilities sold through the Openapi.com vendor
 *     carried the retired class `paid_per_call` in their manifests, which the
 *     database CHECK (block 0067) does not accept, so they were never
 *     classified and every internal caller was refused as "unclassified"
 *     rather than as "paid". They are paid per call, prepaid: `paid_prepaid`,
 *     with no quota (a paid_prepaid row needs no quota columns). Only rows with no class yet are filled in (same shape as
 *     blocks 0074 and 0076), so a later deliberate class is kept.
 *  2. Nine AI-analysis capabilities showed an error as their example output
 *     (for sql-optimize: "'test' is not a valid SQL statement"), captured
 *     from the health-check placeholder. Each stored example is replaced by
 *     the realistic one the manifest now carries, but only while the stored
 *     one still reads like a failure, so a good example captured later (or a
 *     hand edit) is never overwritten.
 *
 * Binds are strings only (JSON text cast to jsonb): no Date or Buffer reaches
 * postgres-js (DEC-20260504-A).
 */

export const PAID_PREPAID_OPENAPI_SLUGS: ReadonlyArray<string> = [
  "bulgarian-company-data",
  "cypriot-company-data",
  "dutch-company-data",
  "hungarian-company-data",
  "italian-company-data",
  "luxembourgish-company-data",
  "maltese-company-data",
  "portuguese-company-data",
  "romanian-company-data",
];

/** Postgres regex (case-insensitive) matching the failure text the old examples carried. */
export const OLD_EXAMPLE_FAILURE_REGEX =
  "(is not a valid|unable to (optimi|analy|extract|determine|parse|generate|process)|invalid input provided|only a test|test_value|please provide (a|an|the) |no (valid|actual|substantive) (content|data|text|contract|trace|transcript|posting)|\"N/A\")";

export async function runMigration0163_descriptionsOneTruth(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  let affected = 0;

  const classified = await tx.execute(sql`
    UPDATE capabilities
       SET cost_class = 'paid_prepaid',
           updated_at = NOW()
     WHERE slug IN ${sql.raw("(" + PAID_PREPAID_OPENAPI_SLUGS.map((s) => `'${s.replace(/'/g, "''")}'`).join(",") + ")")}
       AND cost_class IS NULL
  `);
  affected += (classified as { count?: number }).count ?? 0;

  for (const [slug, example] of Object.entries(EXAMPLE_OUTPUTS_0163)) {
    const json = JSON.stringify(example);
    const res = await tx.execute(sql`
      UPDATE capabilities
         SET output_schema = jsonb_set(output_schema::jsonb, '{example}', ${json}::jsonb, true),
             updated_at = NOW()
       WHERE slug = ${slug}
         AND output_schema IS NOT NULL
         AND (output_schema::jsonb -> 'example')::text ~* ${OLD_EXAMPLE_FAILURE_REGEX}
    `);
    affected += (res as { count?: number }).count ?? 0;
  }

  return {
    block: "0163_descriptions_one_truth",
    outcome:
      affected === 0
        ? "nothing to change (classes set and examples already replaced, or rows not present)"
        : `classified Openapi.com capabilities and replaced failure-text examples: ${affected} row update(s)`,
    rows_affected: affected,
    duration_ms: Date.now() - startedAt,
  };
}
