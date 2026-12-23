import { sql } from "drizzle-orm";
import { hasMissingRequiredCredential } from "../../lib/dependency-manifest.js";
import type { MigrationExecutor, BlockResult } from "../types.js";
import { COBALT_PRICE_CENTS, COBALT_SLUG, COBALT_WITHDRAWN_MARKER } from "./0170-list-cobalt-when-keyed.js";

/**
 * Block 0178 — relist us-company-data-cobalt after its billing fix (2026-12-23).
 *
 * Petter paused the tool on 2026-12-22 and approved relisting it "only after the
 * fix is verified and all relevant checks pass". The fix is #1253 and #1255.
 *
 * The pause (#1251) added the slug to DEACTIVATED in capabilities/auto-register.ts
 * and shipped no block. The boot sync there cleared is_active, visible and
 * x402_enabled, wrote no deactivation_reason and left lifecycle_state alone; it
 * only ever deactivates, so removing the entry does not switch the row back on.
 * The shape before the pause was block 0170's listing: active, visible, on x402,
 * lifecycle 'active', no reason, EUR 2.50.
 *
 * So the block matches exactly what the pause left behind: all three flags off,
 * NO deactivation_reason and lifecycle 'active'. A row with any reason, any
 * other lifecycle (quarantined, draft) or any flag still on is left alone, as is
 * a missing row. It acts once (its own ledger row), so a later quarantine or
 * delisting is never undone. The price is not written.
 *
 * With COBALT_API_KEY unset at that boot, the row is made active but kept off
 * both rails under block 0170's own marker, so 0170 lists it when the key
 * returns.
 *
 * One row at most (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
export const COBALT_RELIST_LEDGER_KEY = "0178_relistCobalt";

const rowsOf = (res: unknown): Array<unknown> => (Array.isArray(res) ? res : []);

export async function runMigration0178_relistCobalt(
  tx: MigrationExecutor,
  keyConfigured: boolean = !hasMissingRequiredCredential(COBALT_SLUG),
): Promise<BlockResult> {
  const startedAt = Date.now();
  const block = "0178_relist_cobalt";
  const done = (outcome: string, rows: number): BlockResult => ({
    block,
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
  const prior = rowsOf(
    await tx.execute(sql`
      SELECT block FROM startup_migration_ledger WHERE block = ${COBALT_RELIST_LEDGER_KEY}
    `),
  );
  if (prior.length > 0) return done("no change (already applied once)", 0);

  let affected: number;
  if (keyConfigured) {
    // One statement, so the relisting never lands without its event.
    affected = rowsOf(
      await tx.execute(sql`
        WITH relisted AS (
          UPDATE capabilities
             SET is_active = true,
                 visible = true,
                 x402_enabled = true,
                 deactivation_reason = NULL,
                 updated_at = now()
           WHERE slug = ${COBALT_SLUG}
             AND is_active = false
             AND visible = false
             AND x402_enabled = false
             AND deactivation_reason IS NULL
             AND lifecycle_state = 'active'
           RETURNING slug
        )
        INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
        SELECT 'capability_promotion', relisted.slug, 1, 'promoted_with_x402',
               ${JSON.stringify({
                 mode: "enforce",
                 dec: "DEC-20261221-C",
                 reason: `Relisted after the billing fix (#1253, #1255), approved by Petter for once it was verified: EUR ${(COBALT_PRICE_CENTS / 100).toFixed(2)} a call on the wallet and x402 rails.`,
                 source: "startup-migration 0178",
               })}::jsonb,
               true
          FROM relisted
        RETURNING capability_slug
      `),
    ).length;
  } else {
    affected = rowsOf(
      await tx.execute(sql`
        UPDATE capabilities
           SET is_active = true,
               deactivation_reason = ${COBALT_WITHDRAWN_MARKER},
               updated_at = now()
         WHERE slug = ${COBALT_SLUG}
           AND is_active = false
           AND visible = false
           AND x402_enabled = false
           AND deactivation_reason IS NULL
           AND lifecycle_state = 'active'
         RETURNING slug
      `),
    ).length;
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${COBALT_RELIST_LEDGER_KEY}, ${String(affected)}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  return done(
    affected === 0
      ? "no change (us-company-data-cobalt is not in the paused shape)"
      : keyConfigured
        ? "relisted us-company-data-cobalt with its promotion event"
        : "COBALT_API_KEY unset; us-company-data-cobalt made active and left to block 0170 to list",
    affected,
  );
}
