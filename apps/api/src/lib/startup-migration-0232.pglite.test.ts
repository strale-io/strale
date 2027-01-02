/**
 * Block 0232 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): brazilian-company-data is switched back on only from the exact shape
 * block 0181 left, with its shipped text, and once.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import "../capabilities/brazilian-company-data.js";
import { getDeactivatedCapabilities } from "../capabilities/auto-register.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import {
  VENDOR_TERMS_TOOLS_0181,
  runMigration0181_pauseVendorTermsTools as pause,
} from "../startup-migrations/blocks/0181-pause-vendor-terms-tools.js";
import { shippedManifest } from "../startup-migrations/blocks/0182-relist-holiday-tools.js";
import {
  RELISTED_SLUG_0232 as BRAZIL,
  RELIST_LEDGER_KEY_0232,
  runMigration0232_relistBrazilianCompanyData as relist,
} from "../startup-migrations/blocks/0232-relist-brazilian-company-data.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { BLOCKS } from "./startup-migrations.js";

const PAUSE = VENDOR_TERMS_TOOLS_0181.find((t) => t.slug === BRAZIL)!;
const LISTED = { is_active: true, visible: true, x402_enabled: true, lifecycle_state: "active", deactivation_reason: null };
const PAUSED = { is_active: false, visible: false, x402_enabled: false, lifecycle_state: "active", deactivation_reason: PAUSE.capabilityReason };

async function addCapability(db: PGlite, slug: string, r: Record<string, unknown>) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, data_source,
                               is_active, visible, x402_enabled, lifecycle_state, deactivation_reason)
     VALUES ($1, $1, 'Currently unavailable.', 'company-data', '{}', '{}', 5, 'ReceitaWS', $2, $3, $4, $5, $6)`,
    [slug, r.is_active, r.visible, r.x402_enabled, r.lifecycle_state, r.deactivation_reason],
  );
}
const capability = async (db: PGlite, slug = BRAZIL) =>
  (await db.query<Record<string, unknown>>("SELECT * FROM capabilities WHERE slug = $1", [slug])).rows[0];
const events = async (db: PGlite) =>
  (await db.query<Record<string, unknown>>("SELECT * FROM health_monitor_events")).rows;
const ledger = async (db: PGlite) =>
  (await db.query("SELECT block, rows_affected FROM startup_migration_ledger")).rows;

describe("brazilian-company-data is on sale again, reading OpenCNPJ (DEC-20270102-D)", () => {
  it("is out of DEACTIVATED, its manifest no longer calls it unavailable, and the block runs after 0181", async () => {
    expect(getDeactivatedCapabilities().has(BRAZIL)).toBe(false);
    const manifest = await shippedManifest(BRAZIL);
    expect(manifest?.description).toMatch(/^Look up a Brazilian company/);
    expect(manifest?.data_source).toContain("OpenCNPJ");
    expect(BLOCKS.indexOf(relist)).toBeGreaterThan(BLOCKS.indexOf(pause));
    expect(BLOCK_RUN_POLICY.runMigration0232_relistBrazilianCompanyData?.policy).toBe("every_boot");
  });

  it("no bundle in the catalogue has it as a step, so none changes", () => {
    const withStep = [...buildAllKybSolutions(), ...SOLUTIONS].filter((s) => s.steps.some((st) => st.capabilitySlug === BRAZIL));
    expect(withStep.map((s) => s.slug)).toEqual([]);
  });
});

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0232 against the real schema", { timeout: 60_000 }, () => {
  beforeAll(async () => {
    await realSchemaDdl();
  }, 60_000);

  it("boot order: 0181 writes the reason, 0232 relists with the shipped text and one event, the next boot changes nothing", async () => {
    const db = await realSchemaDb();
    await addCapability(db, BRAZIL, { ...PAUSED, deactivation_reason: null });
    await addCapability(db, "other-paused-tool", { ...PAUSED, deactivation_reason: "paused by someone else" });
    const other = await capability(db, "other-paused-tool");
    const { tx, params } = recordingExecutor(db);

    await pause(tx);
    expect(await capability(db)).toMatchObject(PAUSED);
    expect(await relist(tx)).toMatchObject({ rows_affected: 1, outcome: `relisted ${BRAZIL}` });
    const manifest = (await shippedManifest(BRAZIL))!;
    const after = await capability(db);
    expect(after).toMatchObject({
      ...LISTED, price_cents: 5,
      description: manifest.description, data_source: manifest.data_source, input_schema: manifest.input_schema,
    });
    expect(await events(db)).toMatchObject([
      { event_type: "capability_promotion", capability_slug: BRAZIL, action_taken: "promoted_with_x402", human_override: true },
    ]);

    await pause(tx);
    expect(await relist(tx)).toMatchObject({ rows_affected: 0, outcome: "no change (already applied once)" });
    expect(await capability(db)).toEqual(after);
    expect(await capability(db, "other-paused-tool")).toEqual(other);
    expect(await events(db)).toHaveLength(1);
    expect(await ledger(db)).toEqual([{ block: RELIST_LEDGER_KEY_0232, rows_affected: 1 }]);
    for (const p of params) expect(typeof p).toBe("string");
  });

  it("acts once: a later delisting is not undone", async () => {
    const db = await realSchemaDb();
    await addCapability(db, BRAZIL, PAUSED);
    const { tx } = recordingExecutor(db);
    await relist(tx);
    await db.query(
      "UPDATE capabilities SET is_active = false, visible = false, x402_enabled = false, deactivation_reason = $1",
      [PAUSE.capabilityReason],
    );
    expect((await relist(tx)).rows_affected).toBe(0);
    expect(await capability(db)).toMatchObject(PAUSED);
  });

  it("stays off while the manifest is unreadable or calls it unavailable, and the next boot tries again", async () => {
    const db = await realSchemaDb();
    await addCapability(db, BRAZIL, PAUSED);
    const { tx } = recordingExecutor(db);
    const manifest = (await shippedManifest(BRAZIL))!;
    for (const source of [async () => null, async () => ({ ...manifest, description: `Currently unavailable. ${manifest.description}` })]) {
      expect((await relist(tx, source)).outcome).toMatch(/^NOT relisted, its manifest/);
      expect(await capability(db)).toMatchObject(PAUSED);
      expect(await ledger(db)).toEqual([]);
    }
    expect((await relist(tx)).rows_affected).toBe(1);
    expect(await capability(db)).toMatchObject(LISTED);
  });

  it.each([
    ["already listed", LISTED],
    ["off for another reason", { ...PAUSED, deactivation_reason: "withdrawn by someone else" }],
    ["off with no reason", { ...PAUSED, deactivation_reason: null }],
    ["paused by 0181 and quarantined since", { ...PAUSED, lifecycle_state: "suspended" }],
    ["carrying 0181's reason with a flag still on", { ...PAUSED, visible: true }],
  ])("leaves a row alone that is %s, and says so", async (_name, shape) => {
    const db = await realSchemaDb();
    await addCapability(db, BRAZIL, shape);
    const before = await capability(db);
    const { tx } = recordingExecutor(db);
    const first = await relist(tx);
    expect(first.rows_affected).toBe(0);
    expect(first.outcome).toContain("check by hand");
    expect(await capability(db)).toEqual(before);
    expect(await events(db)).toEqual([]);
    expect((await relist(tx)).outcome).toBe("no change (already applied once)");
  });

  it("leaves a bundle 0181 withheld as it is, and counts it", async () => {
    const db = await realSchemaDb();
    await addCapability(db, BRAZIL, PAUSED);
    await db.query(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                              maintenance_level, geography, input_schema, is_active, x402_enabled, deactivation_reason)
       VALUES ('b', 'b', 'd', 'c', 18, 20, 'data-lookup', 'low', 'global', '{}', false, false, $1)`,
      [PAUSE.solutionReason],
    );
    const before = (await db.query("SELECT * FROM solutions")).rows;
    const { tx } = recordingExecutor(db);
    expect((await relist(tx)).outcome).toContain("1 solution(s) still withheld");
    expect((await db.query("SELECT * FROM solutions")).rows).toEqual(before);
  });
});
