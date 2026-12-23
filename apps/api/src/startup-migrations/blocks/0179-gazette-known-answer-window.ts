import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0179 — give uk-gazette-notice-search's stored suites their 2018 search
 * window back (2026-12-23).
 *
 * The known_answer input is a historical search (Carillion, 2018). The
 * stale_date auto-remediation treated those past dates as expired and rewrote
 * the stored input to current-year dates, where the Gazette holds no such
 * notices: returned_count 0 on every run, and the tool below the correctness
 * floor. The rewrite is gone (lib/auto-remediation.ts); this repairs the rows
 * it wrote. Nothing syncs test_suites from a manifest.
 *
 * Only this slug's Carillion rows whose window starts after 2018 are touched.
 * A baseline captured from the empty window is cleared, to be captured again.
 */
const SLUG = "uk-gazette-notice-search";
const WINDOW = JSON.stringify({ date_from: "2018-01-01", date_to: "2018-12-31" });

export async function runMigration0179_gazetteKnownAnswerWindow(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();

  const res = await tx.execute(sql`
    UPDATE test_suites
       SET input = input || ${WINDOW}::jsonb,
           baseline_output = NULL,
           baseline_captured_at = NULL,
           updated_at = now()
     WHERE capability_slug = ${SLUG}
       AND input->>'query' = 'Carillion'
       AND input->>'date_from' >= '2019-01-01'
  `);
  const restored = (res as { count?: number }).count ?? 0;

  return {
    block: "0179_gazetteKnownAnswerWindow",
    outcome: `restored the 2018 window on ${restored} stored suite(s)`,
    rows_affected: restored,
    duration_ms: Date.now() - startedAt,
  };
}
