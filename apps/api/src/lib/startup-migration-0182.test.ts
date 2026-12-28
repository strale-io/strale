/**
 * Block 0182 against real Postgres (PGlite): the three holiday tools block 0181
 * paused are switched back on only from the exact shape that pause left, only
 * when this build answers from the new source, and once.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  VENDOR_TERMS_TOOLS_0181,
  runMigration0181_pauseVendorTermsTools,
} from "../startup-migrations/blocks/0181-pause-vendor-terms-tools.js";
import {
  RELISTED_SLUGS_0182,
  answersFromBundledTable,
  relistLedgerKey0182,
  runMigration0182_relistHolidayTools,
} from "../startup-migrations/blocks/0182-relist-holiday-tools.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { registerCapability, getDirectExecutor } from "../capabilities/index.js";
import "../capabilities/public-holiday-lookup.js";
import "../capabilities/holiday-calendar.js";
import "../capabilities/business-day-check.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { BLOCKS } from "./startup-migrations.js";

const SCHEMA = `
  CREATE TABLE capabilities (
    slug text PRIMARY KEY, is_active boolean NOT NULL, visible boolean NOT NULL,
    x402_enabled boolean NOT NULL, lifecycle_state text NOT NULL,
    deactivation_reason text, freshness_category text DEFAULT 'live-fetch',
    description text, data_source text, input_schema jsonb,
    updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
  );
  CREATE TABLE solutions (
    id int PRIMARY KEY, is_active boolean NOT NULL, x402_enabled boolean NOT NULL,
    deactivation_reason text, updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
  );
  CREATE TABLE solution_steps (solution_id int NOT NULL, capability_slug text NOT NULL);
  CREATE TABLE health_monitor_events (
    id serial PRIMARY KEY, event_type text NOT NULL, capability_slug text,
    tier int NOT NULL, action_taken text NOT NULL, details jsonb, human_override boolean
  );
`;
const SLUGS = [...RELISTED_SLUGS_0182].sort();
const BRAZIL = "brazilian-company-data";
const HOLIDAY = VENDOR_TERMS_TOOLS_0181.find((t) => t.slug === "holiday-calendar")!;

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
});

type Row = {
  is_active: boolean; visible: boolean; x402_enabled: boolean;
  lifecycle_state: string; deactivation_reason: string | null;
};
/** What the DEACTIVATED boot sync leaves before block 0181 writes the reason. */
const SWITCHED_OFF: Row = {
  is_active: false, visible: false, x402_enabled: false, lifecycle_state: "active", deactivation_reason: null,
};
const PAUSED: Row = { ...SWITCHED_OFF, deactivation_reason: HOLIDAY.capabilityReason };
const LISTED: Row = { ...SWITCHED_OFF, is_active: true, visible: true, x402_enabled: true };

