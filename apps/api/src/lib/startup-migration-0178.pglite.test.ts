/**
 * Block 0178 against real Postgres (PGlite): us-company-data-cobalt is switched
 * back on only from the exact shape the 2026-12-22 pause left, and only once.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  COBALT_SLUG,
  COBALT_WITHDRAWN_MARKER,
  runMigration0170_listCobaltWhenKeyed,
} from "../startup-migrations/blocks/0170-list-cobalt-when-keyed.js";
import {
  COBALT_RELIST_LEDGER_KEY,
  runMigration0178_relistCobalt,
} from "../startup-migrations/blocks/0178-relist-cobalt.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { BLOCKS } from "./startup-migrations.js";

const SCHEMA = `
  CREATE TABLE capabilities (
    slug text PRIMARY KEY, is_active boolean NOT NULL, visible boolean NOT NULL,
    x402_enabled boolean NOT NULL, lifecycle_state text NOT NULL,
    deactivation_reason text, price_cents int NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
  );
  CREATE TABLE health_monitor_events (
    id serial PRIMARY KEY, event_type text NOT NULL, capability_slug text,
    tier int NOT NULL, action_taken text NOT NULL, details jsonb, human_override boolean
  );
`;

const dialect = new PgDialect();
let pg: PGlite;
let params: unknown[];
let tx: MigrationExecutor;

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(SCHEMA);
  params = [];
  tx = {
    execute: async (q: SQL) => {
      const built = dialect.sqlToQuery(q);
      params.push(...built.params);
      return (await pg.query(built.sql, built.params as unknown[])).rows;
    },
  } as unknown as MigrationExecutor;
});
afterEach(async () => {
  await pg.close();
  vi.unstubAllEnvs();
});

/** The row the pause left: block 0170's listing with the three flags cleared by the DEACTIVATED sync. */
const PAUSED = {
  is_active: false,
  visible: false,
  x402_enabled: false,
  lifecycle_state: "active",
  deactivation_reason: null as string | null,
  price_cents: 250,
};
const LISTED = { ...PAUSED, is_active: true, visible: true, x402_enabled: true };

async function insert(over: Partial<typeof PAUSED> = {}, slug = COBALT_SLUG) {
  const r = { ...PAUSED, ...over };
  await pg.query(
    `INSERT INTO capabilities (slug, is_active, visible, x402_enabled, lifecycle_state, deactivation_reason, price_cents)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [slug, r.is_active, r.visible, r.x402_enabled, r.lifecycle_state, r.deactivation_reason, r.price_cents],
  );
}
const row = async (slug = COBALT_SLUG) =>
  (await pg.query(
    `SELECT is_active, visible, x402_enabled, lifecycle_state, deactivation_reason, price_cents FROM capabilities WHERE slug = $1`,
    [slug],
  )).rows[0];
const events = async () =>
  (await pg.query<{ event_type: string; action_taken: string; details: Record<string, string> }>(
    `SELECT event_type, action_taken, details FROM health_monitor_events`,
  )).rows;
const ledger = async () =>
  (await pg.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows;

describe("block 0178: relist us-company-data-cobalt", () => {
  it("is registered after 0170, and the executor is no longer deactivated", () => {
    expect(BLOCKS.indexOf(runMigration0178_relistCobalt)).toBeGreaterThan(
      BLOCKS.indexOf(runMigration0170_listCobaltWhenKeyed),
    );
    expect(getDeactivatedCapabilities().has(COBALT_SLUG)).toBe(false);
  });

  it("restores the paused row, with its promotion event and ledger row, and no other row", async () => {
    await insert();
    await insert({}, "other-paused-tool");
    const result = await runMigration0178_relistCobalt(tx, true);
    expect(result.rows_affected).toBe(1);
    expect(await row()).toEqual(LISTED);
    expect(await row("other-paused-tool")).toEqual(PAUSED);
    const [event, ...rest] = await events();
    expect(rest).toEqual([]);
    expect(event).toMatchObject({ event_type: "capability_promotion", action_taken: "promoted_with_x402" });
    expect(event.details).toMatchObject({ mode: "enforce", source: "startup-migration 0178" });
    expect(await ledger()).toEqual([{ block: COBALT_RELIST_LEDGER_KEY, rows_affected: 1 }]);
    for (const p of params) {
      expect(p).not.toBeInstanceOf(Date);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
  });

  it("acts once: a later delisting of the same shape is not undone", async () => {
    await insert();
    await runMigration0178_relistCobalt(tx, true);
    await pg.query(`UPDATE capabilities SET is_active = false, visible = false, x402_enabled = false`);
    expect((await runMigration0178_relistCobalt(tx, true)).rows_affected).toBe(0);
    expect(await row()).toEqual(PAUSED);
    expect(await events()).toHaveLength(1);
  });

  it.each([
    ["an already active row", LISTED],
    ["a row withdrawn for another reason", { ...PAUSED, deactivation_reason: "vendor: terms" }],
    ["a row carrying 0170's marker", { ...PAUSED, deactivation_reason: COBALT_WITHDRAWN_MARKER }],
    ["a quarantined row", { ...PAUSED, lifecycle_state: "suspended" }],
    ["a row with one flag still on", { ...PAUSED, is_active: true }],
  ])("leaves %s alone", async (_name, shape) => {
    await insert(shape);
    for (const keyed of [true, false]) {
      await pg.exec(`DROP TABLE IF EXISTS startup_migration_ledger`);
      expect((await runMigration0178_relistCobalt(tx, keyed)).rows_affected).toBe(0);
    }
    expect(await row()).toEqual(shape);
    expect(await events()).toEqual([]);
  });

  it("does nothing when the row is missing", async () => {
    expect((await runMigration0178_relistCobalt(tx, true)).rows_affected).toBe(0);
    expect(await events()).toEqual([]);
    expect(await ledger()).toEqual([{ block: COBALT_RELIST_LEDGER_KEY, rows_affected: 0 }]);
  });

  it("without the key: active but off both rails, and 0170 lists it when the key returns", async () => {
    vi.stubEnv("COBALT_API_KEY", "");
    await insert();
    await runMigration0178_relistCobalt(tx);
    expect(await row()).toEqual({ ...PAUSED, is_active: true, deactivation_reason: COBALT_WITHDRAWN_MARKER });
    expect(await events()).toEqual([]);
    await runMigration0170_listCobaltWhenKeyed(tx, true);
    expect(await row()).toEqual(LISTED);
  });

  it("boot order with the key: 0170 leaves the paused row off, 0178 restores it, the next boot changes nothing", async () => {
    vi.stubEnv("COBALT_API_KEY", "test-key-not-real");
    await insert();
    await pg.exec(`CREATE TABLE startup_migration_ledger (block text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now(), rows_affected integer NOT NULL DEFAULT 0);
      INSERT INTO startup_migration_ledger (block, rows_affected) VALUES ('0170_listCobalt', 1);`);
    expect((await runMigration0170_listCobaltWhenKeyed(tx)).rows_affected).toBe(0);
    expect(await row()).toEqual(PAUSED);
    await runMigration0178_relistCobalt(tx);
    for (const block of [runMigration0170_listCobaltWhenKeyed, runMigration0178_relistCobalt]) {
      expect((await block(tx)).rows_affected).toBe(0);
    }
    expect(await row()).toEqual(LISTED);
  });
});
