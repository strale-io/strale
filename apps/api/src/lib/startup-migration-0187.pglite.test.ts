/**
 * Block 0187 against the real schema (drizzle-kit DDL in PGlite):
 * uk-planning-constraints-check is listed once, only from the dark shape
 * onboarding leaves, together with its promotion event.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import {
  runMigration0187_listUkPlanningConstraintsCheck as run,
  UK_PLANNING_LISTING_LEDGER_KEY,
  UK_PLANNING_PRICE_CENTS,
  UK_PLANNING_SLUG,
} from "../startup-migrations/blocks/0187-list-uk-planning-constraints-check.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

vi.setConfig({ testTimeout: 60_000 });

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

type Row = { is_active?: boolean; visible?: boolean; lifecycle_state?: string; price_cents?: number; deactivation_reason?: string };
async function add(db: PGlite, r: Row = {}) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, lifecycle_state, deactivation_reason, x402_enabled)
     VALUES ($1, 'UK Planning Constraints Check', 'd', 'data-extraction', '{}', '{}', $2, $3, $4, $5, $6, false)`,
    [UK_PLANNING_SLUG, r.price_cents ?? UK_PLANNING_PRICE_CENTS, r.is_active ?? true, r.visible ?? false, r.lifecycle_state ?? "validating", r.deactivation_reason ?? null],
  );
}
const state = async (db: PGlite) =>
  (await db.query(`SELECT visible, lifecycle_state, x402_enabled FROM capabilities WHERE slug = $1`, [UK_PLANNING_SLUG])).rows[0];
const ledger = async (db: PGlite) =>
  (await db.query(`SELECT 1 FROM startup_migration_ledger WHERE block = $1`, [UK_PLANNING_LISTING_LEDGER_KEY])).rows.length;
const events = async (db: PGlite) =>
  (await db.query(`SELECT event_type, tier, action_taken, details, human_override FROM health_monitor_events WHERE capability_slug = $1`, [UK_PLANNING_SLUG])).rows;

describe("block 0187: list uk-planning-constraints-check, against the real schema", () => {
  it("is registered, runs every boot, and carries the manifest's price", () => {
    expect(BLOCKS).toContain(run);
    expect(BLOCK_RUN_POLICY.runMigration0187_listUkPlanningConstraintsCheck.policy).toBe("every_boot");
    const manifest = readFileSync(new URL("../../../../manifests/uk-planning-constraints-check.yaml", import.meta.url), "utf8");
    expect(manifest).toMatch(new RegExp(`^price_cents: ${UK_PLANNING_PRICE_CENTS}$`, "m"));
  });

  it("waits, writing nothing, until onboarding has created the row, then lists it", async () => {
    const db = await realSchemaDb();
    const { tx } = recordingExecutor(db);
    expect((await run(tx)).outcome).toMatch(/waiting, not onboarded yet/);
    expect(await ledger(db)).toBe(0);
    expect(await events(db)).toHaveLength(0);

    await add(db);
    expect((await run(tx)).rows_affected).toBe(1);
  });

  it("lists the dark row once with its event, binds no Date or Buffer, and never undoes a later quarantine", async () => {
    const db = await realSchemaDb();
    await add(db);
    const { tx, params } = recordingExecutor(db);
    const r = await run(tx);
    expect(r).toMatchObject({ rows_affected: 1, outcome: expect.stringMatching(/^listed/) });
    expect(params.length).toBeGreaterThan(0);
    for (const p of params) {
      expect(p).not.toBeInstanceOf(Date);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
    expect(await state(db)).toEqual({ visible: true, lifecycle_state: "active", x402_enabled: true });
    expect(await events(db)).toEqual([
      expect.objectContaining({ event_type: "capability_promotion", tier: 1, action_taken: "promoted", human_override: true, details: expect.objectContaining({ mode: "enforce", source: "startup-migration 0187" }) }),
    ]);
    expect(await ledger(db)).toBe(1);

    await db.query(`UPDATE capabilities SET visible = false, lifecycle_state = 'validating', x402_enabled = false WHERE slug = $1`, [UK_PLANNING_SLUG]);
    expect((await run(tx)).outcome).toMatch(/already applied once/);
    expect(await state(db)).toEqual({ visible: false, lifecycle_state: "validating", x402_enabled: false });
    expect(await events(db)).toHaveLength(1);
  });

  it.each<[string, Row]>([
    ["already visible", { visible: true }],
    ["suspended", { lifecycle_state: "suspended" }],
    ["inactive", { is_active: false }],
    ["deactivated with a reason", { deactivation_reason: "withdrawn" }],
    ["repriced", { price_cents: 25 }],
  ])("leaves a row that is %s untouched, and records the ledger", async (_label, r) => {
    const db = await realSchemaDb();
    await add(db, r);
    const before = await state(db);
    const { tx } = recordingExecutor(db);
    expect((await run(tx)).outcome).toMatch(/not in the dark onboarding shape/);
    expect(await state(db)).toEqual(before);
    expect(await events(db)).toHaveLength(0);
    expect(await ledger(db)).toBe(1);
  });
});
