import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0177 — put website-launch-check on x402 once it exists, if its
 * sibling web bundles are on x402 (2026-12-22).
 *
 * website-launch-check is defined in db/solution-catalogue.ts (research #1228
 * bundle 3, DEC-20261220-B layer 3). Solution rows reach production only
 * through the manual seed (db/seed-solutions.ts), which inserts a new row
 * with is_active = true and x402_enabled = false, so the bundle would be
 * listed on /v1/solutions and absent from /x402/solutions: the gap block 0092
 * closed for the four growth bundles. x402_enabled is a DB-only flag; a
 * ledgered block is the codebase's mechanism for it.
 *
 * The task's rule is "x402 on only if the sibling web bundles have it on".
 * The siblings are page-seo-check and competitor-read, the two web bundles
 * block 0092 put on x402. The rule is read from the database at boot, not
 * assumed: the flag is set only when both siblings are active and on x402.
 *
 * Writes x402_enabled = true (and updated_at) on the website-launch-check row
 * only when that row is active, has no deactivation_reason and is off x402.
 *
 * Once only. The ledger row (key X402_WEBSITE_LAUNCH_CHECK_LEDGER_KEY) is
 * written as soon as the bundle row is on x402, whether this block put it
 * there or an operator did; from then on every boot is a no-op, so an
 * operator who later takes it off x402 is never overridden. Until then (no
 * seed run yet, the row inactive, or a sibling off x402) the block writes
 * nothing and looks again on the next boot, which is why its run policy is
 * every_boot.
 *
 * One row at most; no bulk operation (DEC-20260504-B). Only strings are
 * bound; no Date or Buffer reaches a sql template (DEC-20260504-A).
 *
 * Authority: DEC-20260815-A (turning a service on inside the existing price
 * band; 75 cents) and DEC-20261220-B (x402 a primary rail again).
 */
export const WEBSITE_LAUNCH_CHECK_SLUG = "website-launch-check";
/** Sibling web bundles whose x402 state the new bundle follows. */
export const WEBSITE_LAUNCH_CHECK_SIBLINGS = ["page-seo-check", "competitor-read"] as const;
/** Block label and startup_migration_ledger key (one id, as block 0092). */
const BLOCK = "0177_x402WebsiteLaunchCheck";
export const X402_WEBSITE_LAUNCH_CHECK_LEDGER_KEY = BLOCK;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0177_x402WebsiteLaunchCheck(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const done = (outcome: string, rows_affected: number): BlockResult => ({
    block: BLOCK, outcome, rows_affected, duration_ms: Date.now() - startedAt,
  });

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
    return done("no change (already applied once; a later delisting is not undone)", 0);
  }

  const siblings = sql.join(WEBSITE_LAUNCH_CHECK_SIBLINGS.map((s) => sql`${s}`), sql`, `);
  const flipped = rowsOf(
    await tx.execute(sql`
      UPDATE solutions
         SET x402_enabled = true, updated_at = now()
       WHERE slug = ${WEBSITE_LAUNCH_CHECK_SLUG}
         AND is_active = true
         AND x402_enabled = false
         AND deactivation_reason IS NULL
         AND (SELECT count(*) FROM solutions sib
               WHERE sib.slug IN (${siblings})
                 AND sib.is_active = true
                 AND sib.x402_enabled = true) = ${String(WEBSITE_LAUNCH_CHECK_SIBLINGS.length)}::int
       RETURNING slug
    `),
  ).length;

  const onX402 = rowsOf(
    await tx.execute(sql`
      SELECT slug FROM solutions
       WHERE slug = ${WEBSITE_LAUNCH_CHECK_SLUG} AND x402_enabled = true
    `),
  ).length > 0;
  if (!onX402) {
    return done(
      "waiting: website-launch-check is not seeded, not active, deactivated, or a sibling web bundle is off x402",
      0,
    );
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${String(flipped)}::int)
    ON CONFLICT (block) DO NOTHING
  `);
  return done(
    flipped > 0
      ? "website-launch-check put on x402"
      : "website-launch-check was already on x402; recorded so a later delisting is not undone",
    flipped,
  );
}
