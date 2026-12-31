/**
 * Block 0206 against the real schema (PGlite): the old, switched-off row of
 * hong-kong-company-data becomes the row onboarding would have created, hidden,
 * and backfill and the promotion job then accept it.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { eq } from "drizzle-orm";
import * as yaml from "js-yaml";
import { capabilities } from "../db/schema.js";
import { PROMOTION_EVIDENCE_SQL, toPromotionStats, type PromotionEvidenceRow } from "../jobs/capability-promotion.js";
import { LEDGER_KEY_0206, ROW_0206, runMigration0206_hongKongRowForOnboarding } from "../startup-migrations/blocks/0206-hong-kong-row-for-onboarding.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { snakeToCamel } from "./capability-field-authority.js";
import { normalizeManifestToRow } from "./capability-manifest.js";
import type { Manifest } from "./capability-manifest-types.js";
import { DEFAULT_PROMOTION_CONFIG, evaluatePromotion } from "./capability-promotion.js";
import { isReportOnly, textPayload, type TextManifest } from "./manifest-text-sync.js";
import { BLOCKS } from "./startup-migrations.js";

beforeAll(async () => { await realSchemaDdl(); }, 60_000);

const SLUG = "hong-kong-company-data";
const MANIFEST = yaml.load(
  readFileSync(resolve(import.meta.dirname, "../../../../manifests", `${SLUG}.yaml`), "utf8"),
) as Manifest;
const HIDDEN = { visible: false, x402_enabled: false };

/** The row as the decision record describes it, with an old suite and a tripped breaker. */
async function boot(change = "") {
  const db = await realSchemaDb();
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible,
                               x402_enabled, lifecycle_state, deactivation_reason, maintenance_class, processes_personal_data)
     VALUES ($1, 'old', 'old', 'data-extraction', '{}', '{}', 80, false, false, false, 'deactivated', 'no source', 'scraping-fragile-target', false),
            ('other-company-data', 'o', 'o', 'data-extraction', '{}', '{}', 80, false, false, false, 'deactivated', 'no source', 'scraping-fragile-target', false)`,
    [SLUG]);
  for (const slug of [SLUG, "other-company-data"]) {
    await db.query(
      `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active)
       VALUES ($1, 'old', 'known_answer', '{"old":true}', '{"checks":[]}', true)`, [slug]);
    await db.query(
      `INSERT INTO source_health (capability_slug, state, consecutive_failures, opened_at) VALUES ($1, 'open', 9, now())`, [slug]);
  }
  if (change) await db.query(change);
  const { tx, params } = recordingExecutor(db);
  return { db, params, run: () => runMigration0206_hongKongRowForOnboarding(tx) };
}
const row = async (db: PGlite, slug = SLUG) =>
  (await db.query<Record<string, unknown>>(`SELECT * FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const drizzleRow = async (db: PGlite) => (await drizzle(db).select().from(capabilities).where(eq(capabilities.slug, SLUG)))[0];
const others = async (db: PGlite) =>
  (await db.query(
    `SELECT c.price_cents, c.lifecycle_state, c.is_active, s.active, h.state
       FROM capabilities c JOIN test_suites s ON s.capability_slug = c.slug JOIN source_health h ON h.capability_slug = c.slug
      WHERE c.slug = 'other-company-data'`)).rows;
/** What the manifest text sync writes on the same boot. */
async function syncText(db: PGlite) {
  expect(isReportOnly(MANIFEST as unknown as TextManifest, await drizzleRow(db))).toBe(false);
  await drizzle(db).update(capabilities).set(textPayload(MANIFEST as unknown as TextManifest).patch).where(eq(capabilities.slug, SLUG));
}
const backfill = async (db: PGlite) => normalizeManifestToRow(MANIFEST, { partial: true, existingRow: await drizzleRow(db) });

