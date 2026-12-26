/**
 * The daily retention job and the relisting job read the same table. Retention
 * deleted every ordinary row of health_monitor_events after 30 days, so the
 * record that a tool had been taken off sale vanished and the relisting job
 * read the tool as never listed, free to be put back on sale.
 *
 * Runs the retention job's real rule and the relisting job's real evidence
 * query and decision against PGlite with the production schema.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { evaluatePromotion } from "../lib/capability-promotion.js";
import {
  PROMOTION_EVIDENCE_SQL,
  toPromotionStats,
  type PromotionEvidenceRow,
} from "./capability-promotion.js";
import { RULES, runOneRulePaginated } from "./db-retention.js";

let pg: Awaited<ReturnType<typeof realSchemaDb>>;

async function event(
  slug: string | null,
  eventType: string,
  actionTaken: string,
  details: Record<string, unknown>,
  daysOld: number,
) {
  await pg.query(
    `INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, created_at)
     VALUES ($1, $2, 1, $3, $4, NOW() - make_interval(days => $5))`,
    [eventType, slug, actionTaken, JSON.stringify(details), daysOld],
  );
}

/** An unlisted tool whose tests have been green all week. */
async function unlistedGreenTool(slug: string) {
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, price_cents, input_schema, output_schema,
       lifecycle_state, visible, is_active, marketplace_eligible)
     VALUES ($1, $1, 'd', 'data-extraction', 5, '{}', '{}', 'active', false, true, true)`,
    [slug],
  );
  const suite = await pg.query<{ id: string }>(
    `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules)
     VALUES ($1, 'known answer', 'known_answer', '{}', '{"checks":[]}') RETURNING id`,
    [slug],
  );
  await pg.query(
    `INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, executed_at)
     SELECT $1, $2, true, 1, NOW() - n * INTERVAL '3 hours' FROM generate_series(1, 48) AS n`,
    [suite.rows[0].id, slug],
  );
}

/** The relisting job's decisions, with every tool given the same source terms. */
async function relisting(sourceTerms: "permitted" | "unrecorded") {
  const rows = (await pg.query<PromotionEvidenceRow>(PROMOTION_EVIDENCE_SQL)).rows;
  const stats = toPromotionStats(rows).map((s) => ({ ...s, sourceTerms }));
  const decisions = evaluatePromotion(stats, {
    minTests: 40, minDistinctTestDays: 5, minPassRate: 0.95, minKnownAnswerTests: 5,
    minKnownAnswerPassRate: 0.95, minRecentTests: 3, maxPromotionsPerRun: 100,
    promotableLifecycles: ["active"], manualReviewClasses: [],
  });
  return Object.fromEntries(
    stats.map((s) => {
      const decision = decisions.find((d) => d.slug === s.slug);
      return [
        s.slug,
        {
          action: decision?.action,
          enableX402: decision?.enableX402,
          takenDownBy: s.delistingReason,
          floorQuarantines: s.floorQuarantineCount,
        },
      ];
    }),
  );
}

beforeAll(async () => {
  pg = await realSchemaDb();

  // Each takedown is 40 days old: past the 30-day sweep, well inside 180.
  await unlistedGreenTool("unpublished");
  await event("unpublished", "lifecycle_transition", "Unpublished: visible=false, x402=false", {}, 40);
  await unlistedGreenTool("suspended");
  await event("suspended", "lifecycle_transition", "active → suspended: wrong answers", {}, 40);
  await unlistedGreenTool("quarantined-once");
  await event("quarantined-once", "quality_floor", "quarantined", { mode: "enforce" }, 40);
  await unlistedGreenTool("quarantined-twice");
  await event("quarantined-twice", "quality_floor", "quarantined", { mode: "enforce" }, 60);
  await event("quarantined-twice", "capability_promotion", "promoted", { mode: "enforce" }, 50);
  await event("quarantined-twice", "quality_floor", "quarantined", { mode: "enforce" }, 40);

  // Rows the relisting job does not read keep the 30-day window.
  await event(null, "capability_promotion", "tick_complete", { mode: "enforce" }, 40);
  await event("ordinary", "capability_promotion", "held", { mode: "enforce" }, 40);
  await event("ordinary", "quality_floor", "dry_run_would_quarantine", { mode: "dry_run" }, 40);
  await event("ordinary", "quality_floor", "quarantined", {}, 40);
  await event("ordinary", "lifecycle_note", "Unpublished", {}, 40);

  const rule = RULES.find((r) => r.table === "health_monitor_events")!;
  const cutoff = new Date(Date.now() - rule.days * 86_400_000).toISOString();
  const result = await runOneRulePaginated(rule, cutoff, recordingExecutor(pg).tx);
  expect(result.error).toBeUndefined();
}, 60_000);

afterAll(async () => {
  await pg.close();
});

describe("db-retention and the relisting job", () => {
  it("still flags a tool taken off sale more than 30 days ago instead of relisting it", async () => {
    const flagged = { action: "flag", enableX402: false };
    expect(await relisting("permitted")).toEqual({
      unpublished: {
        ...flagged,
        takenDownBy: "Unpublished: visible=false, x402=false",
        floorQuarantines: 0,
      },
      suspended: { ...flagged, takenDownBy: "active → suspended: wrong answers", floorQuarantines: 0 },
      "quarantined-twice": { ...flagged, takenDownBy: "quarantined", floorQuarantines: 2 },
      // One quality-floor quarantine is the takedown the job reverses by itself.
      "quarantined-once": {
        action: "promote",
        enableX402: true,
        takenDownBy: "quarantined",
        floorQuarantines: 1,
      },
    });
  });

  // lib/capability-promotion.ts: a missing vendor-terms record alone does not
  // stop the recovery of a tool the floor took down. The job knows the floor
  // did so only while the event exists, so this now holds for up to 180 days.
  it("relists a tool quarantined once even with no vendor-terms record", async () => {
    expect((await relisting("unrecorded"))["quarantined-once"]).toEqual({
      action: "promote",
      enableX402: true,
      takenDownBy: "quarantined",
      floorQuarantines: 1,
    });
  });

  it("deletes the old rows the relisting job does not read", async () => {
    const left = await pg.query<{ n: number }>(
      `SELECT COUNT(*)::int AS n FROM health_monitor_events
       WHERE capability_slug IS NULL OR capability_slug = 'ordinary'`,
    );
    expect(left.rows[0].n).toBe(0);
  });
});
