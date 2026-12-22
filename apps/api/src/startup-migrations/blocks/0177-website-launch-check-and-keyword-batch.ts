import { sql } from "drizzle-orm";
import { isServableCapability } from "../../lib/x402-eligibility.js";
import {
  WEBSITE_LAUNCH_CHECK_ROW_0177,
  WEBSITE_LAUNCH_CHECK_STEPS_0177,
} from "../data/website-launch-check-0177.js";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0177 — put the two web additions of PR #1260 on sale once they can
 * run (2026-12-22, research triage items 6 and 7, DEC-20261220-B layer 3).
 * Two independent parts, each every boot until it acts and then once, each
 * with its own exact ledger key. One block number for both, so the PR takes
 * no more than 0177 / M117.
 *
 * Part 1 (ledger key BLOCK): the website-launch-check bundle.
 * Production's bundles come only from the manual seed (db/seed-solutions.ts),
 * a catalogue-wide write, and the admin create-solution route drops
 * gate_condition, which this bundle needs: its first step refunds a site that
 * cannot be reached. So this part inserts the one row and its eight steps,
 * from frozen literals (data/website-launch-check-0177.ts, equal to the
 * catalogue entry by test), with the columns the seed's insert writes.
 *  - A row with this slug already exists (seeded by hand): nothing is
 *    written to it, and the ledger is recorded.
 *  - Any of the eight components is missing or not servable (the shared
 *    isServableCapability predicate the solution executor applies per step):
 *    nothing is written, and a later boot looks again.
 *  - Otherwise one statement inserts the solution (guarded on NOT EXISTS) and
 *    its steps, gate_condition included. x402_enabled is set when both sibling
 *    web bundles (page-seo-check, competitor-read) are active and on x402, as
 *    they have been since block 0092; otherwise it is left off.
 *
 * Part 2 (ledger key KEYWORD_BATCH_LISTING_LEDGER_KEY): list keyword-rank-batch.
 * Onboarding (the manual .github/workflows/onboard-capability.yml dispatch)
 * creates every capability dark: visible = false, lifecycle 'validating',
 * waiting for a green week in the scheduled harness. The harness never runs a
 * paid capability (DEC-20260503-B), so automatic promotion can never reach
 * this one, as for officer-pep-screen (block 0162) and us-company-data-cobalt
 * (block 0170). Every keyword is answered by keyword-rank-check's own ranking
 * code (capabilities/lib/keyword-rank.ts), which serves production traffic on
 * both rails. Only the exact dark shape onboarding leaves is listed
 * (is_active, visible = false, lifecycle 'validating', no
 * deactivation_reason) at the manifest price of EUR 0.20; the listing sets
 * lifecycle 'active', visible and x402_enabled, and in the same statement
 * writes the capability_promotion event the quality floor reads. The ledger
 * row is written once the capability row exists, listed or not.
 *
 * With both ledger rows written, every later boot is a no-op, so a later
 * delisting, quarantine or deletion is never undone. At most one solution, its
 * eight steps and one capability row; no bulk operation (DEC-20260504-B).
 * Only strings are bound (JSON text cast to jsonb, ints as ::int casts of
 * strings); timestamps come from now() and column defaults (DEC-20260504-A).
 * Run policy every_boot (run-policy.ts): a waiting return is not completion,
 * so "once" would skip it for good.
 */
const BLOCK = "0177_websiteLaunchCheckAndKeywordBatch";
export const WEBSITE_LAUNCH_CHECK_LEDGER_KEY = BLOCK;
export const KEYWORD_BATCH_LISTING_LEDGER_KEY = "0177_listKeywordRankBatch";
export const WEBSITE_LAUNCH_CHECK_SLUG = WEBSITE_LAUNCH_CHECK_ROW_0177.slug;
/** The sibling web bundles whose x402 listing this bundle follows. */
export const WEBSITE_LAUNCH_CHECK_SIBLINGS = ["page-seo-check", "competitor-read"] as const;
export const WEBSITE_LAUNCH_CHECK_COMPONENTS: readonly string[] = WEBSITE_LAUNCH_CHECK_STEPS_0177.map(
  (s) => s.capability_slug,
);
export const KEYWORD_RANK_BATCH_SLUG = "keyword-rank-batch";
/** manifests/keyword-rank-batch.yaml price_cents; a row at any other price is left alone. */
export const KEYWORD_RANK_BATCH_PRICE_CENTS = 20;

