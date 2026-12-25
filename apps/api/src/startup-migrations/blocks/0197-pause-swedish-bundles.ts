import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0197 — pause the four Swedish company-check bundles until the Swedish
 * company register answers our requests again (2026-12-24).
 *
 * Each of the four starts with swedish-company-data. Since 22 December 2026 the
 * register's sign-in service answers our requests with a "Request Rejected"
 * page. The company record is then missing, and so are the sanctions,
 * adverse-media and other checks that read the company name from it. A buyer who
 * also sends an optional input, such as a VAT number, still gets that one check
 * back and pays the full bundle price (measured in a local run on both rails).
 *
 * This is a pause, not a retirement. The lookup itself, swedish-company-data,
 * stays on sale: a failed single call is not charged and it recovers by itself.
 *
 * What it writes, for the four named slugs only and only while the row is still
 * on a rail or carries a vendor-control-tower `vendor:` marker (a temporary
 * suspension that lib/vendor-control-tower.ts lifts by itself, which would
 * otherwise escape the pause for good, since this runs once): is_active and x402_enabled off, and a deactivation_reason that
 * wasDeactivatedDeliberately() (lib/solution-activation.ts) treats as deliberate,
 * so no sweep or seed switches the bundle back on. No price, step or text.
 *
 * Once only (startup_migration_ledger key and run policy "once"): a bundle that
 * is put back on sale later is not paused again.
 *
 * Putting them back: a later block, once, that for these slugs sets is_active
 * and x402_enabled true and the reason NULL where the reason is still
 * SWEDISH_BUNDLES_0197_REASON. See
 * handoff/_general/from-code/2026-12-24-pause-swedish-bundles.md.
 *
 * Four rows at most, so not a bulk operation (DEC-20260504-B). Only strings and
 * integers are bound and timestamps are now() in SQL (DEC-20260504-A).
 */
export const SWEDISH_BUNDLES_0197 = [
  "kyc-sweden",
  "kyb-essentials-se",
  "kyb-complete-se",
  "invoice-verify-se",
] as const;

export const SWEDISH_BUNDLES_0197_REASON =
  "paused 2026-12-24 (block 0197): the Swedish company register is refusing our requests, so the company record and the checks that read the company name from it cannot run. A pause until the register answers us again; a later block puts the bundle back on sale";

/** Block label and startup_migration_ledger key. */
const BLOCK = "0197_pauseSwedishBundles";
export const SWEDISH_BUNDLES_0197_LEDGER_KEY = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0197_pauseSwedishBundles(tx: MigrationExecutor): Promise<BlockResult> {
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
      outcome: "no change (already applied once; a bundle put back on sale is not paused again)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const paused: string[] = [];
  for (const slug of SWEDISH_BUNDLES_0197) {
    const rows = rowsOf(
      await tx.execute(sql`
        UPDATE solutions
           SET is_active = false,
               x402_enabled = false,
               deactivation_reason = ${SWEDISH_BUNDLES_0197_REASON},
               updated_at = now()
         WHERE slug = ${slug}
           AND (is_active = true OR x402_enabled = true OR deactivation_reason LIKE 'vendor:%')
        RETURNING slug
      `),
    );
    if (rows.length > 0) paused.push(slug);
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${paused.length}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return {
    block: BLOCK,
    outcome:
      paused.length > 0
        ? `${paused.length} Swedish bundle(s) paused: ${paused.join(", ")}`
        : "no change (none of the four Swedish bundles was on sale)",
    rows_affected: paused.length,
    duration_ms: Date.now() - startedAt,
  };
}
