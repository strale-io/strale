/**
 * Block 0191 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): us-medical-device-check is listed once, and only after its first
 * green week, when onboarding finished, its source terms are permitted and the
 * row is ready. Anything less waits with no ledger row; a row moved by another
 * route is left alone. Each readiness case is also put to checkReadiness, so
 * the block and the platform's own check cannot disagree on it.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import yaml from "js-yaml";
import "../capabilities/us-medical-device-check.js";
import {
  runMigration0191_listUsMedicalDeviceCheck as run,
  LISTING_PRICE_CENTS_0191,
  PROMOTION_CONFIG_0191,
  REQUIRED_SUITES_0191,
} from "../startup-migrations/blocks/0191-list-us-medical-device-check.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { minRetestIntervalHours } from "../jobs/test-scheduler.js";
import { PROMOTION_EVIDENCE_SQL } from "../jobs/capability-promotion.js";
import { DEFAULT_PROMOTION_CONFIG } from "./capability-promotion.js";
import { checkReadiness } from "./capability-readiness.js";
import { transitionCapability } from "./lifecycle.js";
import type { Database } from "../db/index.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

/** Stands in for a slug in the DEACTIVATED map, whose executor is never registered. */
const executor = vi.hoisted(() => ({ missing: false }));
vi.mock("../capabilities/index.js", async (original) => {
  const real = await original<typeof import("../capabilities/index.js")>();
  return { ...real, getExecutor: (slug: string) => (executor.missing ? undefined : real.getExecutor(slug)) };
});

/** The database transitionCapability writes to; a test that calls it sets this first. */
const live = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", async (original) => ({
  ...(await original<typeof import("../db/index.js")>()),
  getDb: () => live.db,
}));

beforeEach(() => {
  vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true");
});

afterEach(() => {
  executor.missing = false;
  vi.unstubAllEnvs();
});

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const SLUG = "us-medical-device-check";
const BLOCK = "0191_listUsMedicalDeviceCheck";
type Manifest = {
  slug: string;
  price_cents: number;
  cost_class: string;
  avg_latency_ms: number;
  transparency_tag: string;
  maintenance_class: string;
  input_schema: unknown;
  output_schema: unknown;
  output_field_reliability: unknown;
};
const manifest = yaml.load(
  readFileSync(resolve(import.meta.dirname, `../../../../manifests/${SLUG}.yaml`), "utf8"),
) as Manifest;

const result = (db: PGlite, type: string, passed: boolean, age: string, slug = SLUG) =>
  db.query(
    `INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, executed_at)
     SELECT id, capability_slug, $1, 10, now() - $2::interval FROM test_suites WHERE capability_slug = $3 AND test_type = $4`,
    [passed, age, slug, type],
  );

/** What the scheduler gives a free_quota tool: four suites a day, edge_case every third. */
async function testDays(db: PGlite, days: number, slug = SLUG, passed = true) {
  for (let day = 0; day < days; day++) {
    for (const type of REQUIRED_SUITES_0191) {
      if (type === "edge_case" && day % 3 !== 0) continue;
      await result(db, type, passed, `${day * 24 + 1} hours`, slug);
    }
  }
}

/** The row, limitation and suites a clean onboarding leaves, from the real manifest, then that many days of passes. */
async function onboard(db: PGlite, slug = SLUG, days = 6) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, output_field_reliability,
                               price_cents, avg_latency_ms, transparency_tag, maintenance_class, is_active, visible, lifecycle_state, x402_enabled)
     VALUES ($1, 'n', 'd', 'compliance', $2, $3, $4, $5, $6, $7, $8, true, false, 'validating', false)`,
    [
      slug,
      JSON.stringify(manifest.input_schema),
      JSON.stringify(manifest.output_schema),
      JSON.stringify(manifest.output_field_reliability),
      manifest.price_cents,
      manifest.avg_latency_ms,
      manifest.transparency_tag,
      manifest.maintenance_class,
    ],
  );
  await db.query(`INSERT INTO capability_limitations (capability_slug, limitation_text, category) VALUES ($1, 't', 'coverage')`, [slug]);
  for (const type of REQUIRED_SUITES_0191) {
    await db.query(
      `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active)
       VALUES ($1, $2, $2, '{}', '{"checks":[]}', true)`,
      [slug, type],
    );
  }
  await testDays(db, days, slug);
}

const capRow = async (db: PGlite, slug = SLUG) =>
  (await db.query(`SELECT visible, lifecycle_state, x402_enabled, is_active, price_cents FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const ledger = async (db: PGlite) =>
  (await db.query<{ rows_affected: number }>(`SELECT rows_affected FROM startup_migration_ledger WHERE block = $1`, [BLOCK])).rows;
