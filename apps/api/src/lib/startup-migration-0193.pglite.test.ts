/**
 * Block 0193 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): pep-check goes from 5 to 20 once, two component sums follow it, no
 * bundle price and no other tool moves, and a later price change sticks.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import yaml from "js-yaml";
import type { PGlite } from "@electric-sql/pglite";
import {
  COMPONENT_SUMS_0193,
  PEP_CHECK_PRICE_0193,
  PEP_CHECK_PRICE_0193_LEDGER_KEY,
  runMigration0193_repricePepCheck,
} from "../startup-migrations/blocks/0193-reprice-pep-check.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

/** Tool prices and [bundle price, component sum] as production holds them before the block. */
const TOOLS: Record<string, number> = { "pep-check": 5, "sanctions-check": 20, "swedish-company-data": 5 };
const BUNDLES: Record<string, [price: number, sum: number]> = {
  "customer-risk-screen": [100, 45],
  "web3-counterparty-dd": [86, 49],
  "web3-counterparty-kyb": [70, 49],
  "hr-candidate-screen": [80, 30],
  "kyb-complete-de": [250, 195],
};

async function production(over: { pepPrice?: number; customerSum?: number } = {}) {
  const db = await realSchemaDb();
  for (const [slug, price] of Object.entries({ ...TOOLS, "pep-check": over.pepPrice ?? 5 })) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'compliance', '{}', '{}', $2)`,
      [slug, price],
    );
  }
  for (const [slug, [price, sum]] of Object.entries(BUNDLES)) {
    await db.query(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                              maintenance_level, geography, input_schema)
       VALUES ($1, $1, 'd', 'compliance', $2, $3, 'compliance', 'near-zero', 'global', '{}')`,
      [slug, price, slug === "customer-risk-screen" ? (over.customerSum ?? sum) : sum],
    );
  }
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0193_repricePepCheck(tx) };
}

const prices = async (db: PGlite) =>
  Object.fromEntries(
    (await db.query<{ slug: string; price_cents: number }>(`SELECT slug, price_cents FROM capabilities`)).rows.map(
      (r) => [r.slug, r.price_cents],
    ),
  );
const bundles = async (db: PGlite) =>
  Object.fromEntries(
    (
      await db.query<{ slug: string; price_cents: number; component_sum_cents: number }>(
        `SELECT slug, price_cents, component_sum_cents FROM solutions`,
      )
    ).rows.map((r) => [r.slug, [r.price_cents, r.component_sum_cents]]),
  );
const ledger = async (db: PGlite) =>
  (await db.query<{ block: string; rows_affected: number }>(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows;
/** Every column of both tables, so an untouched row compares equal, updated_at included. */
const snapshot = async (db: PGlite) => ({
  capabilities: (await db.query(`SELECT * FROM capabilities ORDER BY slug`)).rows,
  solutions: (await db.query(`SELECT * FROM solutions ORDER BY slug`)).rows,
});

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0193 against the real schema", { timeout: 60_000 }, () => {
  it("moves pep-check from 5 to 20 and the two component sums, and nothing else", async () => {
    const { db, boot, params } = await production();
    const r = await boot();
    expect(r.rows_affected).toBe(3);
    expect(await prices(db)).toEqual({ ...TOOLS, "pep-check": 20 });
    // Bundle prices (first number) are all as they were.
    expect(await bundles(db)).toEqual({
      ...BUNDLES,
      "customer-risk-screen": [100, 60],
      "web3-counterparty-dd": [86, 64],
    });
    expect(await ledger(db)).toEqual([{ block: PEP_CHECK_PRICE_0193_LEDGER_KEY, rows_affected: 3 }]);
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(["string", "number"]).toContain(typeof p);
  });

  it("applies once: a second boot changes nothing", async () => {
    const { db, boot } = await production();
    await boot();
    const before = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(before);
  });

  it.each([25, 5])("a later price change to %i cents sticks", async (later) => {
    const { db, boot } = await production();
    await boot();
    await db.query(`UPDATE capabilities SET price_cents = $1 WHERE slug = 'pep-check'`, [later]);
    const before = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(before);
    expect((await prices(db))["pep-check"]).toBe(later);
  });

  it("leaves a price that is no longer 5 alone, sums included, and does not act later", async () => {
    const { db, boot } = await production({ pepPrice: 12 });
    const before = await snapshot(db);
    const r = await boot();
    expect(r.rows_affected).toBe(0);
    expect(r.outcome).toContain("not at 5 cents");
    expect(await snapshot(db)).toEqual(before);
    await db.exec(`UPDATE capabilities SET price_cents = 5 WHERE slug = 'pep-check'`);
    expect((await boot()).rows_affected).toBe(0);
    expect((await prices(db))["pep-check"]).toBe(5);
  });

  it("skips a component sum that has drifted from the value it expects", async () => {
    const { db, boot } = await production({ customerSum: 47 });
    expect((await boot()).rows_affected).toBe(2);
    expect((await bundles(db))["customer-risk-screen"]).toEqual([100, 47]);
    expect((await bundles(db))["web3-counterparty-dd"]).toEqual([86, 64]);
  });

  it("ends where the manifest and the bundle catalogue say", () => {
    const manifest = yaml.load(
      readFileSync(resolve(import.meta.dirname, "../../../../manifests/pep-check.yaml"), "utf8"),
    ) as { price_cents: number };
    expect(PEP_CHECK_PRICE_0193.to).toBe(manifest.price_cents);
    for (const b of COMPONENT_SUMS_0193) {
      expect(SOLUTIONS.find((s) => s.slug === b.slug)?.componentSumCents, b.slug).toBe(b.to);
    }
  });
});
