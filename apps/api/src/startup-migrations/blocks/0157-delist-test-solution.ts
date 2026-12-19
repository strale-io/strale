import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0157 — take the scaffolding row `test-solution-delete-me` out of the
 * public catalogue (2026-12-19, growth review of how Strale is presented).
 *
 * GET /v1/solutions and GET /v1/solutions/test-solution-delete-me served a
 * solution named "Test", described "Test", priced EUR 2.50, with no steps.
 * It was never buyable (the x402 routes answer 404 for it) and the agent card
 * already filters it (routes/a2a.ts isInternalArtifact, which notes it was
 * live there until 2026-08-15 and was meant to be cleaned in the database).
 * Every other surface that lists active solutions still showed it.
 *
 * One UPDATE, guarded on the exact slug, the scaffolding name and
 * description, the row still being active, and it having no steps, so a real
 * solution can never match and a second run writes 0 rows. Writes only
 * solutions.is_active; updated_at is not written. Routine internal data
 * cleanup (DEC-20260822-A part 2). One row; no bulk operation
 * (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
export const TEST_SOLUTION_SLUG = "test-solution-delete-me";
export const TEST_SOLUTION_TEXT = "Test";

export async function runMigration0157_delistTestSolution(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const res = await tx.execute(sql`
    UPDATE solutions
       SET is_active = false
     WHERE slug = ${TEST_SOLUTION_SLUG}
       AND name = ${TEST_SOLUTION_TEXT}
       AND description = ${TEST_SOLUTION_TEXT}
       AND is_active = true
       AND NOT EXISTS (SELECT 1 FROM solution_steps st WHERE st.solution_id = solutions.id)
  `);
  const count = (res as { count?: number }).count ?? 0;
  return {
    block: "0157_delistTestSolution",
    outcome: count === 0 ? "no change (test solution already delisted, absent, or changed)" : "test solution delisted",
    rows_affected: count,
    duration_ms: Date.now() - startedAt,
  };
}
