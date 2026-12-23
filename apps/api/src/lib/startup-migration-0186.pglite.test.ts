/**
 * Block 0186 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): each of the two US tools waits until onboarding has created its row,
 * is listed once at its manifest price with a promotion event, independently of
 * the other, and a row in any other shape, or a later quarantine, is left alone.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import yaml from "js-yaml";
import {
  runMigration0186_listUsDeviceAndRecallTools as run,
  US_TOOL_LISTINGS,
  usToolListingLedgerKey,
} from "../startup-migrations/blocks/0186-list-us-device-and-recall-tools.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const [DEVICE, RECALL] = US_TOOL_LISTINGS;
type Cap = { price_cents?: number; is_active?: boolean; visible?: boolean; lifecycle_state?: string; deactivation_reason?: string | null };

async function addCap(db: PGlite, slug: string, price: number, c: Cap = {}) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, lifecycle_state, deactivation_reason, x402_enabled)
     VALUES ($1, 'n', 'd', 'data-extraction', '{}', '{}', $2, $3, $4, $5, $6, false)`,
    [slug, c.price_cents ?? price, c.is_active ?? true, c.visible ?? false, c.lifecycle_state ?? "validating", c.deactivation_reason ?? null],
  );
}
const capRow = async (db: PGlite, slug: string) =>
  (await db.query(`SELECT visible, lifecycle_state, x402_enabled, is_active, price_cents FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const ledger = async (db: PGlite, slug: string) =>
  (await db.query<{ rows_affected: number }>(`SELECT rows_affected FROM startup_migration_ledger WHERE block = $1`, [usToolListingLedgerKey(slug)])).rows;
const events = async (db: PGlite) =>
  (await db.query<{ capability_slug: string; details: Record<string, unknown> }>(
    `SELECT event_type, capability_slug, tier, action_taken, details, human_override FROM health_monitor_events`)).rows;

const LISTED = { visible: true, lifecycle_state: "active", x402_enabled: true };
const DARK = { visible: false, lifecycle_state: "validating", x402_enabled: false };

// Several fresh databases per test; a loaded machine needs more than the default five seconds.
describe("block 0186: list the two US tools", { timeout: 30_000 }, () => {
  it("is registered as every_boot (a waiting return is not completion)", () => {
    expect(BLOCKS.map((fn) => fn.name)).toContain("runMigration0186_listUsDeviceAndRecallTools");
    expect(BLOCK_RUN_POLICY.runMigration0186_listUsDeviceAndRecallTools.policy).toBe("every_boot");
  });

  it.each(US_TOOL_LISTINGS)("lists $slug at its manifest price", ({ slug, priceCents }) => {
    const m = yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as { slug: string; price_cents: number };
    expect(m).toMatchObject({ slug, price_cents: priceCents });
  });

  it("waits for each tool on its own, writing nothing for one that is not onboarded", async () => {
    const db = await realSchemaDb();
    const { tx } = recordingExecutor(db);
    const first = await run(tx);
    expect(first.rows_affected).toBe(0);
    expect(first.outcome.match(/waiting, not onboarded yet/g)).toHaveLength(2);
    expect(await events(db)).toHaveLength(0);

    await addCap(db, RECALL.slug, RECALL.priceCents);
    expect((await run(tx)).rows_affected).toBe(1);
    expect(await capRow(db, RECALL.slug)).toMatchObject(LISTED);
    expect(await ledger(db, DEVICE.slug)).toHaveLength(0);

    await addCap(db, DEVICE.slug, DEVICE.priceCents);
    expect((await run(tx)).rows_affected).toBe(1);
    expect(await capRow(db, DEVICE.slug)).toMatchObject(LISTED);
    expect(await events(db)).toHaveLength(2);
  });

  it("lists both dark rows once with their events, touches no other row, and binds no Date or Buffer", async () => {
    const db = await realSchemaDb();
    for (const t of US_TOOL_LISTINGS) await addCap(db, t.slug, t.priceCents);
    await addCap(db, "another-dark-tool", 5);
    const { tx, params } = recordingExecutor(db);
    expect(await run(tx)).toMatchObject({ block: "0186_listUsDeviceAndRecallTools", rows_affected: 2 });
    expect(params.length).toBeGreaterThan(0);
    for (const p of params.flat()) {
      expect(p instanceof Date).toBe(false);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
    for (const t of US_TOOL_LISTINGS) {
      expect(await capRow(db, t.slug)).toMatchObject({ ...LISTED, price_cents: t.priceCents });
      expect((await ledger(db, t.slug))[0].rows_affected).toBe(1);
    }
    expect(await capRow(db, "another-dark-tool")).toMatchObject(DARK);
    const ev = await events(db);
    expect(ev.map((e) => e.capability_slug).sort()).toEqual([DEVICE.slug, RECALL.slug]);
    expect(ev[0]).toMatchObject({ event_type: "capability_promotion", tier: 1, action_taken: "promoted", human_override: true });
    expect(ev[0].details).toMatchObject({ mode: "enforce", source: "startup-migration 0186" });

    // Act once: a later quarantine back to the dark shape is not undone.
    await db.query(`UPDATE capabilities SET visible = false, lifecycle_state = 'validating', x402_enabled = false WHERE slug = $1`, [DEVICE.slug]);
    const again = await run(tx);
    expect(again.rows_affected).toBe(0);
    expect(again.outcome.match(/already applied once/g)).toHaveLength(2);
    expect(await capRow(db, DEVICE.slug)).toMatchObject(DARK);
    expect(await events(db)).toHaveLength(2);
  });

  it.each<[string, Cap]>([
    ["already visible", { visible: true }],
    ["suspended", { lifecycle_state: "suspended" }],
    ["inactive", { is_active: false }],
    ["deactivated with a reason", { deactivation_reason: "withdrawn" }],
    ["repriced", { price_cents: 25 }],
  ])("leaves a row that is %s untouched, and records the ledger", async (_label, c) => {
    const db = await realSchemaDb();
    for (const t of US_TOOL_LISTINGS) await addCap(db, t.slug, t.priceCents, c);
    const before = await Promise.all(US_TOOL_LISTINGS.map((t) => capRow(db, t.slug)));
    const { tx } = recordingExecutor(db);
    const r = await run(tx);
    expect(r.rows_affected).toBe(0);
    expect(r.outcome.match(/not in the dark onboarding shape/g)).toHaveLength(2);
    expect(await Promise.all(US_TOOL_LISTINGS.map((t) => capRow(db, t.slug)))).toEqual(before);
    expect(await events(db)).toHaveLength(0);
    for (const t of US_TOOL_LISTINGS) expect((await ledger(db, t.slug))[0].rows_affected).toBe(0);
  });
});
