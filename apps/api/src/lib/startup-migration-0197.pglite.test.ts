/**
 * Block 0197 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): the four Swedish company-check bundles go off both rails once with
 * one reason, nothing else moves, no sweep may switch them back on, and a later
 * relisting sticks.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  runMigration0197_pauseSwedishBundles,
  SWEDISH_BUNDLES_0197,
  SWEDISH_BUNDLES_0197_LEDGER_KEY,
  SWEDISH_BUNDLES_0197_REASON,
} from "../startup-migrations/blocks/0197-pause-swedish-bundles.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { BLOCKS } from "./startup-migrations.js";
import { wasDeactivatedDeliberately } from "./solution-activation.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const PAUSED = ["kyc-sweden", "kyb-essentials-se", "kyb-complete-se", "invoice-verify-se"];
const OTHERS = ["kyb-essentials-no", "kyb-complete-uk", "vendor-onboard"];
const OLD_REASON = "delisted 2026-12-21 (block 0171): another bundle, another reason";

async function production(over: { offAlready?: string } = {}) {
  const db = await realSchemaDb();
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, x402_enabled)
     VALUES ('swedish-company-data', 'n', 'd', 'compliance', '{}', '{}', 80, true, true, true)`,
  );
  const add = (slug: string, on: boolean, reason: string | null) =>
    db.query(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                              maintenance_level, geography, input_schema, is_active, x402_enabled, deactivation_reason)
       VALUES ($1, $1, 'd', 'compliance', 150, 120, 'compliance', 'near-zero', 'nordic', '{}', $2, $2, $3)`,
      [slug, on, reason],
    );
  for (const slug of [...PAUSED, ...OTHERS]) {
    const off = slug === over.offAlready;
    await add(slug, !off, off ? OLD_REASON : null);
  }
  await add("web3-pre-trade", false, OLD_REASON);
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0197_pauseSwedishBundles(tx) };
}

type Row = { slug: string; is_active: boolean; x402_enabled: boolean; deactivation_reason: string | null };
const state = async (db: PGlite) =>
  Object.fromEntries(
    (await db.query<Row>(`SELECT slug, is_active, x402_enabled, deactivation_reason FROM solutions`)).rows.map(
      ({ slug, ...rest }) => [slug, rest],
    ),
  );
const ledger = async (db: PGlite) =>
  (await db.query<{ block: string; rows_affected: number }>(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows;
/** Every column of the rows the block must not touch, updated_at included. */
const untouched = async (db: PGlite) => ({
  capabilities: (await db.query(`SELECT * FROM capabilities ORDER BY slug`)).rows,
  solutions: (await db.query<Row>(`SELECT * FROM solutions ORDER BY slug`)).rows.filter((r) => !PAUSED.includes(r.slug)),
});
/** The paused rows without the four columns the block writes. */
const keptColumns = async (db: PGlite) =>
  (await db.query<Record<string, unknown>>(`SELECT * FROM solutions ORDER BY slug`)).rows
    .filter((r) => PAUSED.includes(r.slug as string))
    .map(({ is_active: _a, x402_enabled: _x, deactivation_reason: _r, updated_at: _u, ...rest }) => rest);

const OFF = { is_active: false, x402_enabled: false, deactivation_reason: SWEDISH_BUNDLES_0197_REASON };

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0197 against the real schema", { timeout: 60_000 }, () => {
  it("takes the four bundles off both rails and touches nothing else, the lookup included", async () => {
    const { db, boot, params } = await production();
    const before = await untouched(db);
    const kept = await keptColumns(db);
    const r = await boot();
    expect(r.rows_affected).toBe(4);
    const after = await state(db);
    for (const slug of PAUSED) expect(after[slug], slug).toEqual(OFF);
    expect(await untouched(db)).toEqual(before);
    expect(before.solutions).toHaveLength(4);
    expect(await keptColumns(db)).toEqual(kept);
    expect(await ledger(db)).toEqual([{ block: SWEDISH_BUNDLES_0197_LEDGER_KEY, rows_affected: 4 }]);
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(["string", "number"]).toContain(typeof p);
  });

  it("does not pause them again after a later block has put them back on sale", async () => {
    const { db, boot } = await production();
    await boot();
    // What the relisting block writes (see the handoff note).
    const back = await db.query(
      `UPDATE solutions SET is_active = true, x402_enabled = true, deactivation_reason = NULL
        WHERE deactivation_reason = $1 RETURNING slug`,
      [SWEDISH_BUNDLES_0197_REASON],
    );
    expect(back.rows).toHaveLength(4);
    const relisted = await state(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await state(db)).toEqual(relisted);
    expect(relisted["kyb-complete-se"]).toEqual({ is_active: true, x402_enabled: true, deactivation_reason: null });
  });

  it("leaves a bundle that is already off, with its own reason", async () => {
    const { db, boot } = await production({ offAlready: "kyb-complete-se" });
    expect((await boot()).rows_affected).toBe(3);
    expect((await state(db))["kyb-complete-se"]).toEqual({
      is_active: false, x402_enabled: false, deactivation_reason: OLD_REASON,
    });
  });

  it("takes a bundle off that is on one rail only", async () => {
    const { db, boot } = await production();
    await db.exec(`UPDATE solutions SET x402_enabled = false WHERE slug = 'kyc-sweden';
                   UPDATE solutions SET is_active = false WHERE slug = 'invoice-verify-se'`);
    expect((await boot()).rows_affected).toBe(4);
    const after = await state(db);
    expect(after["kyc-sweden"]).toEqual(OFF);
    expect(after["invoice-verify-se"]).toEqual(OFF);
  });

  it("also pauses a bundle that a vendor marker has suspended, which would come back by itself", async () => {
    const { db, boot } = await production();
    await db.exec(`UPDATE solutions SET is_active = false, x402_enabled = false,
                          deactivation_reason = 'vendor:serper:exhausted' WHERE slug = 'kyb-essentials-se'`);
    expect((await boot()).rows_affected).toBe(4);
    expect((await state(db))["kyb-essentials-se"]).toEqual(OFF);
  });
});

describe("block 0197: what it covers", () => {
  it("is registered to run at startup, once", () => {
    expect(BLOCKS).toContain(runMigration0197_pauseSwedishBundles);
    expect(BLOCK_RUN_POLICY.runMigration0197_pauseSwedishBundles?.policy).toBe("once");
  });

  it("names exactly the bundles that start with the lookup and have the company name from it only", () => {
    const all = [...SOLUTIONS, ...buildAllKybSolutions()];
    const dependent = all
      .filter((s) => s.steps[0]?.capabilitySlug === "swedish-company-data")
      .filter((s) => s.steps.some((st) => st.capabilitySlug === "sanctions-check" && Object.values(st.inputMap).some((v) => v.startsWith("$steps[0]"))))
      // vendor-onboard asks the buyer for the name too, and falls back on it.
      .filter((s) => !("company_name" in (s.inputSchema as { properties: object }).properties))
      .map((s) => s.slug);
    expect([...SWEDISH_BUNDLES_0197].sort()).toEqual(dependent.sort());
    expect([...SWEDISH_BUNDLES_0197]).toEqual(PAUSED);
  });

  it("writes a reason no automated sweep may undo, and leaves the lookup on sale", () => {
    expect(wasDeactivatedDeliberately(SWEDISH_BUNDLES_0197_REASON)).toBe(true);
    expect(SWEDISH_BUNDLES_0197_REASON).toContain("block 0197");
    expect(getDeactivatedCapabilities().has("swedish-company-data")).toBe(false);
  });
});
