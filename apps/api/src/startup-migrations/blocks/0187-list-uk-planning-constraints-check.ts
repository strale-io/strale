import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0187 — list uk-planning-constraints-check, once, after onboarding
 * (2026-12-23). The same shape as block 0177 part 2 (keyword-rank-batch).
 *
 * Onboarding (the manual .github/workflows/onboard-capability.yml dispatch)
 * creates every capability dark: visible = false, lifecycle 'validating'.
 * Until that has happened this block waits and writes nothing. It then lists
 * only the exact dark shape onboarding leaves (is_active, visible = false,
 * lifecycle 'validating', no deactivation_reason) at the manifest price of
 * EUR 0.05: lifecycle 'active', visible and x402_enabled, and in the same
 * statement the capability_promotion event the quality floor reads. The
 * ledger row is written once the capability row exists, listed or not, so a
 * later delisting, quarantine or repricing is never undone.
 *
 * One row at most; no bulk operation (DEC-20260504-B). Only strings are bound
 * (JSON text cast to jsonb, ints as ::int casts of strings); timestamps come
 * from now() and column defaults (DEC-20260504-A). Run policy every_boot
 * (run-policy.ts): a waiting return is not completion, so "once" would skip it
 * for good.
 */
const BLOCK = "0187_listUkPlanningConstraintsCheck";
export const UK_PLANNING_LISTING_LEDGER_KEY = BLOCK;
export const UK_PLANNING_SLUG = "uk-planning-constraints-check";
/** manifests/uk-planning-constraints-check.yaml price_cents; a row at any other price is left alone. */
export const UK_PLANNING_PRICE_CENTS = 5;

const rowsOf = (r: unknown): Record<string, unknown>[] =>
  Array.isArray(r) ? r : ((r as { rows?: Record<string, unknown>[] })?.rows ?? []);

export async function runMigration0187_listUkPlanningConstraintsCheck(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const done = (outcome: string, rows_affected: number): BlockResult => ({
    block: BLOCK,
    outcome,
    rows_affected,
    duration_ms: Date.now() - startedAt,
  });

  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block varchar(128) PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )
  `);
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
         WHERE slug = ${UK_PLANNING_SLUG}
           AND is_active = true
           AND visible = false
           AND lifecycle_state = 'validating'
           AND deactivation_reason IS NULL
           AND price_cents = ${String(UK_PLANNING_PRICE_CENTS)}::int
         RETURNING slug
      )
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
      SELECT 'capability_promotion', listed.slug, 1, 'promoted',
             ${JSON.stringify({
               mode: "enforce",
               dec: "DEC-20260815-A",
               reason:
                 "Listed by operator decision (2026-12-23) at EUR 0.05: planning constraints and flood warnings at a point in England, from three free official sources read under the Open Government Licence. Onboarding verified it against the live sources first; the quality floor stays armed.",
               source: "startup-migration 0187",
             })}::jsonb,
             true
        FROM listed
      RETURNING capability_slug
    `),
  ).length;

  const rowExists =
    rowsOf(await tx.execute(sql`SELECT 1 AS present FROM capabilities WHERE slug = ${UK_PLANNING_SLUG}`)).length > 0;
  if (!rowExists) return done("waiting, not onboarded yet; nothing written", 0);
  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${String(listed)}::int)
    ON CONFLICT (block) DO NOTHING
  `);
  return listed > 0
    ? done("listed (active, visible, x402) with its promotion event", listed)
    : done("exists but not in the dark onboarding shape at EUR 0.05; left as it is and recorded", 0);
}
