/**
 * Block 0185 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): us-carrier-check waits until onboarding has created its row, is
 * listed once at the manifest price with a promotion event, and a row in any
 * other shape, or a later quarantine, is left alone.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import yaml from "js-yaml";
import {
  runMigration0185_listUsCarrierCheck,
  US_CARRIER_CHECK_PRICE_CENTS,
  US_CARRIER_CHECK_SLUG,
  US_CARRIER_LISTING_LEDGER_KEY,
} from "../startup-migrations/blocks/0185-list-us-carrier-check.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

type Cap = { slug?: string; is_active?: boolean; visible?: boolean; lifecycle_state?: string; price_cents?: number; deactivation_reason?: string | null };

async function addCap(db: PGlite, c: Cap = {}) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, lifecycle_state, deactivation_reason, x402_enabled)
     VALUES ($1, 'US Carrier Check', 'd', 'company-data', '{}', '{}', $2, $3, $4, $5, $6, false)`,
    [c.slug ?? US_CARRIER_CHECK_SLUG, c.price_cents ?? US_CARRIER_CHECK_PRICE_CENTS, c.is_active ?? true,
     c.visible ?? false, c.lifecycle_state ?? "validating", c.deactivation_reason ?? null],
  );
}
const capRow = async (db: PGlite, slug = US_CARRIER_CHECK_SLUG) =>
  (await db.query(`SELECT visible, lifecycle_state, x402_enabled, is_active, price_cents FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const ledger = async (db: PGlite) =>
  (await db.query<{ rows_affected: number }>(`SELECT rows_affected FROM startup_migration_ledger WHERE block = $1`, [US_CARRIER_LISTING_LEDGER_KEY])).rows;
const events = async (db: PGlite) =>
  (await db.query<{ details: Record<string, unknown> }>(
    `SELECT event_type, capability_slug, tier, action_taken, details, human_override FROM health_monitor_events`)).rows;

describe("block 0185: list us-carrier-check", () => {
  it("is registered as every_boot (a waiting return is not completion)", () => {
    expect(BLOCKS.map((fn) => fn.name)).toContain("runMigration0185_listUsCarrierCheck");
    expect(BLOCK_RUN_POLICY.runMigration0185_listUsCarrierCheck.policy).toBe("every_boot");
  });

  it("lists at the manifest price", () => {
    const m = yaml.load(readFileSync(resolve(import.meta.dirname, "../../../../manifests/us-carrier-check.yaml"), "utf8")) as { slug: string; price_cents: number };
    expect(m.slug).toBe(US_CARRIER_CHECK_SLUG);
    expect(m.price_cents).toBe(US_CARRIER_CHECK_PRICE_CENTS);
  });

  it("waits, writing nothing, until onboarding has created the row, then lists it", async () => {
    const db = await realSchemaDb();
    const { tx } = recordingExecutor(db);
    expect((await runMigration0185_listUsCarrierCheck(tx)).outcome).toMatch(/waiting, not onboarded yet/);
    expect(await ledger(db)).toHaveLength(0);
    expect(await events(db)).toHaveLength(0);

    await addCap(db);
    expect((await runMigration0185_listUsCarrierCheck(tx)).rows_affected).toBe(1);
    expect(await capRow(db)).toMatchObject({ visible: true, lifecycle_state: "active", x402_enabled: true });
  });

  it("lists the dark row once with its event, touches no other row, and binds no Date or Buffer", async () => {
    const db = await realSchemaDb();
    await addCap(db);
    await addCap(db, { slug: "another-dark-tool" });
    const { tx, params } = recordingExecutor(db);
    const r = await runMigration0185_listUsCarrierCheck(tx);
    expect(r).toMatchObject({ block: "0185_listUsCarrierCheck", rows_affected: 1 });
    expect(r.outcome).toMatch(/listed \(active, visible, x402\)/);
    expect(params.length).toBeGreaterThan(0);
    for (const p of params.flat()) {
      expect(p instanceof Date).toBe(false);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
    expect(await capRow(db)).toMatchObject({ visible: true, lifecycle_state: "active", x402_enabled: true, price_cents: 5 });
    expect(await capRow(db, "another-dark-tool")).toMatchObject({ visible: false, lifecycle_state: "validating", x402_enabled: false });
    const ev = await events(db);
    expect(ev).toHaveLength(1);
    expect(ev[0]).toMatchObject({ event_type: "capability_promotion", capability_slug: US_CARRIER_CHECK_SLUG, tier: 1, action_taken: "promoted", human_override: true });
    expect(ev[0].details).toMatchObject({ mode: "enforce", dec: "DEC-20261221-B", source: "startup-migration 0185" });
    expect((await ledger(db))[0].rows_affected).toBe(1);

    // Act once: a later quarantine back to the dark shape is not undone.
    await db.query(`UPDATE capabilities SET visible = false, lifecycle_state = 'validating', x402_enabled = false WHERE slug = $1`, [US_CARRIER_CHECK_SLUG]);
    expect((await runMigration0185_listUsCarrierCheck(tx)).outcome).toMatch(/already applied once/);
    expect(await capRow(db)).toMatchObject({ visible: false, lifecycle_state: "validating", x402_enabled: false });
    expect(await events(db)).toHaveLength(1);
  });

  it.each<[string, Cap]>([
    ["already visible", { visible: true }],
    ["suspended", { lifecycle_state: "suspended" }],
    ["inactive", { is_active: false }],
    ["deactivated with a reason", { deactivation_reason: "withdrawn" }],
    ["repriced", { price_cents: 25 }],
  ])("leaves a row that is %s untouched, and records the ledger", async (_label, c) => {
    const db = await realSchemaDb();
    await addCap(db, c);
    const before = await capRow(db);
    const { tx } = recordingExecutor(db);
    const r = await runMigration0185_listUsCarrierCheck(tx);
    expect(r).toMatchObject({ rows_affected: 0 });
    expect(r.outcome).toMatch(/not in the dark onboarding shape/);
    expect(await capRow(db)).toEqual(before);
    expect(await events(db)).toHaveLength(0);
    expect((await ledger(db))[0].rows_affected).toBe(0);
  });
});
