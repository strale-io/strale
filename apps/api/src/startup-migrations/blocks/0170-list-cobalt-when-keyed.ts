import { sql } from "drizzle-orm";
import { hasMissingRequiredCredential } from "../../lib/dependency-manifest.js";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0170 — list us-company-data-cobalt only while COBALT_API_KEY is set
 * (2026-12-21, DEC-20261221-C).
 *
 * Petter approved selling Cobalt Intelligence's US Secretary of State lookup
 * at EUR 2.50 a call on both rails, with Strale's Cobalt spend capped at 25
 * lookups a month (lib/vendor-monthly-cap.ts), and activation only once he
 * has set COBALT_API_KEY in Railway. Railway restarts the service when a
 * variable changes, so a boot-time check sees the key as soon as it matters.
 *
 * Whether the key is set is read through hasMissingRequiredCredential, the
 * same predicate /v1/do and the x402 gateway use to refuse the call before
 * payment (the Cobalt provider in lib/dependency-manifest.ts carries
 * credentialsRequired), so listing and serving answer one question.
 *
 * With the key set:
 *  1. Once (ledger key COBALT_LISTING_LEDGER_KEY), the capability row is
 *     listed at the approved price: lifecycle 'active', visible,
 *     x402_enabled, price_cents 250, marker cleared. It matches the row in
 *     whatever state onboarding or an earlier boot left it (dark or listed,
 *     x402 on or off, lifecycle 'validating', 'probation' or 'active'), as
 *     long as it is active and carries no deactivation reason other than this
 *     block's own COBALT_WITHDRAWN_MARKER. A dark row that carries
 *     x402_enabled = true is withdrawn and marked by a boot without the key;
 *     the first listing must still happen on the first boot with it (review
 *     of PR #1239). A suspended (quarantined) or 'draft' row, or a row
 *     withdrawn for another reason, is never listed. This step runs before
 *     the re-list below, which would otherwise clear the marker first. The price is written here because onboarding never
 *     updates the price of a row that exists, and a dark row from an earlier
 *     onboarding may carry the old EUR 2.00 (production read it dark on
 *     2026-09-03, DQ-30); being part of the once-only listing, it never
 *     overrides a later deliberate price change. As for officer-pep-screen
 *     (block 0162), the scheduled harness never runs a paid capability
 *     (DEC-20260503-B), so the automatic green week cannot list it; the
 *     listing writes the capability_promotion event the quality floor starts
 *     its window at, and the floor stays armed. The ledger row is written
 *     only once the capability row exists with the key set, so onboarding
 *     before or after the key both work, and a later quarantine is never
 *     undone.
 *  2. A row this block withdrew earlier (deactivation_reason is exactly
 *     COBALT_WITHDRAWN_MARKER) is listed again, x402 included, and the marker
 *     is cleared. A row withdrawn for any other reason is never touched.
 *
 * Without the key: a row offered on either surface (visible or
 * x402_enabled) with no deactivation reason is withdrawn from both and
 * marked COBALT_WITHDRAWN_MARKER, so the catalogue never offers a tool every
 * rail would refuse.
 *
 * Every write is scoped to one slug and guarded, so a re-run writes 0 rows.
 * One row at most; no bulk operation (DEC-20260504-B). Only strings are
 * bound; no Date reaches a sql template (DEC-20260504-A).
 */
export const COBALT_SLUG = "us-company-data-cobalt";
/** The price Petter approved (DEC-20261221-C); the first listing writes it. */
export const COBALT_PRICE_CENTS = 250;
/** startup_migration_ledger key that makes the first listing happen once. */
export const COBALT_LISTING_LEDGER_KEY = "0170_listCobalt";
/** deactivation_reason this block sets, and the only one it clears. */
export const COBALT_WITHDRAWN_MARKER = "env: COBALT_API_KEY unset (block 0170, DEC-20261221-C)";

const rowsOf = (res: unknown): Array<unknown> => (Array.isArray(res) ? res : []);

export async function runMigration0170_listCobaltWhenKeyed(
  tx: MigrationExecutor,
  keyConfigured: boolean = !hasMissingRequiredCredential(COBALT_SLUG),
): Promise<BlockResult> {
  const startedAt = Date.now();
  const block = "0170_list_cobalt_when_keyed";

  if (!keyConfigured) {
    const withdrawn = rowsOf(
      await tx.execute(sql`
        UPDATE capabilities
           SET visible = false,
               x402_enabled = false,
               deactivation_reason = ${COBALT_WITHDRAWN_MARKER},
               updated_at = now()
         WHERE slug = ${COBALT_SLUG}
           AND deactivation_reason IS NULL
           AND (visible = true OR x402_enabled = true)
         RETURNING slug
      `),
    ).length;
    return {
      block,
      outcome:
        withdrawn === 0
          ? "COBALT_API_KEY unset; nothing listed, nothing to withdraw"
          : "COBALT_API_KEY unset; withdrew us-company-data-cobalt from the catalogue and x402",
      rows_affected: withdrawn,
      duration_ms: Date.now() - startedAt,
    };
  }

  // 1. List the dark onboarding row once (before the re-list, see above).
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);
  const listedBefore =
    rowsOf(
      await tx.execute(sql`
        SELECT block FROM startup_migration_ledger WHERE block = ${COBALT_LISTING_LEDGER_KEY}
      `),
    ).length > 0;
  let listed = 0;
  if (!listedBefore) {
    // One statement, so the listing never lands without its event.
    listed = rowsOf(
      await tx.execute(sql`
        WITH listed AS (
          UPDATE capabilities
             SET lifecycle_state = 'active',
                 visible = true,
                 x402_enabled = true,
                 price_cents = ${String(COBALT_PRICE_CENTS)}::int,
                 deactivation_reason = NULL,
                 updated_at = now()
           WHERE slug = ${COBALT_SLUG}
             AND is_active = true
             AND lifecycle_state IN ('validating', 'probation', 'active')
             AND (deactivation_reason IS NULL OR deactivation_reason = ${COBALT_WITHDRAWN_MARKER})
           RETURNING slug
        )
        INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
        SELECT 'capability_promotion', listed.slug, 1, 'promoted',
               ${JSON.stringify({
                 mode: "enforce",
                 dec: "DEC-20261221-C",
                 reason:
                   "Listed by founder decision DEC-20261221-C (Petter, 2026-12-21): Cobalt Intelligence US Secretary of State lookup at EUR 2.50 a call on the wallet and x402 rails, Strale's Cobalt spend capped at 25 lookups a month, listed once COBALT_API_KEY is set. The scheduled harness never runs a paid capability, so the automatic green week cannot happen; the quality floor stays armed.",
                 source: "startup-migration 0170",
               })}::jsonb,
               true
          FROM listed
        RETURNING capability_slug
      `),
    ).length;
    const rowExists =
      rowsOf(
        await tx.execute(sql`
          SELECT 1 AS present FROM capabilities WHERE slug = ${COBALT_SLUG}
        `),
      ).length > 0;
    if (rowExists) {
      await tx.execute(sql`
        INSERT INTO startup_migration_ledger (block, rows_affected)
        VALUES (${COBALT_LISTING_LEDGER_KEY}, ${String(listed)}::int)
        ON CONFLICT (block) DO NOTHING
      `);
    }
  }

  // 2. Re-list a row this block withdrew while the key was unset.
  const relisted = rowsOf(
    await tx.execute(sql`
      UPDATE capabilities
         SET visible = true,
             x402_enabled = true,
             deactivation_reason = NULL,
             updated_at = now()
       WHERE slug = ${COBALT_SLUG}
         AND is_active = true
         AND deactivation_reason = ${COBALT_WITHDRAWN_MARKER}
       RETURNING slug
    `),
  ).length;

  const total = relisted + listed;
  return {
    block,
    outcome:
      total === 0
        ? "COBALT_API_KEY set; nothing to list (already listed, withdrawn for another reason, or not onboarded yet)"
        : `COBALT_API_KEY set; listed us-company-data-cobalt (${listed} first listing, ${relisted} re-listed)`,
    rows_affected: total,
    duration_ms: Date.now() - startedAt,
  };
}
