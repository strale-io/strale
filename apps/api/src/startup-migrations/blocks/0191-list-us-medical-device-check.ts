import { sql } from "drizzle-orm";
import { getExecutor } from "../../capabilities/index.js";
import { PROMOTION_EVIDENCE_SQL, isEnforceMode, toPromotionStats, type PromotionEvidenceRow } from "../../jobs/capability-promotion.js";
import { DEFAULT_PROMOTION_CONFIG, evaluatePromotion, type PromotionConfig } from "../../lib/capability-promotion.js";
import { sourceTermsFor, VENDOR_TERMS_RECORDS } from "../../lib/vendor-terms.js";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0191 — list us-medical-device-check once, after its first green week
 * and with its source terms recorded as permitted (2026-12-23).
 *
 * Why not the automatic promotion job (jobs/capability-promotion.ts): it
 * cannot reach this tool. It needs 40 test results inside seven days
 * (lib/capability-promotion.ts minTests). The tool is cost_class free_quota,
 * because openFDA allows 1,000 keyless requests a day, and the scheduler runs
 * each live suite of such a tool at most once in 24 hours, edge_case once in
 * 72. That gives about 30 results in seven days. Block 0112 met the same limit.
 *
 * So this block asks the job's own question, with the job's evidence query and
 * the job's evaluatePromotion(), and changes one number: the least results. The
 * green week of DEC-20260812-A is not overridden. Results on five separate
 * days, 95% passing overall, in the last 24 hours and for known_answer, a
 * closed circuit breaker, marketplace_eligible and no earlier takedown all
 * hold here as they do there.
 *
 * Authority: DEC-20260815-A (promotion is delegated). It does not decide the
 * tool's personal-data classification, which is Petter's: onboarding is started
 * by hand only after his yes, and without onboarding this block does nothing.
 *
 * On top of the green week, all of this must hold:
 *   - promotion is armed: CAPABILITY_PROMOTION_ENFORCE is "true", the same
 *     switch that holds the job back;
 *   - onboarding finished: the exact dark shape it leaves (active, not visible,
 *     lifecycle 'validating', no deactivation_reason) at the manifest price, or
 *     the same row at 'probation', where validate-capability.ts puts a validated
 *     tool and from where the promotion job lists too; and
 *     all five generated suites present and active, each with its most recent
 *     result a pass, no older than three days (edge_case: seven);
 *   - its source terms are permitted, by the same rule the promotion job uses
 *     (sourceTermsFor in lib/vendor-terms.ts);
 *   - what checkReadiness (lib/capability-readiness.ts) asks: a registered
 *     executor (a DEACTIVATED slug has none), latency, transparency tag, both
 *     schemas, reliability for every output field, an active limitation.
 * Anything less, 'probation' without a green week included, is waiting: nothing is written and the next boot looks again.
 *
 * The ledger row is written in the same statement as the listing, or when the
 * row has left the onboarding shape by another route (listed, suspended or
 * switched off), so a later pause, quarantine or delisting is never undone. One
 * capability row at most; no bulk operation (DEC-20260504-B). Only strings are
 * bound (DEC-20260504-A). Run policy every_boot (run-policy.ts): a waiting
 * return is not completion.
 */
const BLOCK = "0191_listUsMedicalDeviceCheck";
const SLUG = "us-medical-device-check";
/** The manifest price (manifests/us-medical-device-check.yaml). */
export const LISTING_PRICE_CENTS_0191 = 10;
/** The five suite types onboarding generates (lib/onboarding-pipeline.ts). */
export const REQUIRED_SUITES_0191 = ["known_answer", "schema_check", "negative", "edge_case", "dependency_health"] as const;

/**
 * The promotion job's bar with a result floor this tool can reach: its four
 * daily suites over the job's five days. Everything else is the job's.
 */
export const PROMOTION_CONFIG_0191: PromotionConfig = {
  ...DEFAULT_PROMOTION_CONFIG,
  minTests: 4 * DEFAULT_PROMOTION_CONFIG.minDistinctTestDays,
};

const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);

export async function runMigration0191_listUsMedicalDeviceCheck(
  tx: MigrationExecutor,
  /** Overridden only by tests. */
  register: Parameters<typeof sourceTermsFor>[2] = VENDOR_TERMS_RECORDS,
): Promise<BlockResult> {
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

  // The device check always fetches, so no lane is passed: only a permitted record will do.
  const sourceTerms = sourceTermsFor(SLUG, undefined, register);
  let blocked =
    !isEnforceMode() ? "no promotion while CAPABILITY_PROMOTION_ENFORCE is off"
    : sourceTerms !== "permitted" ? "no permitted source-terms record"
    : !getExecutor(SLUG) ? "no registered executor"
    : null;
  let greenWeek = "";
  if (!blocked) {
    const evidence = rowsOf<PromotionEvidenceRow>(
      await tx.execute(sql`SELECT * FROM (${sql.raw(PROMOTION_EVIDENCE_SQL)}) AS evidence WHERE evidence.slug = ${SLUG}`),
    );
    const [decision] = evaluatePromotion(
      toPromotionStats(evidence).map((stats) => ({ ...stats, sourceTerms })),
      PROMOTION_CONFIG_0191,
    );
    if (decision?.action === "promote" && decision.enableX402) greenWeek = decision.reason;
    else blocked = `no green week${decision ? ` (${decision.reason})` : ""}`;
  }

  // One statement, so the listing never lands without its event and ledger row.
  const listed = blocked ? [] : rowsOf(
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
           AND c.lifecycle_state IN ('validating', 'probation')
           AND c.deactivation_reason IS NULL
           AND c.price_cents = ${String(LISTING_PRICE_CENTS_0191)}::int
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
               FROM jsonb_array_elements_text(${JSON.stringify(REQUIRED_SUITES_0191)}::jsonb) AS needed(test_type)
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
      ), ledger AS (
        INSERT INTO startup_migration_ledger (block, rows_affected)
        SELECT ${BLOCK}, 1 FROM listed
        ON CONFLICT (block) DO NOTHING
      )
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
      SELECT 'capability_promotion', listed.slug, 1, 'promoted_with_x402',
             ${JSON.stringify({
               mode: "enforce",
               reason: `${greenWeek}. Listed by this block because free_quota pacing keeps the tool below the promotion job's ${DEFAULT_PROMOTION_CONFIG.minTests}-result floor`,
               dec: "DEC-20260812-A",
               source: "startup-migration 0191",
             })}::jsonb,
             false
        FROM listed
      RETURNING capability_slug
    `),
  );

  if (listed.length > 0) return done("listed (active, visible, x402) with its promotion event", listed.length);

  const [row] = rowsOf<{ settled: boolean }>(
    await tx.execute(sql`
      SELECT (is_active = false
              OR visible = true
              OR deactivation_reason IS NOT NULL
              OR lifecycle_state NOT IN ('draft', 'validating', 'probation', 'hook_failed')) AS settled
        FROM capabilities WHERE slug = ${SLUG}
    `),
  );
  if (!row) return done("waiting: not onboarded yet; nothing written");
  if (!row.settled) {
    return done(
      `waiting: onboarded, but ${blocked ?? "not in the state onboarding leaves, or a suite has no recent pass"}; nothing written`,
    );
  }
  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, 0)
    ON CONFLICT (block) DO NOTHING
  `);
  return done("already listed, suspended or switched off by another route; left as it is and recorded");
}
