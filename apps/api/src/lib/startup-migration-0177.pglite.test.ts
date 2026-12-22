/**
 * Block 0177 part 1 against the real schema (drizzle-kit DDL from src/db/schema.ts,
 * in PGlite): website-launch-check and its eight steps are inserted once, only
 * when all eight components are servable, with every column the manual seed
 * writes, gate_condition included; it waits otherwise, and never recreates or
 * rewrites a row. Part 2 (listing keyword-rank-batch) is covered at the end.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  runMigration0177_websiteLaunchCheckAndKeywordBatch,
  WEBSITE_LAUNCH_CHECK_COMPONENTS,
  WEBSITE_LAUNCH_CHECK_LEDGER_KEY,
  WEBSITE_LAUNCH_CHECK_SIBLINGS,
  WEBSITE_LAUNCH_CHECK_SLUG,
  KEYWORD_BATCH_LISTING_LEDGER_KEY,
  KEYWORD_RANK_BATCH_PRICE_CENTS,
  KEYWORD_RANK_BATCH_SLUG,
} from "../startup-migrations/blocks/0177-website-launch-check-and-keyword-batch.js";
import {
  WEBSITE_LAUNCH_CHECK_ROW_0177,
  WEBSITE_LAUNCH_CHECK_STEPS_0177,
} from "../startup-migrations/data/website-launch-check-0177.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { buildComplianceCoverage } from "../db/seed-solutions.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

type CapState = { is_active?: boolean; visible?: boolean; lifecycle_state?: string };

async function addCapability(db: PGlite, slug: string, s: CapState = {}) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, lifecycle_state)
     VALUES ($1, $1, 'd', 'web', '{}', '{}', 5, $2, $3, $4)`,
    [slug, s.is_active ?? true, s.visible ?? true, s.lifecycle_state ?? "active"],
  );
}

async function addSibling(db: PGlite, slug: string, x402: boolean) {
  await db.query(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                            maintenance_level, geography, input_schema, x402_enabled)
     VALUES ($1, $1, 'd', 'data-research', 30, 20, 'data-lookup', 'near-zero', 'us-global', '{}', $2)`,
    [slug, x402],
  );
}

/** A database where everything is ready: eight servable components, both siblings on x402. */
async function readyDb(opts: { siblingsOnX402?: boolean; skip?: string; component?: [string, CapState] } = {}) {
  const db = await realSchemaDb();
  for (const slug of WEBSITE_LAUNCH_CHECK_COMPONENTS) {
    if (slug === opts.skip) continue;
    await addCapability(db, slug, opts.component?.[0] === slug ? opts.component[1] : {});
  }
  for (const sib of WEBSITE_LAUNCH_CHECK_SIBLINGS) await addSibling(db, sib, opts.siblingsOnX402 ?? true);
  return db;
}

const count = async (db: PGlite, q: string, p: unknown[] = []) =>
  Number(((await db.query<{ n: number }>(q, p)).rows[0] as { n: number }).n);
const ledgerRows = (db: PGlite) =>
  count(db, `SELECT count(*)::int AS n FROM startup_migration_ledger WHERE block = $1`, [WEBSITE_LAUNCH_CHECK_LEDGER_KEY]);
const solutionRows = (db: PGlite) =>
  count(db, `SELECT count(*)::int AS n FROM solutions WHERE slug = $1`, [WEBSITE_LAUNCH_CHECK_SLUG]);

function assertNoDateOrBuffer(params: unknown[]) {
  for (const p of params) {
    expect(p).not.toBeInstanceOf(Date);
    expect(Buffer.isBuffer(p)).toBe(false);
  }
}

