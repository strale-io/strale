import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0185 — list us-carrier-check once it has been onboarded (2026-12-23).
 *
 * The tool was approved on 2026-12-21 (DEC-20261221-B, item 1) and merged in
 * PR #1182 with no listing step. Onboarding (the manual
 * .github/workflows/onboard-capability.yml dispatch) creates every capability
 * dark: visible = false, lifecycle 'validating'. This block lists the one row
 * on the first boot after that, exactly as block 0177 part 2 does for
 * keyword-rank-batch: only the exact dark shape onboarding leaves (is_active,
 * visible = false, lifecycle 'validating', no deactivation_reason) at the
 * manifest price of EUR 0.05. The listing sets lifecycle 'active', visible and
 * x402_enabled, and the same statement writes the capability_promotion event
 * the quality floor reads.
 *
 * The ledger row is written once the capability row exists, listed or not, so
 * a later delisting, quarantine or deletion is never undone. One capability
 * row at most; no bulk operation (DEC-20260504-B). Only strings are bound
 * (JSON text cast to jsonb, ints as ::int casts of strings); timestamps come
 * from now() and column defaults (DEC-20260504-A). Run policy every_boot
 * (run-policy.ts): a waiting return is not completion.
 *
 * Numbers 0181 to 0184 (M121 to M124) are reserved by other open branches.
 */
const BLOCK = "0185_listUsCarrierCheck";
export const US_CARRIER_LISTING_LEDGER_KEY = BLOCK;
export const US_CARRIER_CHECK_SLUG = "us-carrier-check";
/** manifests/us-carrier-check.yaml price_cents; a row at any other price is left alone. */
export const US_CARRIER_CHECK_PRICE_CENTS = 5;

const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);

export async function runMigration0185_listUsCarrierCheck(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const done = (outcome: string, rows: number): BlockResult => ({
    block: BLOCK,
    outcome,
    rows_affected: rows,
    duration_ms: Date.now() - startedAt,
  });

  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const prior = rowsOf(await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}`));
  if (prior.length > 0) return done("already applied once", 0);

  // One statement, so the listing never lands without its event.
  const listed = rowsOf(
    await tx.execute(sql`
      WITH listed AS (
        UPDATE capabilities
           SET lifecycle_state = 'active',
               visible = true,
               x402_enabled = true,
               updated_at = now()
         WHERE slug = ${US_CARRIER_CHECK_SLUG}
           AND is_active = true
           AND visible = false
           AND lifecycle_state = 'validating'
           AND deactivation_reason IS NULL
           AND price_cents = ${String(US_CARRIER_CHECK_PRICE_CENTS)}::int
         RETURNING slug
      )
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
      SELECT 'capability_promotion', listed.slug, 1, 'promoted',
             ${JSON.stringify({
               mode: "enforce",
               dec: "DEC-20261221-B",
               reason: "founder-approved tool, listed once at its manifest price on the first boot after onboarding",
               source: "startup-migration 0185",
             })}::jsonb,
             true
        FROM listed
      RETURNING capability_slug
    `),
  );
  if (listed.length === 0) {
    const row = rowsOf(await tx.execute(sql`SELECT slug FROM capabilities WHERE slug = ${US_CARRIER_CHECK_SLUG}`));
    if (row.length === 0) return done("us-carrier-check: waiting, not onboarded yet; nothing written", 0);
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${String(listed.length)}::int)
    ON CONFLICT (block) DO NOTHING
  `);
  return listed.length > 0
    ? done("us-carrier-check: listed (active, visible, x402) with its promotion event", listed.length)
    : done("us-carrier-check: exists but not in the dark onboarding shape at the manifest price; left as it is and recorded", 0);
}
