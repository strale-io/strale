/**
 * Block 0212 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): us-drug-label-lookup and fda-safety-search are each listed once, on
 * their own, after their first green week. The conditions are block 0191's, and
 * so are these cases; new are the personal-data label, the seven days since
 * fda-safety-search's new version, and the daily run after the promotion job.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import yaml from "js-yaml";
import "../capabilities/us-drug-label-lookup.js";
import "../capabilities/fda-safety-search.js";
import { runMigration0212_listUsOpenFdaTools as run } from "../startup-migrations/blocks/0212-list-us-openfda-tools.js";
import { PROMOTION_CONFIG_0191, REQUIRED_SUITES_0191 } from "../startup-migrations/blocks/0191-list-us-medical-device-check.js";
import { runMigration0131_startupMigrationApplied } from "../startup-migrations/blocks/0131-startup-migration-applied.js";
import { runDailyListing, startCapabilityPromotion } from "../jobs/capability-promotion.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { minRetestIntervalHours } from "../jobs/test-scheduler.js";
import { DEFAULT_PROMOTION_CONFIG } from "./capability-promotion.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

/** Stands in for a slug in the DEACTIVATED map, whose executor is never registered. */
const executor = vi.hoisted(() => ({ missing: "" }));
vi.mock("../capabilities/index.js", async (original) => {
  const real = await original<typeof import("../capabilities/index.js")>();
  return { ...real, getExecutor: (slug: string) => (executor.missing === slug ? undefined : real.getExecutor(slug)) };
});

/** The database the daily run writes to. */
const live = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", async (original) => ({
  ...(await original<typeof import("../db/index.js")>()),
  getDb: () => live.db,
}));

/** What the job hands the coordinator, which runs it once a day. */
const job = vi.hoisted(() => ({ handler: null as null | (() => Promise<unknown>) }));
vi.mock("./job-coordinator.js", async (original) => ({
  ...(await original<typeof import("./job-coordinator.js")>()),
  registerJobSync: (def: { handler: () => Promise<unknown> }) => { job.handler = def.handler; },
}));

/** drizzle on PGlite answers { rows }, on postgres.js (production) the rows themselves. */
function asInProduction(db: PGlite) {
  const pg = drizzle(db);
  return {
    transaction: (fn: (tx: unknown) => Promise<unknown>) =>
      pg.transaction((tx) => fn({ execute: async (query: Parameters<typeof tx.execute>[0]) => (await tx.execute(query)).rows })),
  };
}

beforeEach(() => {
  vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true");
});
afterEach(() => {
  executor.missing = "";
  vi.unstubAllEnvs();
});
beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const LABEL = "us-drug-label-lookup";
const RECALLS = "fda-safety-search";
const manifestOf = (slug: string) =>
  yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as Record<string, any>;

const result = (db: PGlite, type: string, passed: boolean, age: string, slug: string) =>
  db.query(
    `INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, executed_at)
     SELECT id, capability_slug, $1, 10, now() - $2::interval FROM test_suites WHERE capability_slug = $3 AND test_type = $4`,
    [passed, age, slug, type],
  );

/** What the scheduler gives a free_quota tool: four suites a day, edge_case every third. */
async function testDays(db: PGlite, days: number, slug: string) {
  for (let day = 0; day < days; day++) {
    for (const type of REQUIRED_SUITES_0191) {
      if (type === "edge_case" && day % 3 !== 0) continue;
      await result(db, type, true, `${day * 24 + 1} hours`, slug);
    }
  }
}

/** When block 0209, which came with fda-safety-search's new version, ran. */
const newVersionSince = (db: PGlite, age: string) =>
  db.query(
    `INSERT INTO startup_migration_applied (function_name, ledger_id, sha256, first_applied_at)
     VALUES ('runMigration0209_fdaSafetySearchPersonalData', 'M', 'x', now() - $1::interval)
     ON CONFLICT (function_name) DO UPDATE SET first_applied_at = EXCLUDED.first_applied_at`,
    [age],
  );

/** A database as production has it: block 0131 has made its table, block 0209 ran eight days ago. */
async function database() {
  const db = await realSchemaDb();
  await runMigration0131_startupMigrationApplied(recordingExecutor(db).tx);
  await newVersionSince(db, "8 days");
  return db;
}