const insert = (slug: string, r: Row) =>
  pg.query(
    `INSERT INTO capabilities (slug, is_active, visible, x402_enabled, lifecycle_state, deactivation_reason)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [slug, r.is_active, r.visible, r.x402_enabled, r.lifecycle_state, r.deactivation_reason],
  );
const row = async (slug: string) =>
  (await pg.query<Row>(
    `SELECT is_active, visible, x402_enabled, lifecycle_state, deactivation_reason FROM capabilities WHERE slug = $1`,
    [slug],
  )).rows[0];
const eventSlugs = async () =>
  (await pg.query<{ capability_slug: string }>(
    `SELECT capability_slug FROM health_monitor_events ORDER BY capability_slug`,
  )).rows.map((r) => r.capability_slug);
const ledger = async () =>
  (await pg.query(`SELECT block, rows_affected FROM startup_migration_ledger ORDER BY block`)).rows;

describe("block 0182: relist the holiday tools block 0181 paused", () => {
  it("covers the three holiday tools, which are no longer deactivated in code; Brazil still is", () => {
    expect(SLUGS).toEqual(["business-day-check", "holiday-calendar", "public-holiday-lookup"]);
    expect(BLOCKS.indexOf(runMigration0182_relistHolidayTools)).toBeGreaterThan(
      BLOCKS.indexOf(runMigration0181_pauseVendorTermsTools),
    );
    expect(SLUGS.filter((s) => getDeactivatedCapabilities().has(s))).toEqual([]);
    expect(getDeactivatedCapabilities().has(BRAZIL)).toBe(true);
  });

  it("boot order: 0181 pauses four, 0182 relists three with an event each, the next boot changes nothing", async () => {
    for (const t of VENDOR_TERMS_TOOLS_0181) await insert(t.slug, SWITCHED_OFF);
    await insert("other-paused-tool", { ...SWITCHED_OFF, deactivation_reason: "vendor: terms" });
    await runMigration0181_pauseVendorTermsTools(tx);
    const brazil = await row(BRAZIL);
    expect(brazil.deactivation_reason).toContain("block 0181");

    expect((await runMigration0182_relistHolidayTools(tx)).rows_affected).toBe(3);
    await runMigration0181_pauseVendorTermsTools(tx);
    expect((await runMigration0182_relistHolidayTools(tx)).rows_affected).toBe(0);

    for (const s of SLUGS) expect(await row(s)).toEqual(LISTED);
    expect(await row(BRAZIL)).toEqual(brazil);
    const fresh = await pg.query(`SELECT slug FROM capabilities WHERE freshness_category = 'reference-data' ORDER BY slug`);
    expect(fresh.rows).toEqual(SLUGS.map((slug) => ({ slug })));
    expect(await row("other-paused-tool")).toEqual({ ...SWITCHED_OFF, deactivation_reason: "vendor: terms" });
    expect(await eventSlugs()).toEqual(SLUGS);
    expect(await ledger()).toEqual(SLUGS.map((s) => ({ block: relistLedgerKey0182(s), rows_affected: 1 })));
    for (const p of params) {
      expect(p).not.toBeInstanceOf(Date);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
  });

  it("acts once: a later delisting is not undone", async () => {
    await insert(HOLIDAY.slug, PAUSED);
    await runMigration0182_relistHolidayTools(tx);
    expect(await row(HOLIDAY.slug)).toEqual(LISTED);
    await pg.query(
      `UPDATE capabilities SET is_active = false, visible = false, x402_enabled = false, deactivation_reason = $1`,
      [HOLIDAY.capabilityReason],
    );
    expect((await runMigration0182_relistHolidayTools(tx)).rows_affected).toBe(0);
    expect(await row(HOLIDAY.slug)).toEqual(PAUSED);
  });

  it("keeps a tool off when the build does not answer from the new source, and tries again next boot", async () => {
    for (const s of SLUGS) {
      const reason = VENDOR_TERMS_TOOLS_0181.find((t) => t.slug === s)!.capabilityReason;
      await insert(s, { ...PAUSED, deactivation_reason: reason });
    }
    const first = await runMigration0182_relistHolidayTools(tx, async (s) => s !== HOLIDAY.slug);
    expect(first.rows_affected).toBe(2);
    expect(first.outcome).toContain("NOT relisted, this build does not answer from the new holiday source: holiday-calendar");
    expect(await row(HOLIDAY.slug)).toEqual(PAUSED);
    expect((await runMigration0182_relistHolidayTools(tx)).rows_affected).toBe(1);
    expect(await row(HOLIDAY.slug)).toEqual(LISTED);
  });

  it("the build check passes on this build and refuses another source, a wrong answer, a failure and a missing executor", async () => {
    const real = getDirectExecutor("holiday-calendar")!;
    for (const s of SLUGS) expect(await answersFromBundledTable(s), s).toBe(true);
    expect(await answersFromBundledTable(BRAZIL)).toBe(false);
    const good = await real({ country_code: "SE", year: 2026 });
    try {
      for (const fake of [
        async () => ({ ...good, provenance: { source: "date.nager.at", fetched_at: "" } }),
        async () => ({ ...good, output: { holidays: [] } }),
        async () => { throw new Error("table missing"); },
      ]) {
        registerCapability("holiday-calendar", fake as typeof real);
        expect(await answersFromBundledTable("holiday-calendar")).toBe(false);
      }
    } finally {
      registerCapability("holiday-calendar", real);
    }
  });

  it.each<[string, Row]>([
    ["already listed", LISTED],
    ["off for another reason", { ...SWITCHED_OFF, deactivation_reason: "withdrawn by someone else" }],
    ["off with no reason", SWITCHED_OFF],
    ["paused by 0181 and quarantined since", { ...PAUSED, lifecycle_state: "suspended" }],
    ["carrying 0181's reason with a flag still on", { ...PAUSED, visible: true }],
  ])("leaves a row alone that is %s", async (_name, shape) => {
    await insert(HOLIDAY.slug, shape);
    const first = await runMigration0182_relistHolidayTools(tx);
    expect(first.rows_affected).toBe(0);
    // Recorded as done although nothing changed: the outcome has to say so.
    expect(first.outcome).toBe(
      "NOT relisted, the row is not as block 0181 left it: public-holiday-lookup, holiday-calendar, business-day-check; recorded as done, so no later boot tries again: check by hand",
    );
    expect(await ledger()).toEqual(SLUGS.map((s) => ({ block: relistLedgerKey0182(s), rows_affected: 0 })));
    expect((await runMigration0182_relistHolidayTools(tx)).outcome).toBe("no change (already applied once for each tool)");
    expect(await row(HOLIDAY.slug)).toEqual(shape);
    expect(await eventSlugs()).toEqual([]);
  });

  it("leaves a solution 0181 withheld as it is, and says so", async () => {
    await insert(HOLIDAY.slug, SWITCHED_OFF);
    await pg.exec(`INSERT INTO solutions (id, is_active, x402_enabled) VALUES (1, true, true);
      INSERT INTO solution_steps VALUES (1, 'holiday-calendar');`);
    await runMigration0181_pauseVendorTermsTools(tx);
    const { outcome } = await runMigration0182_relistHolidayTools(tx);
    expect(outcome).toContain("relisted holiday-calendar");
    expect(outcome).toContain("1 solution(s) still withheld");
    expect((await pg.query(`SELECT is_active, x402_enabled, deactivation_reason FROM solutions`)).rows).toEqual([
      { is_active: false, x402_enabled: false, deactivation_reason: HOLIDAY.solutionReason },
    ]);
  });
});
