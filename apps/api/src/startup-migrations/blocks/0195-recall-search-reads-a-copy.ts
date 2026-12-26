import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0195: us-product-recall-search answers from a copy of the register (2026-12-24).
 *
 * The tool used to ask the CPSC on every call. It now searches one copy of the
 * whole register, refreshed after 12 hours and refused after 48, so the
 * "Real-time" that `live-fetch` puts on each answer (trust-grade.ts) is no
 * longer true. The manifest says `reference-data`, but the boot backfill only
 * fills an empty freshness_category (capability-field-authority.ts), so the
 * manifest alone leaves the live row as it was.
 *
 * The cycle of one day is that of the copy, renewed when it is over 12 hours
 * old. An answer then reads "Reference data (last update not tracked)", and
 * states the hour of the copy itself. Without a cycle the grade would be C,
 * which refuses every `require_fresh` call.
 *
 * One row, written only while the category is still `live-fetch` or empty, and
 * once (run policy), so a later change is not undone. updated_at is not moved.
 */
export const RECALL_SEARCH_FRESHNESS_0195 = {
  slug: "us-product-recall-search",
  from: "live-fetch",
  to: "reference-data",
  cycleDays: 1,
} as const;

export async function runMigration0195_recallSearchReadsACopy(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const { slug, from, to, cycleDays } = RECALL_SEARCH_FRESHNESS_0195;
  const res = await tx.execute(sql`
    UPDATE capabilities
       SET freshness_category = ${to},
           data_update_cycle_days = ${cycleDays}::int
     WHERE slug = ${slug}
       AND (freshness_category = ${from} OR freshness_category IS NULL)
  `);
  const rows = (res as { count?: number }).count ?? 0;
  return {
    block: "0195_recallSearchReadsACopy",
    outcome: rows > 0 ? `${slug}: ${from} -> ${to}, cycle ${cycleDays} day` : `no change (${slug} is not ${from})`,
    rows_affected: rows,
    duration_ms: Date.now() - startedAt,
  };
}
