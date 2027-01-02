import { sql } from "drizzle-orm";
import { getDirectExecutor } from "../../capabilities/index.js";
import type { MigrationExecutor, BlockResult } from "../types.js";
import { VENDOR_TERMS_TOOLS_0181 } from "./0181-pause-vendor-terms-tools.js";
import { shippedManifest } from "./0182-relist-holiday-tools.js";

/**
 * Block 0232: put brazilian-company-data back on sale, reading OpenCNPJ
 * (2027-01-02).
 *
 * Block 0181 paused it because ReceitaWS's terms forbid resale. The executor
 * has read OpenCNPJ since 2026-12-23, whose FAQ allows commercial use and does
 * not name resale. Petter accepted that source in session on 2027-01-02 ("Yes,
 * cover them", DEC-20270102-D, DQ-54), which "puts the Brazilian company lookup
 * back on".
 *
 * The same change removes the DEACTIVATED entry (auto-register.ts). That sync
 * only ever deactivates, so the row needs switching back on here. Same shape as
 * block 0182, with three conditions:
 *
 * 1. The running build has the executor. While the entry is in DEACTIVATED,
 *    auto-register does not load it, so an older build fails this. No call to
 *    OpenCNPJ is made at boot; that it still answers was checked by hand on
 *    2027-01-02, and the scheduled tests check it from then on.
 * 2. The tool's manifest can be read and no longer calls it unavailable. Its
 *    description, data source and input schema go in with the flags, in the
 *    same statement: the boot text sync writes them too, but only once the API
 *    is already listening.
 *    If 1 or 2 fails, the tool stays off, no ledger row is written, and the
 *    next boot tries again.
 * 3. The row is exactly what the pause left: all three flags off, lifecycle
 *    'active', and block 0181's own reason, compared in full. Any other row is
 *    left alone, the outcome says so, and the ledger row is written: it needs a
 *    look by hand.
 *
 * It acts once (its own ledger row), so a later quarantine or delisting is
 * never undone. Block 0181 runs first on every boot and matches nothing here:
 * before this block the reason is already set, after it the flags are on.
 *
 * Price (5 cents) and daily ceiling (180) are as they were: the pause did not
 * touch them, and neither does this.
 *
 * Solutions 0181 withheld stay withheld, and the outcome counts them: that
 * block does not record which rails a bundle was sold on. None in the
 * repository's catalogue has this step.
 *
 * One row at most (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
export const RELISTED_SLUG_0232 = "brazilian-company-data";
export const RELIST_LEDGER_KEY_0232 = `0232_relist:${RELISTED_SLUG_0232}`;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0232_relistBrazilianCompanyData(
  tx: MigrationExecutor,
  manifestOf: typeof shippedManifest = shippedManifest,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const done = (outcome: string, rows_affected = 0): BlockResult => ({
    block: "0232_relistBrazilianCompanyData",
    outcome,
    rows_affected,
    duration_ms: Date.now() - startedAt,
  });

  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);
  const prior = rowsOf(await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${RELIST_LEDGER_KEY_0232}`));
  if (prior.length > 0) return done("no change (already applied once)");

  const paused = VENDOR_TERMS_TOOLS_0181.find((t) => t.slug === RELISTED_SLUG_0232)!;
  if (!getDirectExecutor(RELISTED_SLUG_0232)) {
    return done(`NOT relisted, this build does not load ${RELISTED_SLUG_0232}; the next boot tries again`);
  }
  const text = await manifestOf(RELISTED_SLUG_0232);
  if (!text || /unavailable/i.test(text.description)) {
    return done("NOT relisted, its manifest could not be read or still calls it unavailable; the next boot tries again");
  }

  // One statement, so a relisting never lands without its event.
  const relisted = rowsOf(
    await tx.execute(sql`
      WITH relisted AS (
        UPDATE capabilities
           SET is_active = true,
               visible = true,
               x402_enabled = true,
               deactivation_reason = NULL,
               description = ${text.description},
               data_source = ${text.data_source},
               input_schema = ${JSON.stringify(text.input_schema)}::jsonb,
               updated_at = now()
         WHERE slug = ${RELISTED_SLUG_0232}
           AND is_active = false
           AND visible = false
           AND x402_enabled = false
           AND deactivation_reason = ${paused.capabilityReason}
           AND lifecycle_state = 'active'
         RETURNING slug
      )
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
      SELECT 'capability_promotion', relisted.slug, 1, 'promoted_with_x402',
             ${JSON.stringify({
               mode: "enforce",
               dec: "DEC-20270102-D",
               reason:
                 "Relisted on the wallet and x402 rails: it reads OpenCNPJ instead of ReceitaWS, and Petter accepted that source on 2027-01-02.",
               source: "startup-migration 0232",
             })}::jsonb,
             true
        FROM relisted
      RETURNING capability_slug
    `),
  ).length;
  const withheld = rowsOf(
    await tx.execute(sql`SELECT id FROM solutions WHERE deactivation_reason = ${paused.solutionReason}`),
  ).length;
  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${RELIST_LEDGER_KEY_0232}, ${String(relisted)}::int)
    ON CONFLICT (block) DO NOTHING
  `);

  const outcome = relisted > 0
    ? `relisted ${RELISTED_SLUG_0232}`
    : `NOT relisted, the row is not as block 0181 left it: ${RELISTED_SLUG_0232}; recorded as done, so no later boot tries again: check by hand`;
  return done(withheld > 0 ? `${outcome}; ${withheld} solution(s) still withheld by block 0181, relist by hand` : outcome, relisted);
}
