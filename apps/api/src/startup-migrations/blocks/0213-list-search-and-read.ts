import { sql } from "drizzle-orm";
import { getExecutor } from "../../capabilities/index.js";
import { LISTING_EVENT_MATCH_SQL, PROMOTION_EVIDENCE_SQL, isEnforceMode, toPromotionStats, type PromotionEvidenceRow } from "../../jobs/capability-promotion.js";
import { DEFAULT_PROMOTION_CONFIG, evaluatePromotion } from "../../lib/capability-promotion.js";
import { paidCheckEvidence } from "../../lib/paid-check-evidence.js";
import { sourceTermsFor, VENDOR_TERMS_RECORDS } from "../../lib/vendor-terms.js";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0213: list search-and-read once, after a recorded passing paid check
 * (2026-12-31).
 *
 * Every search costs us money, so our own tests never run this tool and the
 * promotion job, which reads a week of test results, can never list it. It is
 * listed on something else: a person started the one-off paid check
 * (docs/operations/run-onboarding.md), which ran the tool's reviewed known
 * answers from production, and every answer passed. lib/paid-check-evidence.ts
 * says what makes that check count. Until then the tool stays hidden.
 *
 * Everything else the promotion job asks holds here too, through the job's own
 * evaluatePromotion(): the counts of the paid check stand in for the week of
 * test results, and no other number is changed. So an earlier takedown, an open
 * circuit breaker, a tool that is not marketplace eligible and a fragile source
 * all stop it. Like the job, the UPDATE looks at the breaker and at the last
 * takedown once more, for one that came in between. The same goes for:
 *   - promotion is armed (CAPABILITY_PROMOTION_ENFORCE is "true");
 *   - the search vendor's terms are recorded as permitting resale;
 *   - the row has the exact dark shape onboarding leaves (active, not visible,
 *     lifecycle 'validating' or 'probation', no deactivation_reason) at the
 *     approved price;
 *   - what checkReadiness asks: a registered executor, latency, transparency
 *     tag, both schemas, reliability for every output field, an active
 *     limitation.
 * It also carries the personal-data label, which is part of the approval.
 * Anything less is waiting: nothing is written, and the next boot looks again.
 *
 * Authority: DEC-20261230-A (sold at EUR 0.15, with the personal-data label).
 *
 * The ledger row is written in the same statement as the listing, or when the
 * row has left the onboarding shape by another route (listed, suspended or
 * switched off), so a later pause, quarantine or delisting is never undone. The
 * vendor control's own pause of the still hidden tool (the search vendor is out of
 * credit or refuses our key) does not settle it: that pause ends by itself, and the
 * tool is then hidden and waiting again. One
 * capability row at most; no bulk operation (DEC-20260504-B). Only strings are
 * bound (DEC-20260504-A). Run policy every_boot (run-policy.ts): a waiting
 * return is not completion.
 */
const BLOCK = "0213_listSearchAndRead";

export async function runMigration0213_listSearchAndRead(
  tx: MigrationExecutor,
  /** Overridden only by tests. */
  register: Parameters<typeof sourceTermsFor>[2] = VENDOR_TERMS_RECORDS,
): Promise<BlockResult> {
  // Inside the function: the migration ledger hashes and reads only its text.
  const slug = "search-and-read";
  const priceCents = 15;
  const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);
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

  // The tool always searches, so no lane is passed: only a permitted record will do.
  const sourceTerms = sourceTermsFor(slug, undefined, register);
  let blocked =
    !isEnforceMode() ? "promotion is off (CAPABILITY_PROMOTION_ENFORCE)"
    : sourceTerms !== "permitted" ? "no source-terms record permits resale"
    : !getExecutor(slug) ? "no executor is registered"
    : null;
  let reason = "";
  let checkEventId = "";
  let lastListingEventId: string | null = null;
  if (!blocked) {
    const check = await paidCheckEvidence(tx, slug);
    if (!check.ok) {
      blocked = check.reason;
    } else {
      const evidence = rowsOf<PromotionEvidenceRow>(
        await tx.execute(sql`SELECT * FROM (${sql.raw(PROMOTION_EVIDENCE_SQL)}) AS evidence WHERE evidence.slug = ${slug}`),
      );
      const n = check.answers;
      const [decision] = evaluatePromotion(
        toPromotionStats(evidence).map((stats) => ({
          ...stats,
          sourceTerms,
          totalTests: n, passedTests: n, distinctTestDays: 1,
          knownAnswerTotal: n, knownAnswerPassed: n, latestKnownAnswerPassed: true,
          recentTotal: n, recentPassed: n,
        })),
        { ...DEFAULT_PROMOTION_CONFIG, minTests: n, minDistinctTestDays: 1, minKnownAnswerTests: n, minRecentTests: n },
      );
      if (decision?.action === "promote" && decision.enableX402) {
        checkEventId = check.checkEventId;
        lastListingEventId = decision.lastListingEventId;
        reason = `Paid check passed: ${n} of ${n} reviewed known answers, run from production. The scheduled tests never run a tool that costs money per call, so there is no green week.`;
      } else {
        // The job's own sentences speak of a week of results, which this tool does not have.
        blocked = "the paid check passed, but the promotion job's other conditions do not hold (the state onboarding leaves, an earlier takedown, the circuit breaker, marketplace eligibility, a fragile source or x402)";
      }
    }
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
         WHERE c.slug = ${slug}
           AND c.is_active = true
           AND c.visible = false
           AND c.lifecycle_state IN ('validating', 'probation')
           AND c.deactivation_reason IS NULL
           AND c.price_cents = ${String(priceCents)}::int
           AND c.processes_personal_data = true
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
             SELECT 1 FROM source_health h WHERE h.capability_slug = c.slug AND h.state <> 'closed'
           )
           AND (
             SELECT e.id FROM health_monitor_events e
              WHERE e.capability_slug = c.slug AND ${sql.raw(LISTING_EVENT_MATCH_SQL)}
              ORDER BY e.created_at DESC
              LIMIT 1
           ) IS NOT DISTINCT FROM ${lastListingEventId}::uuid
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
               reason,
               paid_check_event_id: checkEventId,
               dec: "DEC-20261230-A",
               source: "startup-migration 0213",
             })}::jsonb,
             false
        FROM listed
      RETURNING capability_slug
    `),
  );
  if (listed.length > 0) return done("listed (active, visible, x402) with its promotion event", listed.length);

  const [row] = rowsOf<{ settled: boolean }>(
    await tx.execute(sql`
      SELECT (c.is_active = false
              OR c.visible = true
              OR ((c.deactivation_reason IS NOT NULL
                   OR c.lifecycle_state NOT IN ('draft', 'validating', 'probation', 'hook_failed'))
                  AND NOT EXISTS (
                    SELECT 1 FROM vendor_capability_suspensions v
                     WHERE v.capability_slug = c.slug AND v.restored_at IS NULL
                       AND v.previous_visible = false AND v.suspension_marker = c.deactivation_reason
                  ))) AS settled
        FROM capabilities c WHERE c.slug = ${slug}
    `),
  );
  if (!row) return done("waiting: not onboarded yet; nothing written");
  if (!row.settled) return done(`waiting: ${blocked ?? "the row is not complete or not in the state onboarding leaves, or it was taken down or its circuit breaker opened during this start"}; nothing written`);
  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, 0)
    ON CONFLICT (block) DO NOTHING
  `);
  return done("already listed, suspended or switched off by another route; left as it is and recorded");
}