/** The row, limitation and suites a clean onboarding leaves, from the real manifest, then that many days of passes. */
async function onboard(db: PGlite, slug: string, days = 6) {
  const m = manifestOf(slug);
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, output_field_reliability, price_cents,
                               avg_latency_ms, transparency_tag, maintenance_class, processes_personal_data, personal_data_categories,
                               is_active, visible, lifecycle_state, x402_enabled)
     VALUES ($1, 'n', 'd', 'compliance', $2, $3, $4, $5, $6, $7, $8, $9, $10, true, false, 'validating', false)`,
    [
      slug, JSON.stringify(m.input_schema), JSON.stringify(m.output_schema), JSON.stringify(m.output_field_reliability), m.price_cents,
      m.avg_latency_ms, m.transparency_tag, m.maintenance_class, m.processes_personal_data, m.personal_data_categories,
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

const capRow = async (db: PGlite, slug: string) =>
  (await db.query(`SELECT visible, lifecycle_state, x402_enabled, price_cents FROM capabilities WHERE slug = $1`, [slug])).rows[0];
/** The approved prices and the ledger keys, written out here because the block keeps its own inside its function. */
const APPROVED = [
  { slug: LABEL, priceCents: 4, ledgerKey: "0212_listUsDrugLabelLookup" },
  { slug: RECALLS, priceCents: 5, ledgerKey: "0212_listFdaSafetySearch" },
];
const keyOf = (slug: string) => APPROVED.find((l) => l.slug === slug)!.ledgerKey;
const ledger = async (db: PGlite) => {
  const made = await db.query<{ t: string | null }>(`SELECT to_regclass('startup_migration_ledger')::text AS t`);
  if (!made.rows[0].t) return {};
  const { rows } = await db.query<{ block: string; rows_affected: number }>(`SELECT block, rows_affected FROM startup_migration_ledger`);
  return Object.fromEntries(rows.map((r) => [r.block, r.rows_affected]));
};
const events = async (db: PGlite) =>
  (await db.query<Record<string, any>>(`SELECT event_type, capability_slug, tier, action_taken, details, human_override FROM health_monitor_events ORDER BY capability_slug`)).rows;

const LISTED = { visible: true, lifecycle_state: "active", x402_enabled: true };
const DARK = { visible: false, lifecycle_state: "validating", x402_enabled: false };

type Step = (db: PGlite, slug: string) => Promise<unknown>;
const cap = (change: string): Step => (db, slug) => db.query(`UPDATE capabilities SET ${change} WHERE slug = $1`, [slug]);
const query = (text: string): Step => (db) => db.query(text);

// A fresh database per test; a loaded machine needs more than the default five seconds.
describe("block 0212: list the two openFDA tools", { timeout: 30_000 }, () => {
  it("is registered as every_boot (a waiting return is not completion)", () => {
    expect(BLOCKS.map((fn) => fn.name)).toContain("runMigration0212_listUsOpenFdaTools");
    expect(BLOCK_RUN_POLICY.runMigration0212_listUsOpenFdaTools.policy).toBe("every_boot");
  });

  it.each(APPROVED.map((l) => [l.slug, l] as const))("%s: lists at the manifest price, carries the label, and is out of the job's reach", (slug, listing) => {
    const m = manifestOf(slug);
    expect(m).toMatchObject({ price_cents: listing.priceCents, processes_personal_data: true, cost_class: "free_quota" });
    const fastestHours = minRetestIntervalHours("normal", "live", "A", m.cost_class);
    expect(REQUIRED_SUITES_0191.length * ((7 * 24) / fastestHours)).toBeLessThan(DEFAULT_PROMOTION_CONFIG.minTests);
    expect(PROMOTION_CONFIG_0191).toEqual({ ...DEFAULT_PROMOTION_CONFIG, minTests: 20 });
  });

  it("lists each tool on its own, whichever is ready first, and touches no other row", async () => {
    for (const [first, second] of [[LABEL, RECALLS], [RECALLS, LABEL]]) {
      const db = await database();
      const { tx, params } = recordingExecutor(db);
      expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringMatching(/not onboarded yet.*not onboarded yet/) });
      expect(await ledger(db)).toEqual({});

      await onboard(db, first);
      await onboard(db, second, 4);
      expect((await run(tx)).rows_affected).toBe(1);
      expect(await capRow(db, first)).toMatchObject({ ...LISTED, price_cents: manifestOf(first).price_cents });
      expect(await capRow(db, second)).toMatchObject(DARK);
      expect(await ledger(db)).toEqual({ [keyOf(first)]: 1 });

      await db.query(`DELETE FROM test_results WHERE capability_slug = $1`, [second]);
      await testDays(db, 5, second);
      expect((await run(tx)).rows_affected).toBe(1);
      expect(await capRow(db, second)).toMatchObject(LISTED);
      expect(await ledger(db)).toEqual({ [keyOf(first)]: 1, [keyOf(second)]: 1 });
      const ev = await events(db);
      expect(ev.map((e) => e.capability_slug)).toEqual([RECALLS, LABEL]);
      for (const e of ev) {
        expect(e).toMatchObject({
          event_type: "capability_promotion", tier: 1, action_taken: "promoted_with_x402", human_override: false,
          details: { mode: "enforce", source: "startup-migration 0212", dec: "DEC-20260812-A", reason: expect.stringMatching(/green week met/) },
        });
      }
      for (const p of params.flat()) {
        expect(p instanceof Date).toBe(false);
        expect(Buffer.isBuffer(p)).toBe(false);
      }
    }
  });

  it.each([LABEL, RECALLS])("%s: a later pause is not undone", async (slug) => {
    const db = await database();
    await onboard(db, slug);
    const { tx } = recordingExecutor(db);
    expect((await run(tx)).rows_affected).toBe(1);
    await cap("visible = false, lifecycle_state = 'validating', x402_enabled = false")(db, slug);
    expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining(`${slug}: no change (already applied once`) });
    expect(await capRow(db, slug)).toMatchObject(DARK);
    expect(await events(db)).toHaveLength(1);
  });

  it("fda-safety-search waits until its new version has been live for seven days; the other tool does not", async () => {
    const db = await database();
    await onboard(db, RECALLS);
    await onboard(db, LABEL);
    const { tx } = recordingExecutor(db);
    await db.query(`DELETE FROM startup_migration_applied`);
    expect(await run(tx)).toMatchObject({ rows_affected: 1, outcome: expect.stringContaining("fda-safety-search: waiting: onboarded, but no full week since its new version was deployed") });
    expect(await capRow(db, LABEL)).toMatchObject(LISTED);
    await newVersionSince(db, "6 days 23 hours");
    expect((await run(tx)).rows_affected).toBe(0);
    expect(await capRow(db, RECALLS)).toMatchObject(DARK);
    await newVersionSince(db, "7 days 1 minute");
    expect((await run(tx)).rows_affected).toBe(1);
    expect(await capRow(db, RECALLS)).toMatchObject(LISTED);
  });

  const setAgain = (column: string): Step => (db, slug) =>
    db.query(`UPDATE capabilities SET ${column} = $1 WHERE slug = $2`, [JSON.stringify(manifestOf(slug)[column]), slug]);
  const passed = query(`DELETE FROM test_results WHERE passed = false`);
  const spoilt: [string, Step, Step][] = [
    ["it has no personal-data label", cap("processes_personal_data = false"), cap("processes_personal_data = true")],
    ["the onboarding hook failed", cap("lifecycle_state = 'hook_failed'"), cap("lifecycle_state = 'validating'")],
    ["the price is not the approved one", cap("price_cents = price_cents + 1"), cap("price_cents = price_cents - 1")],
    [
      "promotion is not armed",
      async () => { vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", undefined); },
      async () => { vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true"); },
    ],
    ["no executor is registered", async (_db, slug) => { executor.missing = slug; }, async () => { executor.missing = ""; }],
    ["latency is missing", cap("avg_latency_ms = NULL"), cap("avg_latency_ms = 300")],
    ["the transparency tag is missing", cap("transparency_tag = NULL"), cap("transparency_tag = 'algorithmic'")],
    ["the input schema has no properties", cap("input_schema = '{}'"), setAgain("input_schema")],
    ["the output schema has no properties", cap("output_schema = '{}'"), setAgain("output_schema")],
    ["reliability is missing", cap("output_field_reliability = NULL"), setAgain("output_field_reliability")],
    ["one output field has no reliability", cap("output_field_reliability = output_field_reliability - 'summary'"), setAgain("output_field_reliability")],
    ["there is no active limitation", query(`UPDATE capability_limitations SET active = false`), query(`UPDATE capability_limitations SET active = true`)],
    ["one known answer failed days ago", (db, slug) => result(db, "known_answer", false, "3 days 2 hours", slug), passed],
    ["the latest known answer failed", (db, slug) => result(db, "known_answer", false, "5 minutes", slug), passed],
    [
      "the circuit breaker is open",
      (db, slug) => db.query(`INSERT INTO source_health (capability_slug, state) VALUES ($1, 'open')`, [slug]),
      query(`UPDATE source_health SET state = 'closed'`),
    ],
    ["it is not marketplace eligible", cap("marketplace_eligible = false"), cap("marketplace_eligible = true")],
    [
      "it was taken down before",
      (db, slug) =>
        db.query(
          `INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
           VALUES ('lifecycle_transition', $1, 1, 'Unpublished by admin', '{}')`, [slug]),
      query(`DELETE FROM health_monitor_events`),
    ],
    ["a suite is switched off", query(`UPDATE test_suites SET active = false WHERE test_type = 'negative'`), query(`UPDATE test_suites SET active = true`)],
    ["the results are stale", query(`UPDATE test_results SET executed_at = now() - interval '8 days'`), (db, slug) => testDays(db, 6, slug)],
  ];
  it.each([LABEL, RECALLS].flatMap((slug) => spoilt.map(([label, spoil, repair]) => [slug, label, spoil, repair] as const)))(
    "%s waits with no ledger row when %s, and is listed once that is put right",
    async (slug, _label, spoil, repair) => {
      const db = await database();
      await onboard(db, slug);
      await spoil(db, slug);
      const before = await capRow(db, slug);
      const eventsBefore = await events(db);
      const { tx } = recordingExecutor(db);
      expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining(`${slug}: waiting: onboarded, but no`) });
      expect(await capRow(db, slug)).toEqual(before);
      expect(await ledger(db)).toEqual({});
      expect(await events(db)).toEqual(eventsBefore);

      await repair(db, slug);
      expect((await run(tx)).rows_affected).toBe(1);
      expect(await capRow(db, slug)).toMatchObject(LISTED);
    },
  );

  it("waits while no source-terms record permits it", async () => {
    const db = await database();
    await onboard(db, LABEL);
    await onboard(db, RECALLS);
    const { tx } = recordingExecutor(db);
    expect((await run(tx, [{ capabilities: [LABEL], resale: "unverified" }])).outcome).toMatch(/no permitted source-terms record.*no permitted source-terms record/);
    expect((await run(tx, [{ capabilities: [LABEL], resale: "permitted" }])).rows_affected).toBe(1);
    expect(await capRow(db, RECALLS)).toMatchObject(DARK);
    // The real register permits both.
    expect((await run(tx)).rows_affected).toBe(1);
  });

  it.each<[string, Step]>([
    ["already listed", cap("visible = true, lifecycle_state = 'active'")],
    ["suspended", cap("lifecycle_state = 'suspended'")],
    ["inactive", cap("is_active = false")],
    ["deactivated with a reason", cap("deactivation_reason = 'withdrawn'")],
  ])("leaves a row that is %s untouched, and records only that tool", async (_label, move) => {
    const db = await database();
    await onboard(db, LABEL);
    await move(db, LABEL);
    const before = await capRow(db, LABEL);
    expect(await run(recordingExecutor(db).tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("left as it is") });
    expect(await capRow(db, LABEL)).toEqual(before);
    expect(await events(db)).toHaveLength(0);
    expect(await ledger(db)).toEqual({ [keyOf(LABEL)]: 0 });
  });

  describe("the daily run after the promotion job", () => {
    it("lists a tool whose week is done, without a boot", async () => {
      const db = await database();
      live.db = asInProduction(db);
      // The job's own part needs a connection string and stops without one.
      vi.stubEnv("DATABASE_URL", undefined);
      startCapabilityPromotion();
      const daily = job.handler!;
      await onboard(db, LABEL, 4);
      expect(await daily()).toEqual({ outcome: "skipped-no-db" });
      expect(await capRow(db, LABEL)).toMatchObject(DARK);
      await db.query(`DELETE FROM test_results`);
      await testDays(db, 5, LABEL);
      await daily();
      expect(await capRow(db, LABEL)).toMatchObject(LISTED);
      await daily();
      expect(await events(db)).toHaveLength(1);
    });

    it("writes nothing while promotion is not armed, and never throws", async () => {
      const db = await database();
      live.db = asInProduction(db);
      await onboard(db, LABEL);
      vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "false");
      await runDailyListing();
      expect(await capRow(db, LABEL)).toMatchObject(DARK);
      live.db = { transaction: () => Promise.reject(new Error("no database")) };
      await expect(runDailyListing()).resolves.toBeUndefined();
    });
  });
});