const events = async (db: PGlite) =>
  (await db.query(`SELECT event_type, capability_slug, tier, action_taken, details, human_override FROM health_monitor_events`)).rows;

const LISTED = { visible: true, lifecycle_state: "active", x402_enabled: true };
const DARK = { visible: false, lifecycle_state: "validating", x402_enabled: false };

const ready = async (db: PGlite) => (await checkReadiness(SLUG, drizzle(db) as unknown as Database)).ready;

type Step = (db: PGlite) => Promise<unknown>;
const cap = (change: string): Step => (db) => db.query(`UPDATE capabilities SET ${change} WHERE slug = '${SLUG}'`);
const query = (text: string, params: unknown[] = []): Step => (db) => db.query(text, params);

const NOT_READY = "checkReadiness says no too" as const;

// A fresh database per test; a loaded machine needs more than the default five seconds.
describe("block 0191: list us-medical-device-check", { timeout: 30_000 }, () => {
  it("is registered as every_boot (a waiting return is not completion)", () => {
    expect(BLOCKS.map((fn) => fn.name)).toContain("runMigration0191_listUsMedicalDeviceCheck");
    expect(BLOCK_RUN_POLICY.runMigration0191_listUsMedicalDeviceCheck.policy).toBe("every_boot");
  });

  it("lists at the manifest price", () => {
    expect(manifest).toMatchObject({ slug: SLUG, price_cents: LISTING_PRICE_CENTS_0191 });
  });

  it("is needed: five suites paced as free_quota cannot reach the promotion job's result floor in its seven days", () => {
    expect(manifest.cost_class).toBe("free_quota");
    expect(PROMOTION_EVIDENCE_SQL).toMatch(/interval '7 days'/i);
    const fastestHours = minRetestIntervalHours("normal", "live", "A", manifest.cost_class);
    expect(REQUIRED_SUITES_0191.length * ((7 * 24) / fastestHours)).toBeLessThan(DEFAULT_PROMOTION_CONFIG.minTests);
    // Four suites a day can reach the block's floor in the five days the job asks for.
    expect(PROMOTION_CONFIG_0191).toEqual({ ...DEFAULT_PROMOTION_CONFIG, minTests: 20 });
  });

  it("does not list after one pass per suite, nor before the fifth day of results", async () => {
    const db = await realSchemaDb();
    await onboard(db, SLUG, 1);
    const { tx } = recordingExecutor(db);
    const waiting = { rows_affected: 0, outcome: "waiting: onboarded, but no green week; nothing written" };
    expect(await run(tx)).toMatchObject(waiting);

    // Enough results, all passing, but on four days only.
    await db.query(`DELETE FROM test_results`);
    for (let i = 0; i < 2; i++) await testDays(db, 4);
    expect(await run(tx)).toMatchObject(waiting);
    expect(await capRow(db)).toMatchObject(DARK);
    expect(await ledger(db)).toHaveLength(0);
    expect(await events(db)).toHaveLength(0);

    await db.query(`DELETE FROM test_results`);
    await testDays(db, 5);
    expect((await run(tx)).rows_affected).toBe(1);
    expect(await capRow(db)).toMatchObject(LISTED);
  });

  it("waits until onboarded, then lists once with its event, touches no other row, and binds no Date or Buffer", async () => {
    const db = await realSchemaDb();
    const { tx, params } = recordingExecutor(db);
    expect(await run(tx)).toMatchObject({ block: BLOCK, rows_affected: 0, outcome: expect.stringMatching(/^waiting: not onboarded/) });
    expect(await ledger(db)).toHaveLength(0);

    await onboard(db);
    await onboard(db, "another-dark-tool");
    expect((await run(tx)).rows_affected).toBe(1);
    expect(params.length).toBeGreaterThan(0);
    for (const p of params.flat()) {
      expect(p instanceof Date).toBe(false);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
    expect(await capRow(db)).toMatchObject({ ...LISTED, price_cents: 10 });
    expect(await capRow(db, "another-dark-tool")).toMatchObject(DARK);
    expect(await ledger(db)).toEqual([{ rows_affected: 1 }]);
    const ev = await events(db);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({
      event_type: "capability_promotion",
      capability_slug: SLUG,
      tier: 1,
      action_taken: "promoted_with_x402",
      human_override: false,
      details: {
        mode: "enforce",
        source: "startup-migration 0191",
        dec: "DEC-20260812-A",
        reason: expect.stringMatching(/^100% over 26 results across 6 days, known_answer 100% .*green week met/),
      },
    });

    // Second boot: nothing more happens.
    expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect(await capRow(db)).toMatchObject(LISTED);
    expect(await events(db)).toHaveLength(1);

    // Paused afterwards, back in the very shape onboarding leaves: it stays paused.
    await cap("visible = false, lifecycle_state = 'validating', x402_enabled = false")(db);
    expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect(await capRow(db)).toMatchObject(DARK);
    expect(await events(db)).toHaveLength(1);
  });

  it.each<[string, Step, Step, "checkReadiness says no too"?]>([
    ["the onboarding hook failed", cap("lifecycle_state = 'hook_failed'"), cap("lifecycle_state = 'validating'")],
    ["the price differs from the manifest", cap("price_cents = 25"), cap("price_cents = 10")],
    [
      "promotion is not armed",
      async () => { vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", undefined); },
      async () => { vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true"); },
    ],
    [
      "no executor is registered",
      async () => { executor.missing = true; },
      async () => { executor.missing = false; },
      NOT_READY,
    ],
    ["latency is missing", cap("avg_latency_ms = NULL"), cap("avg_latency_ms = 300"), NOT_READY],
    ["the transparency tag is missing", cap("transparency_tag = NULL"), cap("transparency_tag = 'algorithmic'"), NOT_READY],
    [
      "the input schema has no properties",
      cap("input_schema = '{}'"),
      query(`UPDATE capabilities SET input_schema = $1`, [JSON.stringify(manifest.input_schema)]),
      NOT_READY,
    ],
    [
      "reliability is missing",
      cap("output_field_reliability = NULL"),
      query(`UPDATE capabilities SET output_field_reliability = $1`, [JSON.stringify(manifest.output_field_reliability)]),
      NOT_READY,
    ],
    [
      "one output field has no reliability",
      cap("output_field_reliability = output_field_reliability - 'summary'"),
      cap(`output_field_reliability = output_field_reliability || '{"summary":"guaranteed"}'`),
      NOT_READY,
    ],
    [
      "there is no active limitation",
      query(`UPDATE capability_limitations SET active = false`),
      query(`UPDATE capability_limitations SET active = true`),
      NOT_READY,
    ],
    [
      "fewer than 95% of the week's results passed",
      async (db) => {
        for (const type of ["schema_check", "negative"]) await result(db, type, false, "3 days 2 hours");
      },
      query(`DELETE FROM test_results WHERE passed = false`),
    ],
    [
      "one known answer failed days ago",
      (db) => result(db, "known_answer", false, "3 days 2 hours"),
      query(`DELETE FROM test_results WHERE passed = false`),
    ],
    [
      "the circuit breaker is open",
      query(`INSERT INTO source_health (capability_slug, state) VALUES ('${SLUG}', 'open')`),
      query(`UPDATE source_health SET state = 'closed'`),
    ],
    ["its source counts as fragile", cap("maintenance_class = 'scraping-fragile-target'"), cap("maintenance_class = 'free-stable-api'")],
    ["it is not marketplace eligible", cap("marketplace_eligible = false"), cap("marketplace_eligible = true")],
    [
      "it was taken down before",
      query(`INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
             VALUES ('lifecycle_transition', '${SLUG}', 1, 'Unpublished by admin', '{}')`),
      query(`DELETE FROM health_monitor_events`),
    ],
    [
      "a suite is missing",
      query(`UPDATE test_suites SET active = false WHERE test_type = 'negative'`),
      query(`UPDATE test_suites SET active = true`),
    ],
    [
      "a suite has never run",
      query(`DELETE FROM test_results WHERE test_suite_id IN (SELECT id FROM test_suites WHERE test_type = 'known_answer')`),
      (db) => testDays(db, 6),
    ],
    [
      "the latest known answer failed",
      (db) => result(db, "known_answer", false, "5 minutes"),
      query(`DELETE FROM test_results WHERE passed = false`),
    ],
    [
      "the results are stale",
      query(`UPDATE test_results SET executed_at = now() - interval '8 days'`),
      (db) => testDays(db, 6),
    ],
  ])("waits with no ledger row when %s, and lists once that is put right", async (_label, spoil, repair, notReady) => {
    const db = await realSchemaDb();
    await onboard(db);
    expect(await ready(db)).toBe(true);
    await spoil(db);
    if (notReady) expect(await ready(db)).toBe(false);
    const before = await capRow(db);
    const eventsBefore = await events(db);
    const { tx } = recordingExecutor(db);
    expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringMatching(/^waiting: onboarded, but no/) });
    expect(await capRow(db)).toEqual(before);
    expect(await ledger(db)).toHaveLength(0);
    expect(await events(db)).toEqual(eventsBefore);

    await repair(db);
    expect((await run(tx)).rows_affected).toBe(1);
    expect(await capRow(db)).toMatchObject(LISTED);
  });

  // Fails before 2026-12-23's fix: 'probation' was recorded as settled, so the tool could never be listed.
  it("waits while the row is on probation without a green week, and lists it from there once the week is met", async () => {
    const db = await realSchemaDb();
    await onboard(db, SLUG, 2);
    await cap("lifecycle_state = 'probation'")(db);
    const { tx } = recordingExecutor(db);
    expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringMatching(/^waiting: onboarded, but no green week/) });
    expect(await capRow(db)).toMatchObject({ visible: false, lifecycle_state: "probation" });
    expect(await ledger(db)).toHaveLength(0);
    expect(await events(db)).toHaveLength(0);

    await testDays(db, 6);
    expect((await run(tx)).rows_affected).toBe(1);
    expect(await capRow(db)).toMatchObject(LISTED);
    expect(await ledger(db)).toEqual([{ rows_affected: 1 }]);
  });

  // The route validate-capability.ts --apply takes, with the event its own writer leaves. A fresh database per test.
  const validated = () => transitionCapability(SLUG, "probation", "All Gate 1 checks passed", "validation");
  const later = query(`UPDATE health_monitor_events SET created_at = created_at - interval '1 hour'`);

  it("lists a tool the validator moved to probation", async () => {
    const db = await realSchemaDb();
    live.db = drizzle(db);
    await onboard(db);
    await validated();
    expect(await events(db)).toMatchObject([
      { event_type: "lifecycle_transition", action_taken: "validating → probation: All Gate 1 checks passed" },
    ]);
    expect((await run(recordingExecutor(db).tx)).rows_affected).toBe(1);
    expect(await capRow(db)).toMatchObject(LISTED);
  });

  it("does not list a tool that was suspended while on sale, also after the validator passes it again", async () => {
    const db = await realSchemaDb();
    live.db = drizzle(db);
    await onboard(db);
    await cap("visible = true, lifecycle_state = 'active'")(db);
    await transitionCapability(SLUG, "suspended", "source blocked us");
    await later(db);
    await transitionCapability(SLUG, "validating", "trying again");
    await later(db);
    await validated();
    expect(await run(recordingExecutor(db).tx)).toMatchObject({
      rows_affected: 0,
      outcome: expect.stringMatching(/^waiting: onboarded, but no green week/),
    });
    expect(await capRow(db)).toMatchObject({ visible: false, lifecycle_state: "probation" });
    expect(await ledger(db)).toHaveLength(0);
  });

  it.each<[string, { capabilities: string[]; resale: "prohibited" | "unverified" | "permitted" }[]]>([
    ["no record names it", [{ capabilities: ["fda-safety-search"], resale: "permitted" }]],
    ["its record is unverified", [{ capabilities: [SLUG], resale: "unverified" }]],
    ["its record is prohibited", [{ capabilities: [SLUG], resale: "prohibited" }]],
  ])("waits with no ledger row while %s, and lists once the real register permits it", async (_label, register) => {
    const db = await realSchemaDb();
    await onboard(db);
    const { tx } = recordingExecutor(db);
    expect(await run(tx, register)).toMatchObject({
      rows_affected: 0,
      outcome: "waiting: onboarded, but no permitted source-terms record; nothing written",
    });
    expect(await capRow(db)).toMatchObject(DARK);
    expect(await ledger(db)).toHaveLength(0);
    expect(await events(db)).toHaveLength(0);

    expect((await run(tx)).rows_affected).toBe(1);
    expect(await capRow(db)).toMatchObject(LISTED);
  });

  it.each<[string, Step]>([
    ["already listed", cap("visible = true, lifecycle_state = 'active'")],
    ["suspended", cap("lifecycle_state = 'suspended'")],
    ["inactive", cap("is_active = false")],
    ["deactivated with a reason", cap("deactivation_reason = 'withdrawn'")],
  ])("leaves a row that is %s untouched, and records the ledger", async (_label, move) => {
    const db = await realSchemaDb();
    await onboard(db);
    await move(db);
    const before = await capRow(db);
    const { tx } = recordingExecutor(db);
    expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("left as it is") });
    expect(await capRow(db)).toEqual(before);
    expect(await events(db)).toHaveLength(0);
    expect(await ledger(db)).toEqual([{ rows_affected: 0 }]);
  });
});