describe("block 0177 frozen literals", () => {
  it("equal the catalogue entry in the columns the seed writes", () => {
    const idx = SOLUTIONS.findIndex((s) => s.slug === "website-launch-check");
    expect(idx).toBeGreaterThanOrEqual(0);
    const sol = SOLUTIONS[idx];
    expect(WEBSITE_LAUNCH_CHECK_ROW_0177).toEqual({
      slug: sol.slug,
      name: sol.name,
      description: sol.description,
      long_description: sol.longDescription ?? null,
      agent_description: sol.agentDescription ?? null,
      category: sol.category,
      price_cents: sol.priceCents,
      component_sum_cents: sol.componentSumCents,
      value_tier: sol.valueTier,
      maintenance_level: sol.maintenanceLevel,
      geography: sol.geography,
      input_schema: sol.inputSchema,
      example_input: sol.exampleInput ?? null,
      example_output: sol.exampleOutput ?? null,
      target_audience: sol.targetAudience,
      marketing_name: sol.marketingName,
      transparency_tag: sol.transparencyTag,
      extends_with: sol.extendsWith,
      compliance_coverage: buildComplianceCoverage(sol),
      display_order: idx,
    });
    expect(WEBSITE_LAUNCH_CHECK_STEPS_0177).toEqual(
      sol.steps.map((st) => ({
        capability_slug: st.capabilitySlug,
        step_order: st.stepOrder,
        can_parallel: st.canParallel,
        parallel_group: st.parallelGroup,
        input_map: st.inputMap,
        gate_condition: st.gateCondition ?? null,
      })),
    );
    expect(WEBSITE_LAUNCH_CHECK_COMPONENTS).toHaveLength(8);
  });

  it("is registered, after 0175, as every_boot (a waiting return is not completion)", () => {
    const names = BLOCKS.map((b) => b.name);
    expect(names).toContain("runMigration0177_websiteLaunchCheckAndKeywordBatch");
    expect(names.indexOf("runMigration0177_websiteLaunchCheckAndKeywordBatch")).toBeGreaterThan(
      names.indexOf("runMigration0175_paidMonitors"),
    );
    expect(BLOCK_RUN_POLICY.runMigration0177_websiteLaunchCheckAndKeywordBatch.policy).toBe("every_boot");
  });
});

