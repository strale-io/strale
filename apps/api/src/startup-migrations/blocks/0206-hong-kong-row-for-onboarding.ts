import { sql } from "drizzle-orm";
import { LISTING_EVENT_MATCH_SQL } from "../../jobs/capability-promotion.js";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0206 — make the old, switched-off row of hong-kong-company-data the row
 * that onboarding would have created, still hidden (2026-12-31).
 *
 * The slug had a tool without a source. Its row was kept because transactions
 * point to it (DEC-20260422-B): switched off, 80 cents, category data-extraction.
 * The founder approved the rebuilt tool on 2026-12-30 at EUR 0.05, with the
 * personal-data label. Onboarding cannot do this part: mode `onboard` skips a slug
 * that exists, and mode `backfill` refuses a row that disagrees with the manifest
 * and never writes the price or the lifecycle.
 *
 * It does not put the tool on sale. visible and x402_enabled must be false for the
 * row to be touched and are not written. After it, run the onboarding workflow in
 * mode `backfill` with discover off and fix on, which creates the tests from the
 * manifest and runs the known answer. Discover would replace the known answer's
 * values with checks that a field is there. The daily promotion job lists the
 * tool after its first green week (DEC-20260812-A).
 *
 * What it writes, for this slug only:
 *  - capabilities: ROW_0206, frozen here; a test holds it to the manifest.
 *    Texts, schemas and limitations are the manifest text sync's
 *    (lib/manifest-text-sync.ts), on this same boot. The category is here too,
 *    because that sync only reports, and does not write, a compliance category.
 *  - test_suites: the old suites are switched off. Backfill counts an active suite
 *    as present, so an old one would keep its old input. No result is deleted.
 *  - source_health: closed. The failures on record are those of the old source.
 *
 * A row that is on in any way is left alone. So is a missing one: onboarding then
 * creates it. Once only, whatever it found (startup_migration_ledger key, run
 * policy "once"), so a later switch-off is never undone.
 *
 * The outcome names what the row was and the last listing event on record, read
 * with the promotion job's own query. If that is a takedown, the job asks for a
 * person instead of listing the tool.
 * No event is written here, because an event about a lifecycle move out of
 * "deactivated" would itself count as a takedown there.
 *
 * One capability, so not a bulk operation (DEC-20260504-B). Only strings are bound
 * (DEC-20260504-A).
 */
const BLOCK = "0206_hongKongRowForOnboarding";
export const LEDGER_KEY_0206 = BLOCK;
const SLUG = "hong-kong-company-data";

/** The manifest's values, and lifecycle and is_active as onboarding creates a tool. */
export const ROW_0206 = {
  price_cents: 5,
  is_free_tier: false,
  category: "company-data",
  capability_type: "stable_api",
  transparency_tag: "algorithmic",
  freshness_category: "live-fetch",
  geography: "apac",
  data_classification: "public",
  maintenance_class: "free-stable-api",
  cost_class: "free_unlimited",
  quota_window: "none",
  avg_latency_ms: 4000,
  processes_personal_data: true,
  personal_data_categories: ["name", "address"],
  search_tags: [
    "Hong Kong company lookup",
    "Hong Kong company registry",
    "Hong Kong business registration number",
    "Companies Registry Hong Kong",
    "HK BRN lookup",
  ],
  is_active: true,
  lifecycle_state: "validating",
} as const;

const rowsOf = <T = Record<string, unknown>>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : []);

export async function runMigration0206_hongKongRowForOnboarding(tx: MigrationExecutor): Promise<BlockResult> {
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
  if (prior.length > 0) return done("no change (already applied once; a later change to the row is not undone)");

  const [old] = rowsOf<{
    price_cents: number; category: string; lifecycle_state: string;
    deactivation_reason: string | null; marketplace_eligible: boolean; is_off: boolean;
  }>(
    await tx.execute(sql`
      SELECT price_cents, category, lifecycle_state, deactivation_reason, marketplace_eligible,
             (is_active = false AND visible = false AND x402_enabled = false) AS is_off
        FROM capabilities WHERE slug = ${SLUG} FOR UPDATE`),
  );

  let outcome: string;
  if (!old) {
    outcome = "no row for hong-kong-company-data: nothing to correct, onboarding creates it (mode onboard, discover off)";
  } else if (!old.is_off) {
    outcome = `left alone: the row is not switched off (lifecycle ${old.lifecycle_state}, ${old.price_cents} cents); check by hand`;
  } else {
    // The cast sits in its own SELECT, so that each column gets its own type.
    await tx.execute(sql`
      UPDATE capabilities AS c
         SET price_cents = r.price_cents,
             is_free_tier = r.is_free_tier,
             category = r.category,
             capability_type = r.capability_type,
             transparency_tag = r.transparency_tag,
             freshness_category = r.freshness_category,
             geography = r.geography,
             data_classification = r.data_classification,
             maintenance_class = r.maintenance_class,
             cost_class = r.cost_class,
             quota_window = r.quota_window,
             avg_latency_ms = r.avg_latency_ms,
             processes_personal_data = r.processes_personal_data,
             personal_data_categories = r.personal_data_categories,
             search_tags = r.search_tags,
             deactivation_reason = NULL,
             is_active = r.is_active,
             lifecycle_state = r.lifecycle_state,
             updated_at = now()
        FROM jsonb_to_record(${JSON.stringify(ROW_0206)}::text::jsonb) AS r(
               price_cents integer, is_free_tier boolean, category text, capability_type text, transparency_tag text,
               freshness_category text, geography text, data_classification text, maintenance_class text, cost_class text,
               quota_window text, avg_latency_ms integer, processes_personal_data boolean, personal_data_categories text[],
               search_tags text[], is_active boolean, lifecycle_state text)
       WHERE c.slug = ${SLUG}`);
    const suites = rowsOf(
      await tx.execute(sql`
        UPDATE test_suites SET active = false, updated_at = now()
         WHERE capability_slug = ${SLUG} AND active = true
        RETURNING id`),
    );
    await tx.execute(sql`
      UPDATE source_health
         SET state = 'closed', consecutive_failures = 0, opened_at = NULL, next_retry_at = NULL, updated_at = now()
       WHERE capability_slug = ${SLUG}`);
    const [event] = rowsOf<{ action_taken: string }>(
      await tx.execute(sql`
        SELECT e.action_taken FROM health_monitor_events e
         WHERE e.capability_slug = ${SLUG} AND ${sql.raw(LISTING_EVENT_MATCH_SQL)}
         ORDER BY e.created_at DESC LIMIT 1`),
    );
    outcome =
      `ready for onboarding in mode backfill (discover off, fix on), hidden, at ${ROW_0206.price_cents} cents; it was ${old.price_cents} cents, ` +
      `category ${old.category}, lifecycle ${old.lifecycle_state}, reason ${old.deactivation_reason ?? "none"}; ` +
      `${suites.length} old test suite(s) switched off; last listing event on record: ${event?.action_taken ?? "none"}` +
      (old.marketplace_eligible ? "" : "; marketplace_eligible is false and was left so: the promotion job will not list the tool");
  }

  const changed = old?.is_off ? 1 : 0;
  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${String(changed)}::int)`);
  return done(outcome, changed);
}
