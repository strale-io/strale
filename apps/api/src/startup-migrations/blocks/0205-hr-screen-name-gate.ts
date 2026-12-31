import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0205 — hr-candidate-screen stops, unbilled, when the resume gives no
 * candidate name (2026-12-27).
 *
 * The sanctions and PEP checks take the name from the resume. Without one they
 * were skipped, and a valid email address alone was enough to charge the full
 * bundle price for a screening that never happened.
 *
 * What it writes: solution_steps.gate_condition on the bundle's resume-parse
 * step and nowhere else. New databases get the same gate from
 * db/solution-catalogue.ts; the value is frozen here so a later edit there does
 * not change what this block wrote.
 *
 * Guards: only a step that has no gate yet, runs alone and runs first, so a
 * bundle somebody rebuilt since is left as it is. Once only
 * (startup_migration_ledger key and run policy "once"): a gate that is changed
 * or removed later is not put back. One row, so not a bulk operation
 * (DEC-20260504-B). Only strings and integers are bound (DEC-20260504-A).
 */
export const GATE_0205 = {
  field: "name",
  equals: null,
  reason: "The resume gave us no candidate name, so the sanctions and PEP checks could not run. You were not charged.",
} as const;

/** Block label and startup_migration_ledger key. */
const BLOCK = "0205_hrScreenNameGate";
export const LEDGER_KEY_0205 = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0205_hrScreenNameGate(tx: MigrationExecutor): Promise<BlockResult> {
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
      outcome: "no change (already applied once; a gate that was changed since is not put back)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  // ::text first, so no driver encodes the JSON a second time.
  const gated = rowsOf(
    await tx.execute(sql`
      UPDATE solution_steps AS st
         SET gate_condition = ${JSON.stringify(GATE_0205)}::text::jsonb
        FROM solutions AS s
       WHERE st.solution_id = s.id
         AND s.slug = 'hr-candidate-screen'
         AND st.capability_slug = 'resume-parse'
         AND st.gate_condition IS NULL
         AND st.parallel_group IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM solution_steps AS earlier
            WHERE earlier.solution_id = st.solution_id
              AND earlier.step_order <= st.step_order
              AND earlier.id <> st.id
         )
      RETURNING s.slug
    `),
  );

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${gated.length}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      gated.length > 0
        ? "hr-candidate-screen now stops unbilled when the resume gives no candidate name"
        : "no change (the bundle is absent, already has a gate, or its first step is not resume-parse alone)",
    rows_affected: gated.length,
    duration_ms: Date.now() - startedAt,
  };
}
