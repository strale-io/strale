import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0186 — list us-medical-device-check once, after onboarding and once its
 * own tests are green (2026-12-23).
 *
 * Why not the automatic promotion job (jobs/capability-promotion.ts): it
 * cannot reach this tool. It needs 40 test results inside seven days
 * (lib/capability-promotion.ts minTests). The tool is cost_class free_quota,
 * because openFDA allows 1,000 keyless requests a day, and the scheduler runs
 * each live suite of such a tool at most once in 24 hours. Five suites give at
 * most 35 results in seven days. Block 0112 met the same limit. Tools with
 * cost_class free_unlimited, us-vehicle-recall-search among them, run hourly and
 * are left to that job.
 *
 * Authority: DEC-20260815-A (promotion is delegated) and DEC-20261223-A (new
 * tools that meet its conditions). Evidence: the executor answered live from
 * openFDA on 2026-12-23, and the block itself waits for the platform's own
 * evidence, so a failed or half-finished onboarding is never listed:
 *   - the exact dark shape onboarding leaves (active, not visible, lifecycle
 *     'validating', no deactivation_reason) at the manifest price;
 *   - what checkReadiness asks of the row: latency, transparency tag, both
 *     schemas, reliability for every output field, an active limitation;
 *   - all five generated suites present and active, each with its most recent
 *     result a pass, no older than three days (edge_case: seven; it runs every 72 hours).
 * 'hook_failed', and anything else that is not ready, is waiting: nothing is
 * written and the next boot looks again.
 *
 * The ledger row is written with the listing, or when the row has left the
 * onboarding shape by another route (listed, suspended or switched off), so a
 * later delisting, quarantine or decision is never undone. One capability row
 * at most; no bulk operation (DEC-20260504-B). Only strings are bound
 * (DEC-20260504-A). Run policy every_boot (run-policy.ts): a waiting return is
 * not completion.
 *
 * Numbers 0181 to 0184 (M121 to M124) are reserved by other open branches.
 */
const BLOCK = "0186_listUsMedicalDeviceCheck";
const SLUG = "us-medical-device-check";
/** The manifest price (manifests/us-medical-device-check.yaml). */
export const LISTING_PRICE_CENTS_0186 = 10;
/** The five suite types onboarding generates (lib/onboarding-pipeline.ts). */
export const REQUIRED_SUITES_0186 = ["known_answer", "schema_check", "negative", "edge_case", "dependency_health"] as const;

const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);

export async function runMigration0186_listUsMedicalDeviceCheck(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const done = (outcome: string, rows_affected = 0): BlockResult => ({
    block: BLOCK,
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
  const prior = rowsOf(await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}`));
  if (prior.length > 0) return done("no change (already applied once; a later delisting is not undone)");

  // One statement, so the listing never lands without its event.
  const listed = rowsOf(
    await tx.execute(sql`
      WITH listed AS (
        UPDATE capabilities AS c
           SET lifecycle_state = 'active',
               visible = true,
               x402_enabled = true,
               updated_at = now()
         WHERE c.slug = ${SLUG}
           AND c.is_active = true
           AND c.visible = false
           AND c.lifecycle_state = 'validating'
           AND c.deactivation_reason IS NULL
           AND c.price_cents = ${String(LISTING_PRICE_CENTS_0186)}::int
           AND c.avg_latency_ms IS NOT NULL
           AND c.transparency_tag IS NOT NULL
           AND jsonb_typeof(c.input_schema->'properties') = 'object'
           AND c.input_schema->'properties' <> '{}'::jsonb
           AND jsonb_typeof(c.output_schema->'properties') = 'object'
           AND c.output_schema->'properties' <> '{}'::jsonb
           AND jsonb_typeof(c.output_field_reliability) = 'object'
           AND NOT EXISTS (
             SELECT 1 FROM jsonb_object_keys(c.output_schema->'properties') AS field(name)
              WHERE c.output_field_reliability->field.name IS NULL
           )
           AND EXISTS (
             SELECT 1 FROM capability_limitations l WHERE l.capability_slug = c.slug AND l.active = true
           )
           AND NOT EXISTS (
             SELECT 1
               FROM jsonb_array_elements_text(${JSON.stringify(REQUIRED_SUITES_0186)}::jsonb) AS needed(test_type)
              WHERE NOT EXISTS (
                SELECT 1
                  FROM test_suites ts
                  JOIN LATERAL (
                    SELECT tr.passed, tr.executed_at
                      FROM test_results tr
                     WHERE tr.test_suite_id = ts.id
                     ORDER BY tr.executed_at DESC
                     LIMIT 1
                  ) latest ON true
                 WHERE ts.capability_slug = c.slug
                   AND ts.test_type = needed.test_type
                   AND ts.active = true
                   AND latest.passed = true
                   AND latest.executed_at > now() - CASE needed.test_type
                         WHEN 'edge_case' THEN INTERVAL '7 days' ELSE INTERVAL '3 days' END
              )
           )
         RETURNING c.slug
      )
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
      SELECT 'capability_promotion', listed.slug, 1, 'promoted_with_x402',
             ${JSON.stringify({
               mode: "enforce",
               reason: "new tool, listed once after onboarding with its five suites green; free_quota pacing keeps it below the promotion job's 40-result floor",
               dec: "DEC-20261223-A",
               source: "startup-migration 0186",
             })}::jsonb,
             true
        FROM listed
      RETURNING capability_slug
    `),
  );

  if (listed.length === 0) {
    const [row] = rowsOf<{ settled: boolean }>(
      await tx.execute(sql`
        SELECT (is_active = false
                OR visible = true
                OR deactivation_reason IS NOT NULL
                OR lifecycle_state NOT IN ('draft', 'validating', 'hook_failed')) AS settled
          FROM capabilities WHERE slug = ${SLUG}
      `),
    );
    if (!row) return done("waiting: not onboarded yet; nothing written");
    if (!row.settled) return done("waiting: onboarded, but not ready with all five suites green at the manifest price; nothing written");
  }

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${String(listed.length)}::int)
    ON CONFLICT (block) DO NOTHING
  `);
  return listed.length > 0
    ? done("listed (active, visible, x402) with its promotion event", listed.length)
    : done("already listed, suspended or switched off by another route; left as it is and recorded");
}
