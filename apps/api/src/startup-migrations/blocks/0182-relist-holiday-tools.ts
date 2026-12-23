import { sql } from "drizzle-orm";
import { getDirectExecutor } from "../../capabilities/index.js";
import { PUBLIC_HOLIDAYS_PROVENANCE } from "../../lib/public-holidays.js";
import type { MigrationExecutor, BlockResult } from "../types.js";
import { VENDOR_TERMS_TOOLS_0181 } from "./0181-pause-vendor-terms-tools.js";

/**
 * Block 0182 — relist the three holiday tools block 0181 paused, on their new
 * source (2026-12-23).
 *
 * Petter paused `public-holiday-lookup`, `holiday-calendar` and
 * `business-day-check` "until their sources are replaced"
 * (docs/strategy/2026-12-23-founder-approvals.md). They now read a table that
 * ships with the API, generated from the MIT-licensed vacanza/holidays library
 * (terms quoted in lib/vendor-terms.data.json). `brazilian-company-data`, the
 * fourth tool, stays paused.
 *
 * The same change removes the three DEACTIVATED entries (auto-register.ts).
 * That sync only ever deactivates, so the rows need switching back on here.
 *
 * Per tool, two conditions:
 *
 * 1. The running build answers from the new source. The registered executor is
 *    called on a fixed input; it reads only the bundled table, so this needs no
 *    network. Its answer must be right (25 December 2026 in Sweden) and carry
 *    the table's licence link. If not, the tool stays off, the outcome names
 *    it, no ledger row is written, and the next boot tries again.
 * 2. The row is exactly what the pause left: all three flags off, lifecycle
 *    'active', and the reason block 0181 wrote, compared in full against that
 *    block's own constant. A row with any other reason, or none, another
 *    lifecycle or a flag still on is left alone and named in the outcome.
 *
 * It acts once per tool (its own ledger row each), so a later quarantine or
 * delisting is never undone. Block 0181 runs first on every boot and matches
 * nothing here: before this block the reason is already set, after it the
 * flags are on.
 *
 * freshness_category moves with the source: the answers no longer come from a
 * live call, and the boot manifest sync does not write that column.
 *
 * Solutions 0181 withheld stay withheld, and the outcome counts them. That
 * block does not record which rails a bundle was sold on, so this one cannot
 * restore it faithfully; none in the repository's catalogue has these steps.
 *
 * Three rows at most (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
type Answer = { output: Record<string, unknown>; provenance: Record<string, unknown> };
const isChristmas2026 = (h: unknown) => (h as { date?: string }).date === "2026-12-25";

const PROBES_0182: readonly { slug: string; input: Record<string, unknown>; right: (o: Record<string, unknown>) => boolean }[] = [
  {
    slug: "public-holiday-lookup",
    input: { country_code: "SE", year: 2026 },
    right: (o) => Array.isArray(o.holidays) && o.holidays.some(isChristmas2026),
  },
  {
    slug: "holiday-calendar",
    input: { country_code: "SE", year: 2026 },
    right: (o) => Array.isArray(o.holidays) && o.holidays.some(isChristmas2026),
  },
  {
    slug: "business-day-check",
    input: { country_code: "SE", date: "2026-12-25" },
    right: (o) => o.is_business_day === false,
  },
];

export const RELISTED_SLUGS_0182: readonly string[] = PROBES_0182.map((p) => p.slug);
export const relistLedgerKey0182 = (slug: string) => `0182_relist:${slug}`;

/** Whether the executor this build registered answers rightly from the bundled holiday table. */
export async function answersFromBundledTable(slug: string): Promise<boolean> {
  const probe = PROBES_0182.find((p) => p.slug === slug);
  const executor = getDirectExecutor(slug);
  if (!probe || !executor) return false;
  try {
    const { output, provenance } = (await executor({ ...probe.input })) as unknown as Answer;
    return provenance.license_url === PUBLIC_HOLIDAYS_PROVENANCE.license_url && probe.right(output);
  } catch {
    // The outcome names the tool as not relisted; it stays off sale.
    return false;
  }
}

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0182_relistHolidayTools(
  tx: MigrationExecutor,
  onNewSource: (slug: string) => Promise<boolean> = answersFromBundledTable,
): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const relisted: string[] = [];
  const leftAlone: string[] = [];
  const notOnNewSource: string[] = [];
  let withheld = 0;
  for (const slug of RELISTED_SLUGS_0182) {
    const paused = VENDOR_TERMS_TOOLS_0181.find((t) => t.slug === slug);
    if (!paused) continue;
    const HOLIDAY_RELIST_LEDGER_KEY = relistLedgerKey0182(slug);
    const prior = rowsOf(await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${HOLIDAY_RELIST_LEDGER_KEY}`));
    if (prior.length > 0) continue;
    if (!(await onNewSource(slug))) {
      notOnNewSource.push(slug);
      continue;
    }
    // One statement, so a relisting never lands without its event.
    const rows = rowsOf(
      await tx.execute(sql`
        WITH relisted AS (
          UPDATE capabilities
             SET is_active = true,
                 visible = true,
                 x402_enabled = true,
                 deactivation_reason = NULL,
                 freshness_category = 'reference-data',
                 updated_at = now()
           WHERE slug = ${slug}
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
                 dec: "DEC-20261023-A",
                 reason:
                   "Relisted on the wallet and x402 rails: its holidays now come from a source whose terms cover paid use, the condition Petter set when pausing it on 2026-12-23.",
                 source: "startup-migration 0182",
               })}::jsonb,
               true
          FROM relisted
        RETURNING capability_slug
      `),
    );
    (rows.length > 0 ? relisted : leftAlone).push(slug);
    withheld += rowsOf(
      await tx.execute(sql`SELECT id FROM solutions WHERE deactivation_reason = ${paused.solutionReason}`),
    ).length;
    await tx.execute(sql`
      INSERT INTO startup_migration_ledger (block, rows_affected)
      VALUES (${HOLIDAY_RELIST_LEDGER_KEY}, ${String(rows.length)}::int)
      ON CONFLICT (block) DO NOTHING
    `);
  }

  const parts = [
    ...(relisted.length > 0 ? [`relisted ${relisted.join(", ")}`] : []),
    ...(leftAlone.length > 0 ? [`left alone, not in the shape block 0181 left: ${leftAlone.join(", ")}`] : []),
    ...(notOnNewSource.length > 0
      ? [`NOT relisted, this build does not answer from the new holiday source: ${notOnNewSource.join(", ")}`]
      : []),
    ...(withheld > 0 ? [`${withheld} solution(s) still withheld by block 0181, relist by hand`] : []),
  ];
  return {
    block: "0182_relistHolidayTools",
    outcome: parts.length > 0 ? parts.join("; ") : "no change (already applied once for each tool)",
    rows_affected: relisted.length,
    duration_ms: Date.now() - startedAt,
  };
}
