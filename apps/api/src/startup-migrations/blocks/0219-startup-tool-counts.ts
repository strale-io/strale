import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0219 — what each build had loaded at its last good start.
 *
 * One small row per commit, written after the server listens and read by
 * lib/startup-tool-check.ts before the next start listens. A new, empty table:
 * nothing is backfilled, and a missing row never stops a start.
 */
export async function runMigration0219_startupToolCounts(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_tool_counts (
      commit_sha text PRIMARY KEY,
      loaded integer NOT NULL,
      active integer NOT NULL,
      missing_on_sale integer NOT NULL,
      missing_active integer NOT NULL,
      last_good_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  return { block: "0219_startupToolCounts", outcome: "table ensured", duration_ms: Date.now() - startedAt };
}