const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);

export async function runMigration0177_websiteLaunchCheckAndKeywordBatch(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  // migration-data: apps/api/src/startup-migrations/data/website-launch-check-0177.ts
  const startedAt = Date.now();

  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  // ── Part 1: the website-launch-check bundle ───────────────────────────────
  const insertBundle = async (): Promise<[string, number]> => {
    const prior = rowsOf(
      await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}`),
    );
    if (prior.length > 0) return ["website-launch-check: already applied once", 0];
    const recordLedger = (rows: number) =>
      tx.execute(sql`
        INSERT INTO startup_migration_ledger (block, rows_affected)
        VALUES (${BLOCK}, ${String(rows)}::int)
        ON CONFLICT (block) DO NOTHING
      `);

    const existing = rowsOf(
      await tx.execute(sql`SELECT slug FROM solutions WHERE slug = ${WEBSITE_LAUNCH_CHECK_SLUG}`),
    );
    if (existing.length > 0) {
      await recordLedger(0);
      return ["website-launch-check: already exists (seeded by hand); left as it is and recorded", 0];
    }

    const components = sql.join(WEBSITE_LAUNCH_CHECK_COMPONENTS.map((s) => sql`${s}`), sql`, `);
    const caps = rowsOf<{ slug: string; is_active: boolean; visible: boolean; lifecycle_state: string }>(
      await tx.execute(sql`
        SELECT slug, is_active, visible, lifecycle_state FROM capabilities WHERE slug IN (${components})
      `),
    );
    const servable = new Set(
      caps
        .filter((c) =>
          isServableCapability({ isActive: c.is_active, visible: c.visible, lifecycleState: c.lifecycle_state }),
        )
        .map((c) => c.slug),
    );
    const notReady = WEBSITE_LAUNCH_CHECK_COMPONENTS.filter((s) => !servable.has(s));
    if (notReady.length > 0) {
      return [`website-launch-check: waiting, components not servable yet (${notReady.join(", ")}); nothing written`, 0];
    }

    const siblings = sql.join(WEBSITE_LAUNCH_CHECK_SIBLINGS.map((s) => sql`${s}`), sql`, `);
    const inserted = rowsOf<{ x402_enabled: boolean }>(
      await tx.execute(sql`
        WITH sol AS (
          INSERT INTO solutions (
            slug, name, description, long_description, agent_description, category,
            price_cents, component_sum_cents, value_tier, maintenance_level, geography,
            input_schema, example_input, example_output, target_audience, marketing_name,
            transparency_tag, extends_with, compliance_coverage, display_order, x402_enabled
          )
          SELECT r.slug, r.name, r.description, r.long_description, r.agent_description, r.category,
                 r.price_cents, r.component_sum_cents, r.value_tier, r.maintenance_level, r.geography,
                 r.input_schema, r.example_input, r.example_output, r.target_audience, r.marketing_name,
                 r.transparency_tag, r.extends_with, r.compliance_coverage, r.display_order,
                 (SELECT count(*) FROM solutions sib
                   WHERE sib.slug IN (${siblings})
                     AND sib.is_active = true
                     AND sib.x402_enabled = true) = ${String(WEBSITE_LAUNCH_CHECK_SIBLINGS.length)}::int
            FROM jsonb_populate_record(NULL::solutions, ${JSON.stringify(WEBSITE_LAUNCH_CHECK_ROW_0177)}::jsonb) r
           WHERE NOT EXISTS (SELECT 1 FROM solutions WHERE slug = ${WEBSITE_LAUNCH_CHECK_SLUG})
          RETURNING id, x402_enabled
        )
        INSERT INTO solution_steps (
          solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition
        )
        -- A JSON null (gate_condition, parallel_group) populates as SQL NULL, which the
        -- solution executor reads as "no gate"; the PGlite test asserts IS NULL.
        SELECT sol.id, st.capability_slug, st.step_order, st.can_parallel, st.parallel_group,
               st.input_map, st.gate_condition
          FROM sol, jsonb_populate_recordset(NULL::solution_steps, ${JSON.stringify(WEBSITE_LAUNCH_CHECK_STEPS_0177)}::jsonb) st
        RETURNING (SELECT x402_enabled FROM sol) AS x402_enabled
      `),
    );
    const stepRows = inserted.length;
    const onX402 = inserted[0]?.x402_enabled === true;
    await recordLedger(stepRows > 0 ? 1 : 0);
    if (stepRows === 0) return ["website-launch-check: appeared during this boot; left as it is and recorded", 0];
    return [
      `website-launch-check: inserted with ${stepRows} steps${onX402 ? ", on x402" : "; x402 left off (a sibling web bundle is off x402)"}`,
      1,
    ];
  };

  // ── Part 2: list keyword-rank-batch ────────────────────────────────────────
  const listBatch = async (): Promise<[string, number]> => {
    const prior = rowsOf(
      await tx.execute(
        sql`SELECT block FROM startup_migration_ledger WHERE block = ${KEYWORD_BATCH_LISTING_LEDGER_KEY}`,
      ),
    );
    if (prior.length > 0) return ["keyword-rank-batch: already applied once", 0];

    // One statement, so the listing never lands without its event.
    const listed = rowsOf(
      await tx.execute(sql`
        WITH listed AS (
          UPDATE capabilities
             SET lifecycle_state = 'active',
                 visible = true,
                 x402_enabled = true,
                 updated_at = now()
           WHERE slug = ${KEYWORD_RANK_BATCH_SLUG}
             AND is_active = true
             AND visible = false
             AND lifecycle_state = 'validating'
             AND deactivation_reason IS NULL
             AND price_cents = ${String(KEYWORD_RANK_BATCH_PRICE_CENTS)}::int
           RETURNING slug
        )
        INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
        SELECT 'capability_promotion', listed.slug, 1, 'promoted',
               ${JSON.stringify({
                 mode: "enforce",
                 dec: "DEC-20261220-B",
                 reason:
                   "Listed by operator decision under DEC-20261220-B (research triage item 6, 2026-12-22): ten keywords for one domain at EUR 0.20, each answered by keyword-rank-check's ranking code, which serves production traffic. The scheduled harness never runs a paid capability, so the automatic green week cannot happen; the quality floor stays armed. Tests in PR #1260.",
                 source: "startup-migration 0177",
               })}::jsonb,
               true
          FROM listed
        RETURNING capability_slug
      `),
    ).length;

    const rowExists =
      rowsOf(
        await tx.execute(sql`SELECT 1 AS present FROM capabilities WHERE slug = ${KEYWORD_RANK_BATCH_SLUG}`),
      ).length > 0;
    if (!rowExists) return ["keyword-rank-batch: waiting, not onboarded yet; nothing written", 0];
    await tx.execute(sql`
      INSERT INTO startup_migration_ledger (block, rows_affected)
      VALUES (${KEYWORD_BATCH_LISTING_LEDGER_KEY}, ${String(listed)}::int)
      ON CONFLICT (block) DO NOTHING
    `);
    return [
      listed > 0
        ? "keyword-rank-batch: listed (active, visible, x402) with its promotion event"
        : "keyword-rank-batch: exists but not in the dark onboarding shape at EUR 0.20; left as it is and recorded",
      listed,
    ];
  };

  const [bundleOutcome, bundleRows] = await insertBundle();
  const [batchOutcome, batchRows] = await listBatch();
  return {
    block: BLOCK,
    outcome: `${bundleOutcome}. ${batchOutcome}`,
    rows_affected: bundleRows + batchRows,
    duration_ms: Date.now() - startedAt,
  };
}