describe("block 0206 against the real schema", { timeout: 60_000 }, () => {
  it("writes what the manifest gives a new tool", () => {
    const created = normalizeManifestToRow(MANIFEST) as Record<string, unknown>;
    for (const [column, value] of Object.entries(ROW_0206)) expect(created[snakeToCamel(column)], column).toEqual(value);
  });

  it("turns the old row into a hidden one at 5 cents, and touches no other tool", async () => {
    const { db, params, run } = await boot();
    const before = await others(db);
    const { outcome, rows_affected } = await run();
    expect(rows_affected).toBe(1);
    expect(outcome).toContain("it was 80 cents, category data-extraction, lifecycle deactivated, reason no source; 1 old test suite(s) switched off; last listing event on record: none");
    expect(outcome).not.toContain("marketplace_eligible");
    expect(await row(db)).toMatchObject({ ...ROW_0206, ...HIDDEN, deactivation_reason: null, marketplace_eligible: true });
    expect((await db.query(`SELECT active FROM test_suites WHERE capability_slug = $1`, [SLUG])).rows).toEqual([{ active: false }]);
    expect((await db.query(`SELECT state, consecutive_failures, opened_at, next_retry_at FROM source_health WHERE capability_slug = $1`, [SLUG])).rows)
      .toEqual([{ state: "closed", consecutive_failures: 0, opened_at: null, next_retry_at: null }]);
    expect(await others(db)).toEqual(before);
    expect((await db.query(`SELECT 1 FROM health_monitor_events`)).rows).toEqual([]);
    expect(params.every((p) => typeof p === "string")).toBe(true);
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows).toEqual([{ block: LEDGER_KEY_0206, rows_affected: 1 }]);
  });

  it("lets backfill through, which refuses the old row", async () => {
    const { db, run } = await boot();
    await expect(backfill(db)).rejects.toThrow();
    await run();
    await syncText(db);
    await expect(backfill(db)).resolves.toBeTruthy();
  });

  it("runs once: a later switch-off stays", async () => {
    const { db, run } = await boot();
    await run();
    await db.query(`UPDATE capabilities SET is_active = false, lifecycle_state = 'deactivated', price_cents = 9 WHERE slug = $1`, [SLUG]);
    expect(await run()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect(await row(db)).toMatchObject({ is_active: false, lifecycle_state: "deactivated", price_cents: 9 });
  });

  it.each(["is_active", "visible", "x402_enabled"])("leaves a row alone that has %s on", async (flag) => {
    const { db, run } = await boot(`UPDATE capabilities SET ${flag} = true WHERE slug = '${SLUG}'`);
    const before = await row(db);
    expect(await run()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("left alone") });
    expect(await row(db)).toEqual(before);
    expect((await db.query(`SELECT active FROM test_suites WHERE capability_slug = $1`, [SLUG])).rows).toEqual([{ active: true }]);
  });

  it("does nothing without a row, and does not touch the one onboarding makes later", async () => {
    const { db, run } = await boot(`DELETE FROM capabilities WHERE slug = '${SLUG}'`);
    expect(await run()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("mode onboard") });
    expect(await row(db)).toBeUndefined();
    expect(await run()).toMatchObject({ outcome: expect.stringContaining("already applied once") });
  });

  it("says so when the promotion job would never list the row", async () => {
    const { run } = await boot(`UPDATE capabilities SET marketplace_eligible = false WHERE slug = '${SLUG}'`);
    expect((await run()).outcome).toContain("marketplace_eligible is false");
  });

  it("is registered, once", () => {
    expect(BLOCKS).toContain(runMigration0206_hongKongRowForOnboarding);
    expect(BLOCK_RUN_POLICY.runMigration0206_hongKongRowForOnboarding.policy).toBe("once");
  });
});

describe("the promotion job after block 0206", { timeout: 60_000 }, () => {
  const decide = async (db: PGlite) =>
    evaluatePromotion(toPromotionStats((await db.query<PromotionEvidenceRow>(PROMOTION_EVIDENCE_SQL)).rows), DEFAULT_PROMOTION_CONFIG)
      .filter((d) => d.slug === SLUG);
  /** The tests backfill makes, green for `days` days. */
  async function greenDays(db: PGlite, days: number) {
    for (const type of ["known_answer", "schema_check", "negative", "edge_case", "dependency_health"]) {
      await db.query(
        `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active)
         VALUES ($1, $2, $2, '{}', '{"checks":[]}', true)`, [SLUG, type]);
    }
    await db.query(
      `INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, executed_at)
       SELECT s.id, s.capability_slug, true, 10, now() - make_interval(days => d, mins => m)
         FROM test_suites s, generate_series(0, $2::int - 1) d, generate_series(1, 10) m
        WHERE s.active AND s.capability_slug = $1`, [SLUG, days]);
  }

  it("does not list the tool before its green week, and does after it, with x402", async () => {
    const early = await boot();
    await early.run();
    await greenDays(early.db, 3);
    expect(await decide(early.db)).toEqual([]);
    const later = await boot();
    await later.run();
    await greenDays(later.db, 6);
    expect(await decide(later.db)).toMatchObject([{ action: "promote", enableX402: true }]);
  });

  it("names the listing event the promotion job reads, not a later move between hidden states", async () => {
    const { db, run } = await boot();
    for (const [action, at] of [["Unpublished: no source", "2026-04-22"], ["validating \u2192 probation: passed", "2026-04-23"]]) {
      await db.query(
        `INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, created_at)
         VALUES ('lifecycle_transition', $1, 1, $2, '{}', $3)`, [SLUG, action, at]);
    }
    expect((await run()).outcome).toContain("last listing event on record: Unpublished: no source");
  });

  it("asks for a person when an old takedown is on record, which the block names", async () => {
    const { db, run } = await boot(
      `INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
       VALUES ('lifecycle_transition', '${SLUG}', 1, 'Unpublished: no source', '{}')`);
    expect((await run()).outcome).toContain("last listing event on record: Unpublished: no source");
    await greenDays(db, 6);
    const decisions = await decide(db);
    expect(decisions).toHaveLength(1);
    expect(decisions[0].action).not.toBe("promote");
  });
});