describe("block 0177 against the real schema", () => {
  it("inserts the bundle and its eight steps, gate included, on x402, and records the ledger", async () => {
    const db = await readyDb();
    const { tx, params } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/website-launch-check: inserted with 8 steps, on x402/);
    expect(r.rows_affected).toBe(1);
    assertNoDateOrBuffer(params);

    const row = (await db.query<Record<string, unknown>>(`SELECT * FROM solutions WHERE slug = $1`, [WEBSITE_LAUNCH_CHECK_SLUG]))
      .rows[0];
    for (const [col, value] of Object.entries(WEBSITE_LAUNCH_CHECK_ROW_0177)) {
      expect(row[col], col).toEqual(value);
    }
    expect(row.x402_enabled).toBe(true);
    expect(row.is_active).toBe(true);
    expect(row.deactivation_reason).toBeNull();

    const steps = (
      await db.query<Record<string, unknown>>(
        `SELECT capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition,
                gate_condition IS NULL AS gate_is_sql_null, parallel_group IS NULL AS group_is_sql_null
           FROM solution_steps WHERE solution_id = $1 ORDER BY step_order`,
        [row.id],
      )
    ).rows;
    expect(steps).toHaveLength(8);
    steps.forEach((st, i) => {
      const want = WEBSITE_LAUNCH_CHECK_STEPS_0177[i];
      expect(st.capability_slug).toBe(want.capability_slug);
      expect(st.step_order).toBe(want.step_order);
      expect(st.can_parallel).toBe(want.can_parallel);
      expect(st.parallel_group).toBe(want.parallel_group);
      expect(st.input_map).toEqual(want.input_map);
      expect(st.gate_condition).toEqual(want.gate_condition);
      // A null literal is SQL NULL, never the jsonb value 'null' (solution-execute reads IS NULL as "no gate").
      expect(st.gate_is_sql_null).toBe(want.gate_condition === null);
      expect(st.group_is_sql_null).toBe(want.parallel_group === null);
    });
    expect(steps[0].gate_condition).toMatchObject({ field: "status", equals: "down" });
    expect(await ledgerRows(db)).toBe(1);
  });

  it("acts once: a second boot is a no-op, and a later delisting or deletion is not undone", async () => {
    const db = await readyDb();
    const { tx } = recordingExecutor(db);
    await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    await db.query(`UPDATE solutions SET x402_enabled = false, is_active = false WHERE slug = $1`, [WEBSITE_LAUNCH_CHECK_SLUG]);
    const again = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(again.outcome).toMatch(/website-launch-check: already applied once/);
    expect(again.rows_affected).toBe(0);
    const row = (await db.query<{ x402_enabled: boolean; is_active: boolean }>(
      `SELECT x402_enabled, is_active FROM solutions WHERE slug = $1`, [WEBSITE_LAUNCH_CHECK_SLUG])).rows[0];
    expect(row).toEqual({ x402_enabled: false, is_active: false });

    await db.query(`DELETE FROM solutions WHERE slug = $1`, [WEBSITE_LAUNCH_CHECK_SLUG]);
    await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(await solutionRows(db)).toBe(0);
  });

  it("waits while a component is missing, then inserts once it exists", async () => {
    const db = await readyDb({ skip: "page-speed-test" });
    const { tx } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/website-launch-check: waiting, components not servable yet \(page-speed-test\)/);
    expect(r.rows_affected).toBe(0);
    expect(await solutionRows(db)).toBe(0);
    expect(await ledgerRows(db)).toBe(0);

    await addCapability(db, "page-speed-test");
    const later = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(later.outcome).toMatch(/website-launch-check: inserted with 8 steps/);
    expect(await solutionRows(db)).toBe(1);
    expect(await ledgerRows(db)).toBe(1);
  });

  it.each<[string, CapState]>([
    ["hidden", { visible: false }],
    ["validating (dark onboarding)", { visible: false, lifecycle_state: "validating" }],
    ["suspended", { lifecycle_state: "suspended" }],
    ["inactive", { is_active: false }],
  ])("waits while a component is %s", async (_label, state) => {
    const db = await readyDb({ component: ["sitemap-parse", state] });
    const { tx } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/website-launch-check: waiting, .*sitemap-parse/);
    expect(await solutionRows(db)).toBe(0);
    expect(await ledgerRows(db)).toBe(0);
  });

  it("treats a probation component as servable, as the solution executor does", async () => {
    const db = await readyDb({ component: ["og-image-check", { lifecycle_state: "probation" }] });
    const { tx } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/website-launch-check: inserted/);
  });

  it("leaves x402 off when a sibling web bundle is off x402", async () => {
    const db = await readyDb({ siblingsOnX402: false });
    const { tx } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/x402 left off/);
    const row = (await db.query<{ x402_enabled: boolean }>(
      `SELECT x402_enabled FROM solutions WHERE slug = $1`, [WEBSITE_LAUNCH_CHECK_SLUG])).rows[0];
    expect(row.x402_enabled).toBe(false);
    expect(await count(db, `SELECT count(*)::int AS n FROM solution_steps`)).toBe(8);
  });

  it("leaves a hand-seeded row exactly as it is and records the ledger", async () => {
    const db = await readyDb();
    await addSibling(db, WEBSITE_LAUNCH_CHECK_SLUG, false);
    await db.query(`UPDATE solutions SET price_cents = 99 WHERE slug = $1`, [WEBSITE_LAUNCH_CHECK_SLUG]);
    const { tx } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/website-launch-check: already exists/);
    expect(r.rows_affected).toBe(0);
    const row = (await db.query<{ price_cents: number }>(
      `SELECT price_cents FROM solutions WHERE slug = $1`, [WEBSITE_LAUNCH_CHECK_SLUG])).rows[0];
    expect(row.price_cents).toBe(99);
    expect(await count(db, `SELECT count(*)::int AS n FROM solution_steps`)).toBe(0);
    expect(await ledgerRows(db)).toBe(1);
  });
});

