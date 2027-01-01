import { sql } from "drizzle-orm";
import { getExecutor } from "../../capabilities/index.js";
import { PROMOTION_EVIDENCE_SQL, isEnforceMode, toPromotionStats, type PromotionEvidenceRow } from "../../jobs/capability-promotion.js";
import { DEFAULT_PROMOTION_CONFIG, evaluatePromotion } from "../../lib/capability-promotion.js";
import { sourceTermsFor, VENDOR_TERMS_RECORDS } from "../../lib/vendor-terms.js";
import type { MigrationExecutor, BlockResult } from "../types.js";
import { PROMOTION_CONFIG_0191, REQUIRED_SUITES_0191 } from "./0191-list-us-medical-device-check.js";

/**
 * Block 0212: list us-drug-label-lookup and fda-safety-search, each on its own
 * and once, after its first green week (2026-12-31).
 *
 * The same check as block 0191, for the same reason: both tools are free_quota,
 * the scheduler gives such a tool about 30 results in seven days, and the
 * promotion job asks for 40. Block 0191 explains each condition and lends its
 * result floor (20) and its five suites. Everything else is the promotion job's.
 *
 * Two conditions are added:
 *   - the row carries the personal-data label. The launch was approved with it.
 *   - fda-safety-search was onboarded in September and has been tested since, so
 *     its last seven days can be the old version's. It waits until block 0209,
 *     which ships with the new version, is seven days old.
 *
 * When it runs: at every boot (run-policy.ts), and once a day after the
 * promotion job (runDailyListing in jobs/capability-promotion.ts), so that the
 * listing does not wait for a deploy.
 *
 * How soon: four suites run every 25 hours (a floor of 24, looked at once an
 * hour, on the suite's own minute) and edge_case every 73. That is 22 results
 * on five days at the fifth daily run, and never more than 31 in a week.
 *
 * Authority: the founder approved both launches, their prices and the label on
 * 2026-12-30 ("Launch the five tools"). Promotion itself is delegated
 * (DEC-20260815-A).
 *
 * Each tool has its own ledger row, written in the same statement as its
 * listing, or when the row has left the onboarding shape by another route. So a
 * later pause, quarantine or delisting is never undone, and one tool never
 * holds the other back. One row a tool at most; no bulk operation
 * (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
const BLOCK = "0212_listUsOpenFdaTools";

export async function runMigration0212_listUsOpenFdaTools(
  tx: MigrationExecutor,
  /** Overridden only by tests. */
  register: Parameters<typeof sourceTermsFor>[2] = VENDOR_TERMS_RECORDS,
): Promise<BlockResult> {
  // The data and the writes stay inside this function: the migration ledger hashes and reads only its text.
  interface Listing {
    slug: string;
    /** The approved price, which is also the manifest's. */
    priceCents: number;
    /** Key in startup_migration_ledger. */
    ledgerKey: string;
    /** A block that shipped with the version to be judged: seven days must have passed since it ran. */
    shippedWith?: string;
  }

  const listings: readonly Listing[] = [
    { slug: "us-drug-label-lookup", priceCents: 4, ledgerKey: "0212_listUsDrugLabelLookup" },
    { slug: "fda-safety-search", priceCents: 5, ledgerKey: "0212_listFdaSafetySearch", shippedWith: "runMigration0209_fdaSafetySearchPersonalData" },
  ];

  const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);

  const listOnce = async ({ slug, priceCents, ledgerKey: LISTING_LEDGER_KEY, shippedWith }: Listing): Promise<{ outcome: string; rows: number }> => {
    const prior = rowsOf(await tx.execute(sql`SELECT block FROM startup_migration_ledger WHERE block = ${LISTING_LEDGER_KEY}`));
    if (prior.length > 0) return { outcome: "no change (already applied once; a later delisting is not undone)", rows: 0 };

    // Both tools always fetch, so no lane is passed: only a permitted record will do.
    const sourceTerms = sourceTermsFor(slug, undefined, register);
    let blocked =
      !isEnforceMode() ? "no promotion while CAPABILITY_PROMOTION_ENFORCE is off"
      : sourceTerms !== "permitted" ? "no permitted source-terms record"
      : !getExecutor(slug) ? "no registered executor"
      : null;
    if (!blocked && shippedWith) {
      const old = rowsOf(
        await tx.execute(sql`
          SELECT 1 FROM startup_migration_applied
           WHERE function_name = ${shippedWith} AND first_applied_at <= now() - INTERVAL '7 days'`),
      );
      if (old.length === 0) blocked = "no full week since its new version was deployed";
    }
    let greenWeek = "";
    if (!blocked) {
      const evidence = rowsOf<PromotionEvidenceRow>(
        await tx.execute(sql`SELECT * FROM (${sql.raw(PROMOTION_EVIDENCE_SQL)}) AS evidence WHERE evidence.slug = ${slug}`),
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
          SELECT ${LISTING_LEDGER_KEY}, 1 FROM listed
          ON CONFLICT (block) DO NOTHING
        )
        INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, human_override)
        SELECT 'capability_promotion', listed.slug, 1, 'promoted_with_x402',
               ${JSON.stringify({
                 mode: "enforce",
                 reason: `${greenWeek}. Listed by this block because free_quota pacing keeps the tool below the promotion job's ${DEFAULT_PROMOTION_CONFIG.minTests}-result floor`,
                 dec: "DEC-20260812-A",
                 source: "startup-migration 0212",
               })}::jsonb,
               false
          FROM listed
        RETURNING capability_slug
      `),
    );

    if (listed.length > 0) return { outcome: "listed (active, visible, x402) with its promotion event", rows: listed.length };

    const [row] = rowsOf<{ settled: boolean }>(
      await tx.execute(sql`
        SELECT (is_active = false
                OR visible = true
                OR deactivation_reason IS NOT NULL
                OR lifecycle_state NOT IN ('draft', 'validating', 'probation', 'hook_failed')) AS settled
          FROM capabilities WHERE slug = ${slug}
      `),
    );
    if (!row) return { outcome: "waiting: not onboarded yet; nothing written", rows: 0 };
    if (!row.settled) {
      return {
        outcome: `waiting: onboarded, but ${blocked ?? "not in the state onboarding leaves, or a suite has no recent pass"}; nothing written`,
        rows: 0,
      };
    }
    await tx.execute(sql`
      INSERT INTO startup_migration_ledger (block, rows_affected)
      VALUES (${LISTING_LEDGER_KEY}, 0)
      ON CONFLICT (block) DO NOTHING
    `);
    return { outcome: "already listed, suspended or switched off by another route; left as it is and recorded", rows: 0 };
  };

  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);
  const outcomes: string[] = [];
  let rows = 0;
  for (const listing of listings) {
    const result = await listOnce(listing);
    outcomes.push(`${listing.slug}: ${result.outcome}`);
    rows += result.rows;
  }
  return { block: BLOCK, outcome: outcomes.join("; "), rows_affected: rows, duration_ms: Date.now() - startedAt };
}
