import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0166 — daily AI spend ledger (audit item 1.2, finding #23).
 *
 * One row per UTC day holding the estimated euro-cent cost of every Anthropic
 * request that day, read and added to by lib/ai-spend-breaker.ts. A new, empty
 * table: no existing production row is read or rewritten, and nothing is
 * backfilled (the breaker starts counting from deploy). The breaker needs no
 * data here to start: a missing row reads as zero spend.
 */
export async function runMigration0166_aiSpendDaily(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS ai_spend_daily (
      day date PRIMARY KEY,
      cost_cents numeric(14,4) NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  return { block: "0166_aiSpendDaily", outcome: "table ensured", duration_ms: Date.now() - startedAt };
}
