import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0186 — list us-medical-device-check and us-vehicle-recall-search once
 * each has been onboarded (2026-12-23).
 *
 * Onboarding (the manual .github/workflows/onboard-capability.yml dispatch)
 * creates every capability dark: visible = false, lifecycle 'validating'. As
 * block 0177 part 2 does for keyword-rank-batch, this lists each row on the
 * first boot after its own onboarding: only the exact dark shape onboarding
 * leaves (is_active, visible = false, lifecycle 'validating', no
 * deactivation_reason) at the manifest price. The listing sets lifecycle
 * 'active', visible and x402_enabled, and the same statement writes the
 * capability_promotion event the quality floor reads.
 *
 * Each tool has its own ledger row, so one can be onboarded before the other.
 * It is written once the capability row exists, listed or not, so a later
 * delisting, quarantine or deletion is never undone. Two capability rows at
 * most; no bulk operation (DEC-20260504-B). Only strings are bound (JSON text
 * cast to jsonb, ints as ::int casts of strings); timestamps come from now()
 * and column defaults (DEC-20260504-A). Run policy every_boot
 * (run-policy.ts): a waiting return is not completion.
 *
 * Numbers 0181 to 0185 (M121 to M125) are reserved by other open branches.
 */
const BLOCK = "0186_listUsDeviceAndRecallTools";

/** Slugs and manifest prices (manifests/<slug>.yaml); a row at any other price is left alone. */
export const US_TOOL_LISTINGS = [
  { slug: "us-medical-device-check", priceCents: 10 },
  { slug: "us-vehicle-recall-search", priceCents: 5 },
] as const;

export const usToolListingLedgerKey = (slug: string): string => `${BLOCK}:${slug}`;

const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);

export async function runMigration0186_listUsDeviceAndRecallTools(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();

  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const outcomes: string[] = [];
  let rows = 0;
  for (const { slug, priceCents } of US_TOOL_LISTINGS) {
    const US_TOOL_LISTING_LEDGER_KEY = usToolListingLedgerKey(slug);
    const prior = rowsOf(
      await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${US_TOOL_LISTING_LEDGER_KEY}`),
    );
    if (prior.length > 0) {
      outcomes.push(`${slug}: already applied once`);
      continue;
    }

    // One statement, so the listing never lands without its event.
    const listed = rowsOf(
      await tx.execute(sql`
        WITH listed AS (
          UPDATE capabilities
             SET lifecycle_state = 'active',
                 visible = true,
                 x402_enabled = true,
                 updated_at = now()
           WHERE slug = ${slug}
             AND is_active = true
             AND visible = false
             AND lifecycle_state = 'validating'
             AND deactivation_reason IS NULL
             AND price_cents = ${String(priceCents)}::int
           RETURNING slug
        )
        INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
        SELECT 'capability_promotion', listed.slug, 1, 'promoted',
               ${JSON.stringify({
                 mode: "enforce",
                 reason: "new tool, listed once at its manifest price on the first boot after onboarding",
                 source: "startup-migration 0186",
               })}::jsonb,
               true
          FROM listed
        RETURNING capability_slug
      `),
    );
    if (listed.length === 0) {
      const row = rowsOf(await tx.execute(sql`SELECT slug FROM capabilities WHERE slug = ${slug}`));
      if (row.length === 0) {
        outcomes.push(`${slug}: waiting, not onboarded yet; nothing written`);
        continue;
      }
    }

    await tx.execute(sql`
      INSERT INTO startup_migration_ledger (block, rows_affected)
      VALUES (${US_TOOL_LISTING_LEDGER_KEY}, ${String(listed.length)}::int)
      ON CONFLICT (block) DO NOTHING
    `);
    rows += listed.length;
    outcomes.push(
      listed.length > 0
        ? `${slug}: listed (active, visible, x402) with its promotion event`
        : `${slug}: exists but not in the dark onboarding shape at the manifest price; left as it is and recorded`,
    );
  }

  return { block: BLOCK, outcome: outcomes.join("; "), rows_affected: rows, duration_ms: Date.now() - startedAt };
}
