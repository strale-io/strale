import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  runMigration0176_x402EnableWebDevTools,
  X402_ENABLE_0176,
} from "../startup-migrations/blocks/0176-x402-enable-web-dev-tools.js";

/**
 * Real Postgres (PGlite). Block 0176 must open x402 only for its listed slugs,
 * only from the servable shape, never close anything, never trip block 0099's
 * no-half-quarantine CHECK, and do nothing on a second boot.
 */
const dialect = new PgDialect();

const SCHEMA = `
  CREATE TABLE capabilities (
    id serial PRIMARY KEY, slug text UNIQUE NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    visible boolean NOT NULL DEFAULT true,
    x402_enabled boolean NOT NULL DEFAULT false,
    marketplace_eligible boolean NOT NULL DEFAULT true,
    lifecycle_state varchar(20) NOT NULL DEFAULT 'active',
    deactivation_reason text,
    is_free_tier boolean NOT NULL DEFAULT false,
    processes_personal_data boolean NOT NULL DEFAULT false,
    gdpr_art_22_classification varchar(20) NOT NULL DEFAULT 'data_lookup',
    avg_latency_ms integer,
    updated_at timestamptz NOT NULL DEFAULT '2026-01-01T00:00:00Z',
    CONSTRAINT capabilities_no_half_quarantine CHECK (NOT ("is_active" AND NOT "visible" AND "x402_enabled"))
  );
  CREATE TABLE health_monitor_events (
    id serial PRIMARY KEY, event_type varchar(50) NOT NULL, capability_slug text,
    tier integer, action_taken text, details jsonb, human_override boolean,
    created_at timestamptz NOT NULL DEFAULT now()
  );
`;

function executorFor(db: PGlite) {
  return {
    execute: async (q: SQL) => {
      const { sql, params } = dialect.sqlToQuery(q);
      const res = await db.query(sql, params as unknown[]);
      return Object.assign([...res.rows], { count: res.affectedRows ?? 0 });
    },
  };
}

const LISTED = X402_ENABLE_0176.map((e) => e.slug);

async function fresh(rows: Array<Record<string, unknown>>) {
  const db = new PGlite();
  await db.exec(SCHEMA);
  for (const r of rows) {
    const cols = Object.keys(r);
    await db.query(
      `INSERT INTO capabilities (${cols.join(", ")}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(", ")})`,
      Object.values(r),
    );
  }
  return db;
}

async function state(db: PGlite) {
  return (
    await db.query<{ slug: string; x402_enabled: boolean; visible: boolean; lifecycle_state: string; updated_at: Date }>(
      `SELECT slug, x402_enabled, visible, lifecycle_state, updated_at FROM capabilities ORDER BY slug`,
    )
  ).rows;
}

describe("block 0176 against real Postgres", () => {
  it("opens x402 for both listed tools and writes one non-listing event each", async () => {
    const db = await fresh([{ slug: "diff-review" }, { slug: "workflow-security-audit" }]);
    const res = await runMigration0176_x402EnableWebDevTools(executorFor(db) as never);
    expect(res.rows_affected).toBe(2);
    const rows = await state(db);
    expect(rows.every((r) => r.x402_enabled && r.visible && r.lifecycle_state === "active")).toBe(true);
    const events = (await db.query<{ capability_slug: string; event_type: string; action_taken: string; details: { mode: string } }>(
      `SELECT capability_slug, event_type, action_taken, details FROM health_monitor_events ORDER BY capability_slug`,
    )).rows;
    expect(events.map((e) => e.capability_slug)).toEqual([...LISTED].sort());
    expect(events.every((e) => e.event_type === "capability_promotion" && e.action_taken === "x402_opened")).toBe(true);
  });

  it("touches no slug outside its list, even one in the same servable shape", async () => {
    const db = await fresh([{ slug: "diff-review" }, { slug: "secret-scan" }, { slug: "pep-check" }]);
    await runMigration0176_x402EnableWebDevTools(executorFor(db) as never);
    const rows = await state(db);
    const other = rows.filter((r) => !LISTED.includes(r.slug));
    expect(other.every((r) => r.x402_enabled === false)).toBe(true);
    expect(other.every((r) => r.updated_at.toISOString() === "2026-01-01T00:00:00.000Z")).toBe(true);
  });

  const notServable: Array<[string, Record<string, unknown>]> = [
    ["dark (not visible)", { visible: false }],
    ["inactive", { is_active: false }],
    ["not marketplace eligible", { marketplace_eligible: false }],
    ["degraded", { lifecycle_state: "degraded" }],
    ["validating", { lifecycle_state: "validating" }],
    ["switched off with a reason", { deactivation_reason: "founder: hold" }],
    ["free tier", { is_free_tier: true }],
    ["processing personal data", { processes_personal_data: true }],
    ["a screening signal", { gdpr_art_22_classification: "screening_signal" }],
    ["on the async path", { avg_latency_ms: 10_001 }],
  ];
  for (const [label, shape] of notServable) {
    it(`leaves a listed tool that is ${label} exactly as it is`, async () => {
      const db = await fresh([{ slug: "diff-review", ...shape }]);
      const before = await state(db);
      const res = await runMigration0176_x402EnableWebDevTools(executorFor(db) as never);
      expect(res.rows_affected).toBe(0);
      expect(await state(db)).toEqual(before);
      expect((await db.query(`SELECT 1 FROM health_monitor_events`)).rows).toHaveLength(0);
    });
  }

  it("opens a tool at exactly the async threshold and one with no latency recorded", async () => {
    const db = await fresh([{ slug: "diff-review", avg_latency_ms: 10_000 }, { slug: "workflow-security-audit" }]);
    expect((await runMigration0176_x402EnableWebDevTools(executorFor(db) as never)).rows_affected).toBe(2);
  });

  it("never closes x402: a listed tool already on the rail stays on, with no event", async () => {
    const db = await fresh([{ slug: "diff-review", x402_enabled: true }, { slug: "workflow-security-audit" }]);
    await runMigration0176_x402EnableWebDevTools(executorFor(db) as never);
    expect((await state(db)).every((r) => r.x402_enabled)).toBe(true);
    const events = (await db.query<{ capability_slug: string }>(`SELECT capability_slug FROM health_monitor_events`)).rows;
    expect(events.map((e) => e.capability_slug)).toEqual(["workflow-security-audit"]);
  });

  it("is idempotent, and does not reopen a tool taken off x402 after it ran", async () => {
    const db = await fresh([{ slug: "diff-review" }, { slug: "workflow-security-audit" }]);
    await runMigration0176_x402EnableWebDevTools(executorFor(db) as never);
    // The quality floor (or an operator) later takes one off the rail.
    await db.exec(`UPDATE capabilities SET visible = false, x402_enabled = false WHERE slug = 'diff-review'`);
    const snapshot = await state(db);
    const second = await runMigration0176_x402EnableWebDevTools(executorFor(db) as never);
    expect(second.rows_affected).toBe(0);
    expect(second.outcome).toMatch(/already applied once/);
    expect(await state(db)).toEqual(snapshot);
    expect((await db.query(`SELECT 1 FROM health_monitor_events`)).rows).toHaveLength(2);
    expect((await db.query(`SELECT block FROM startup_migration_ledger`)).rows).toHaveLength(1);
  });
});
