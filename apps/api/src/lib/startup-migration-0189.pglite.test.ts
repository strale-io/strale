/**
 * Block 0189 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): from the state the DEACTIVATED boot sync leaves, the first boot
 * writes three reasons and withholds one bundle, the second writes nothing,
 * deliberate reasons and unrelated bundles are left alone, and a relisting is
 * not undone.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  CRYPTO_DATA_TOOLS_0189,
  runMigration0189_pauseCryptoDataTools,
} from "../startup-migrations/blocks/0189-pause-crypto-data-tools.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const [TVL, FEES, FLOW] = CRYPTO_DATA_TOOLS_0189;
const REASON_0171 = "withheld 2026-12-21 (block 0171): a step's source was refused";

async function addCapability(db: PGlite, slug: string, on: boolean, reason: string | null = null) {
  await db.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents,
                               is_active, visible, x402_enabled, deactivation_reason)
     VALUES ($1, $1, 'd', 'web3', '{}', '{}', 2, $2, $2, $2, $3)`,
    [slug, on, reason],
  );
}

async function addSolution(db: PGlite, slug: string, steps: string[], on: boolean, reason: string | null = null) {
  await db.query(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                            maintenance_level, geography, input_schema, is_active, x402_enabled, deactivation_reason)
     VALUES ($1, $1, 'd', 'web3', 18, 20, 'data-lookup', 'near-zero', 'global', '{}', $2, $2, $3)`,
    [slug, on, reason],
  );
  for (const [i, step] of steps.entries()) {
    await db.query(
      `INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map)
       SELECT id, $2, $3, '{}' FROM solutions WHERE slug = $1`,
      [slug, step, i + 1],
    );
  }
}

/** Production on the shipping boot: the sync has cleared the three tools' flags and written no reason. */
async function shippingBoot(opts: { toolsOn?: boolean; tvlReason?: string } = {}) {
  const db = await realSchemaDb();
  for (const t of CRYPTO_DATA_TOOLS_0189) {
    await addCapability(db, t.slug, opts.toolsOn ?? false, t === TVL ? (opts.tvlReason ?? null) : null);
  }
  for (const slug of ["domain-reputation", "ssl-check", "gas-price-check"]) await addCapability(db, slug, true);
  await addSolution(db, "web3-protocol-health", [TVL.slug, FEES.slug, FLOW.slug, "domain-reputation", "ssl-check"], true);
  await addSolution(db, "web3-pre-trade", [TVL.slug, "gas-price-check"], false, REASON_0171);
  await addSolution(db, "unrelated-bundle", ["domain-reputation", "ssl-check"], true);
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0189_pauseCryptoDataTools(tx) };
}

type CapRow = { is_active: boolean; visible: boolean; x402_enabled: boolean; deactivation_reason: string | null };
const cap = async (db: PGlite, slug: string) =>
  (await db.query<CapRow>(
    `SELECT is_active, visible, x402_enabled, deactivation_reason FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const sol = async (db: PGlite, slug: string) =>
  (await db.query<Omit<CapRow, "visible">>(
    `SELECT is_active, x402_enabled, deactivation_reason FROM solutions WHERE slug = $1`, [slug])).rows[0];
/** Every row of both tables, updated_at included: an untouched table compares equal. */
const snapshot = async (db: PGlite) => ({
  capabilities: (await db.query(`SELECT * FROM capabilities ORDER BY slug`)).rows,
  solutions: (await db.query(`SELECT * FROM solutions ORDER BY slug`)).rows,
});

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0189 against the real schema", { timeout: 60_000 }, () => {
  it("first boot changes four rows: three reasons and web3-protocol-health off both rails", async () => {
    const { db, boot, params } = await shippingBoot();
    const r = await boot();
    expect(r.rows_affected).toBe(4);
    expect(r.outcome).toContain("3 capability row(s), 1 solution(s) withheld");
    for (const t of CRYPTO_DATA_TOOLS_0189) {
      expect(await cap(db, t.slug)).toEqual({
        is_active: false, visible: false, x402_enabled: false, deactivation_reason: t.capabilityReason,
      });
    }
    expect(await sol(db, "web3-protocol-health")).toEqual({
      is_active: false, x402_enabled: false, deactivation_reason: TVL.solutionReason,
    });
    for (const p of params) expect(typeof p).toBe("string");
  });

  it("second boot changes nothing", async () => {
    const { db, boot } = await shippingBoot();
    await boot();
    const before = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(before);
  });

  it("leaves unrelated rows and a bundle withheld earlier for its own reason untouched", async () => {
    const { db, boot } = await shippingBoot();
    const rest = async () => {
      const s = await snapshot(db);
      const slugOf = (row: unknown) => (row as { slug: string }).slug;
      return {
        capabilities: s.capabilities.filter((c) => !CRYPTO_DATA_TOOLS_0189.some((t) => t.slug === slugOf(c))),
        solutions: s.solutions.filter((x) => slugOf(x) !== "web3-protocol-health"),
      };
    };
    const before = await rest();
    expect(before.solutions).toHaveLength(2);
    expect(before.capabilities).toHaveLength(3);
    await boot();
    expect(await rest()).toEqual(before);
    expect((await sol(db, "web3-pre-trade")).deactivation_reason).toBe(REASON_0171);
  });

  it("keeps a deliberate reason already on a tool, and replaces only a vendor: marker", async () => {
    const kept = await shippingBoot({ tvlReason: "retired by hand" });
    expect((await kept.boot()).rows_affected).toBe(3);
    expect((await cap(kept.db, TVL.slug)).deactivation_reason).toBe("retired by hand");

    const marked = await shippingBoot({ tvlReason: "vendor:defillama" });
    expect((await marked.boot()).rows_affected).toBe(4);
    expect((await cap(marked.db, TVL.slug)).deactivation_reason).toBe(TVL.capabilityReason);
  });

  it("changes nothing while the tools are still on, then acts once the sync has cleared them", async () => {
    const { db, boot } = await shippingBoot({ toolsOn: true });
    const before = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(before);

    await db.exec(`UPDATE capabilities SET is_active = false, visible = false, x402_enabled = false
                    WHERE slug IN ('${CRYPTO_DATA_TOOLS_0189.map((t) => t.slug).join("','")}')`);
    expect((await boot()).rows_affected).toBe(4);
  });

  it("does not fight a relisting of the tools and the bundle", async () => {
    const { db, boot } = await shippingBoot();
    await boot();
    // What a relisting block writes (0178 is the pattern), tools first.
    await db.exec(`UPDATE capabilities SET is_active = true, visible = true, x402_enabled = true, deactivation_reason = NULL
                    WHERE deactivation_reason LIKE '%block 0189%'`);
    await db.exec(`UPDATE solutions SET is_active = true, x402_enabled = true, deactivation_reason = NULL
                    WHERE deactivation_reason LIKE '%block 0189%'`);
    const relisted = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(relisted);
    expect(await cap(db, FEES.slug)).toMatchObject({ is_active: true, visible: true, x402_enabled: true });
    expect(await sol(db, "web3-protocol-health")).toMatchObject({ is_active: true, x402_enabled: true });
  });
});