describe("block 0177 part 2: list keyword-rank-batch, against the real schema", () => {
  type Batch = { is_active?: boolean; visible?: boolean; lifecycle_state?: string; price_cents?: number; deactivation_reason?: string | null };
  async function addBatch(db: PGlite, b: Batch = {}) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                                 is_active, visible, lifecycle_state, deactivation_reason, x402_enabled)
       VALUES ($1, 'Keyword Rank Batch', 'd', 'monitoring', '{}', '{}', $2, $3, $4, $5, $6, false)`,
      [KEYWORD_RANK_BATCH_SLUG, b.price_cents ?? KEYWORD_RANK_BATCH_PRICE_CENTS, b.is_active ?? true,
       b.visible ?? false, b.lifecycle_state ?? "validating", b.deactivation_reason ?? null],
    );
  }
  const batchRow = async (db: PGlite) =>
    (await db.query<{ visible: boolean; lifecycle_state: string; x402_enabled: boolean }>(
      `SELECT visible, lifecycle_state, x402_enabled FROM capabilities WHERE slug = $1`, [KEYWORD_RANK_BATCH_SLUG])).rows[0];
  const listingLedger = (db: PGlite) =>
    count(db, `SELECT count(*)::int AS n FROM startup_migration_ledger WHERE block = $1`, [KEYWORD_BATCH_LISTING_LEDGER_KEY]);
  const events = (db: PGlite) =>
    db.query<{ event_type: string; tier: number; action_taken: string; details: Record<string, unknown>; human_override: boolean }>(
      `SELECT event_type, tier, action_taken, details, human_override FROM health_monitor_events WHERE capability_slug = $1`,
      [KEYWORD_RANK_BATCH_SLUG]);

  it("waits, writing nothing, until onboarding has created the row", async () => {
    const db = await realSchemaDb();
    const { tx } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/keyword-rank-batch: waiting, not onboarded yet/);
    expect(await listingLedger(db)).toBe(0);
    expect((await events(db)).rows).toHaveLength(0);
  });

  it("lists the dark onboarding row once, with its promotion event, and binds no Date or Buffer", async () => {
    const db = await realSchemaDb();
    await addBatch(db);
    const { tx, params } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/keyword-rank-batch: listed \(active, visible, x402\) with its promotion event/);
    expect(r.rows_affected).toBe(1);
    assertNoDateOrBuffer(params);
    expect(await batchRow(db)).toEqual({ visible: true, lifecycle_state: "active", x402_enabled: true });
    const ev = (await events(db)).rows;
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ event_type: "capability_promotion", tier: 1, action_taken: "promoted", human_override: true });
    expect(ev[0].details).toMatchObject({ mode: "enforce", dec: "DEC-20261220-B", source: "startup-migration 0177" });
    expect(await listingLedger(db)).toBe(1);

    // Act once: a later quarantine back to the dark shape is not undone.
    await db.query(`UPDATE capabilities SET visible = false, lifecycle_state = 'validating', x402_enabled = false WHERE slug = $1`, [KEYWORD_RANK_BATCH_SLUG]);
    const again = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(again.outcome).toMatch(/keyword-rank-batch: already applied once/);
    expect(await batchRow(db)).toEqual({ visible: false, lifecycle_state: "validating", x402_enabled: false });
    expect((await events(db)).rows).toHaveLength(1);
  });

  it.each<[string, Batch]>([
    ["already visible", { visible: true }],
    ["suspended", { lifecycle_state: "suspended" }],
    ["inactive", { is_active: false }],
    ["deactivated with a reason", { deactivation_reason: "withdrawn" }],
    ["repriced", { price_cents: 25 }],
  ])("leaves a row that is %s untouched, and records the ledger", async (_label, b) => {
    const db = await realSchemaDb();
    await addBatch(db, b);
    const before = await batchRow(db);
    const { tx } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/keyword-rank-batch: exists but not in the dark onboarding shape/);
    expect(await batchRow(db)).toEqual(before);
    expect((await events(db)).rows).toHaveLength(0);
    expect(await listingLedger(db)).toBe(1);
  });

  it("runs both parts in one boot, each to its own ledger key", async () => {
    const db = await readyDb();
    await addBatch(db);
    const { tx } = recordingExecutor(db);
    const r = await runMigration0177_websiteLaunchCheckAndKeywordBatch(tx);
    expect(r.outcome).toMatch(/website-launch-check: inserted .*keyword-rank-batch: listed/);
    expect(r.rows_affected).toBe(2);
    expect(await ledgerRows(db)).toBe(1);
    expect(await listingLedger(db)).toBe(1);
  });
});
