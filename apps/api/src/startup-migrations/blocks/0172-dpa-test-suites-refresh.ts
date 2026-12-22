import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0172 — bring data-protection-authority-lookup's stored test suites in
 * line with PR #1207 (cecc606f, 2026-12-21).
 *
 * #1207 made the country match exact ("US" no longer resolves to Austria),
 * set `complaint_url` to null for many countries, SE included, and made it
 * `common`. The manifest moved its health_check_input to SE, but nothing
 * syncs test_suites rows from a manifest, so the stored suites kept running
 * the old input ("1 regression(s) detected" every two hours from 2026-12-21).
 *
 * All statements are limited to this slug and match exact old values, so a
 * drifted row is left alone and a second run writes 0 rows:
 *  1. Suites that must succeed (not negative, edge_case or known_bad, where
 *     "US" is a legitimate no-match case) whose input is exactly
 *     {"country_code":"US"} move to SE. Their value checks (equals, contains,
 *     in) were pinned to the old answer and are dropped, as is the baseline.
 *  2. Every suite drops its `complaint_url` checks (a `common` field gets no
 *     assertion: null is a valid answer) and any `address` value check naming
 *     the old Swedish street.
 *  3. A baseline still holding the old Swedish complaint_url or address is
 *     cleared, to be captured again on the next run.
 */
const SLUG = "data-protection-authority-lookup";
const OLD_INPUT = JSON.stringify({ country_code: "US" });
const OLD_SE_COMPLAINT_URL = "https://www.imy.se/en/individuals/file-a-complaint/";
const OLD_SE_ADDRESS = "Drottninggatan 29, Plan 5, 104 20 Stockholm, Sweden";

const rowCount = (res: unknown) => (res as { count?: number }).count ?? 0;

// The checks of a row, or none when the stored shape is not {"checks": [...]}.
const CHECKS = sql`jsonb_array_elements(
  CASE WHEN jsonb_typeof(validation_rules->'checks') = 'array'
       THEN validation_rules->'checks' ELSE '[]'::jsonb END)`;

export async function runMigration0172_dpaTestSuitesRefresh(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();

  const moved = rowCount(
    await tx.execute(sql`
      UPDATE test_suites
         SET input = '{"country_code":"SE"}'::jsonb,
             validation_rules = CASE
               WHEN jsonb_typeof(validation_rules->'checks') = 'array' THEN
                 jsonb_set(validation_rules, '{checks}', COALESCE((
                   SELECT jsonb_agg(c ORDER BY ord)
                     FROM ${CHECKS} WITH ORDINALITY AS t(c, ord)
                    WHERE COALESCE(c->>'operator', '') NOT IN ('equals', 'contains', 'in')
                 ), '[]'::jsonb))
               ELSE validation_rules
             END,
             baseline_output = NULL,
             baseline_captured_at = NULL,
             updated_at = now()
       WHERE capability_slug = ${SLUG}
         AND test_type NOT IN ('negative', 'edge_case', 'known_bad', 'piggyback')
         AND input = ${OLD_INPUT}::jsonb
    `),
  );

  const obsolete = sql`(
    c->>'field' = 'complaint_url'
    OR (c->>'field' = 'address'
        AND c->>'operator' IN ('equals', 'contains', 'in')
        AND strpos(c::text, 'Drottninggatan') > 0))`;

  const relaxed = rowCount(
    await tx.execute(sql`
      UPDATE test_suites
         SET validation_rules = jsonb_set(validation_rules, '{checks}', COALESCE((
               SELECT jsonb_agg(c ORDER BY ord)
                 FROM ${CHECKS} WITH ORDINALITY AS t(c, ord)
                WHERE NOT COALESCE(${obsolete}, false)
             ), '[]'::jsonb)),
             updated_at = now()
       WHERE capability_slug = ${SLUG}
         AND EXISTS (SELECT 1 FROM ${CHECKS} AS t(c) WHERE ${obsolete})
    `),
  );

  const baselines = rowCount(
    await tx.execute(sql`
      UPDATE test_suites
         SET baseline_output = NULL,
             baseline_captured_at = NULL,
             updated_at = now()
       WHERE capability_slug = ${SLUG}
         AND (baseline_output->>'complaint_url' = ${OLD_SE_COMPLAINT_URL}
              OR baseline_output->>'address' = ${OLD_SE_ADDRESS})
    `),
  );

  // Rows still naming US: the no-match cases left on purpose, plus any whose
  // input has drifted from the exact old value.
  const left = (await tx.execute(sql`
    SELECT test_type, count(*)::int AS n
      FROM test_suites
     WHERE capability_slug = ${SLUG}
       AND upper(input->>'country_code') = 'US'
     GROUP BY test_type
     ORDER BY test_type
  `)) as unknown as Array<{ test_type: string; n: number }>;
  const skipped = left.reduce((sum, r) => sum + Number(r.n), 0);
  const skippedDetail = left.map((r) => `${r.test_type}=${r.n}`).join(", ");

  return {
    block: "0172_dpaTestSuitesRefresh",
    outcome:
      `moved ${moved} suite input(s) US->SE, removed obsolete checks from ${relaxed}, ` +
      `cleared ${baselines} stale baseline(s); skipped ${skipped} suite(s) still on US` +
      (skipped ? ` (${skippedDetail})` : ""),
    rows_affected: moved + relaxed + baselines,
    duration_ms: Date.now() - startedAt,
  };
}
