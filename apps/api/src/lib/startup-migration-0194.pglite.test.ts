/**
 * Block 0194 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): officer-pep-screen goes from 25 to 60 once, the component sums of the
 * seven bundles that run it follow, no bundle price and no other tool moves, and
 * a later price change sticks.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import yaml from "js-yaml";
import type { PGlite } from "@electric-sql/pglite";
import {
  COMPONENT_SUMS_0194,
  OFFICER_PEP_PRICE_0194,
  OFFICER_PEP_PRICE_0194_LEDGER_KEY,
  runMigration0194_repriceOfficerPepScreen,
} from "../startup-migrations/blocks/0194-reprice-officer-pep-screen.js";
import { REPRICES_0216 } from "../startup-migrations/blocks/0216-reprice-nine-tools.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const WHOIS = REPRICES_0216.find((r) => r.slug === "whois-lookup")!;
const WHOIS_LOWERED_BY = WHOIS.from - WHOIS.to;

/** Tool prices and [bundle price, component sum] as production holds them before the block. */
const TOOLS: Record<string, number> = { "officer-pep-screen": 25, "pep-check": 20, "sanctions-check": 20 };
const BUNDLES: Record<string, [price: number, sum: number]> = {
  "kyb-complete-no": [250, 195],
  "kyb-complete-uk": [250, 195],
  "kyb-complete-de": [250, 195],
  "kyb-complete-fr": [250, 195],
  "kyb-complete-at": [250, 195],
  "kyb-complete-es": [250, 195],
  "kyb-complete-gr": [250, 195],
  // Without the officer step.
  "kyb-complete-se": [250, 170],
  "customer-risk-screen": [100, 60],
};
const AFTER: typeof BUNDLES = {
  ...BUNDLES,
  "kyb-complete-no": [250, 166],
  "kyb-complete-uk": [250, 163],
  "kyb-complete-de": [250, 176],
  "kyb-complete-fr": [250, 166],
  "kyb-complete-at": [250, 161],
  "kyb-complete-es": [250, 161],
  "kyb-complete-gr": [250, 161],
};

async function production(over: { price?: number; norwaySum?: number } = {}) {
  const db = await realSchemaDb();
  for (const [slug, price] of Object.entries({ ...TOOLS, "officer-pep-screen": over.price ?? 25 })) {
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
      [slug, price, slug === "kyb-complete-no" ? (over.norwaySum ?? sum) : sum],
    );
  }
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0194_repriceOfficerPepScreen(tx) };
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
describe("block 0194 against the real schema", { timeout: 60_000 }, () => {
  it("moves officer-pep-screen from 25 to 60 and the seven component sums, and nothing else", async () => {
    const { db, boot, params } = await production();
    const r = await boot();
    expect(r.rows_affected).toBe(8);
    expect(await prices(db)).toEqual({ ...TOOLS, "officer-pep-screen": 60 });
    // Bundle prices (first number) are all as they were.
    expect(await bundles(db)).toEqual(AFTER);
    expect(await ledger(db)).toEqual([{ block: OFFICER_PEP_PRICE_0194_LEDGER_KEY, rows_affected: 8 }]);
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

  it.each([75, 25])("a later price change to %i cents sticks", async (later) => {
    const { db, boot } = await production();
    await boot();
    await db.query(`UPDATE capabilities SET price_cents = $1 WHERE slug = 'officer-pep-screen'`, [later]);
    const before = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(before);
    expect((await prices(db))["officer-pep-screen"]).toBe(later);
  });

  it("leaves a price that is no longer 25 alone, sums included, and does not act later", async () => {
    const { db, boot } = await production({ price: 40 });
    const before = await snapshot(db);
    const r = await boot();
    expect(r.rows_affected).toBe(0);
    expect(r.outcome).toContain("not at 25 cents");
    expect(await snapshot(db)).toEqual(before);
    await db.exec(`UPDATE capabilities SET price_cents = 25 WHERE slug = 'officer-pep-screen'`);
    expect((await boot()).rows_affected).toBe(0);
    expect((await prices(db))["officer-pep-screen"]).toBe(25);
  });

  it("skips a component sum that has drifted from the value it expects", async () => {
    const { db, boot } = await production({ norwaySum: 197 });
    expect((await boot()).rows_affected).toBe(7);
    expect(await bundles(db)).toEqual({ ...AFTER, "kyb-complete-no": [250, 197] });
  });

  it("ends where the manifest and the bundle catalogue say, for every bundle that runs the tool", () => {
    const manifest = yaml.load(
      readFileSync(resolve(import.meta.dirname, "../../../../manifests/officer-pep-screen.yaml"), "utf8"),
    ) as { price_cents: number };
    expect(OFFICER_PEP_PRICE_0194.to).toBe(manifest.price_cents);
    const running = [...SOLUTIONS, ...buildAllKybSolutions()].filter((s) =>
      s.steps.some((st) => st.capabilitySlug === "officer-pep-screen"),
    );
    expect(Object.fromEntries(running.map((s) => [s.slug, s.componentSumCents]))).toEqual(
      // Each also runs whois-lookup, which block 0216 lowered later.
      Object.fromEntries(COMPONENT_SUMS_0194.map((b) => [b.slug, b.to - WHOIS_LOWERED_BY])),
    );
  });
});
