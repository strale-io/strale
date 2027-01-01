/**
 * Block 0216 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite), holding every live bundle with its steps: nine tools get their new
 * price once, every bundle that runs one states the true sum of its steps, no
 * bundle price and no other tool moves, and a later price change sticks.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import yaml from "js-yaml";
import type { PGlite } from "@electric-sql/pglite";
import {
  REPRICES_0216,
  REPRICE_0216_LEDGER_KEY,
  runMigration0216_repriceNineTools,
} from "../startup-migrations/blocks/0216-reprice-nine-tools.js";
import { DELISTED_SOLUTIONS, SOLUTIONS } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const MANIFESTS = resolve(import.meta.dirname, "../../../../manifests");
const manifestPrice = new Map<string, number>();
for (const f of readdirSync(MANIFESTS)) {
  if (!f.endsWith(".yaml")) continue;
  const m = yaml.load(readFileSync(resolve(MANIFESTS, f), "utf8")) as { slug: string; price_cents: number };
  manifestPrice.set(m.slug, m.price_cents);
}
const MOVED = new Map<string, { from: number; to: number }>(REPRICES_0216.map((r) => [r.slug, r]));
const BUNDLES = [...SOLUTIONS, ...buildAllKybSolutions()].filter((s) => !(s.slug in DELISTED_SOLUTIONS));
const runsMoved = (s: (typeof BUNDLES)[number]) => s.steps.some((st) => MOVED.has(st.capabilitySlug));
const AFFECTED = BUNDLES.filter(runsMoved).map((s) => s.slug);
/** What a bundle states before the block: a round figure from long ago, never the sum. */
const SEEDED_SUM = 1_234;

async function production(over: Record<string, number> = {}) {
  const db = await realSchemaDb();
  const slugs = new Set([...MOVED.keys(), "iban-validate", ...BUNDLES.flatMap((s) => s.steps.map((st) => st.capabilitySlug))]);
  const q = (v: string) => `'${v.replace(/'/g, "''")}'`;
  await db.exec(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents) VALUES ${[...slugs]
      .map((s) => `(${q(s)}, ${q(s)}, 'd', 'compliance', '{}', '{}', ${over[s] ?? MOVED.get(s)?.from ?? manifestPrice.get(s)})`)
      .join(",")}`,
  );
  await db.exec(
    `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                            maintenance_level, geography, input_schema) VALUES ${BUNDLES.map(
      (s) => `(${q(s.slug)}, ${q(s.slug)}, 'd', 'compliance', ${s.priceCents}, ${SEEDED_SUM}, 'compliance', 'near-zero', 'global', '{}')`,
    ).join(",")}`,
  );
  await db.exec(
    `INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map)
     SELECT s.id, v.cap, v.ord, '{}'::jsonb FROM (VALUES ${BUNDLES.flatMap((s) =>
       s.steps.map((st, i) => `(${q(s.slug)}, ${q(st.capabilitySlug)}, ${i + 1})`),
     ).join(",")}) AS v(slug, cap, ord) JOIN solutions s ON s.slug = v.slug`,
  );
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0216_repriceNineTools(tx) };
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
/** Every column of both tables, so an untouched row compares equal, updated_at included. */
const snapshot = async (db: PGlite) => ({
  capabilities: (await db.query(`SELECT * FROM capabilities ORDER BY slug`)).rows,
  solutions: (await db.query(`SELECT * FROM solutions ORDER BY slug`)).rows,
});

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0216 against the real schema", { timeout: 60_000 }, () => {
  it("moves the nine prices and the step sums of the bundles that run them, and nothing else", async () => {
    expect(AFFECTED.length).toBeGreaterThan(40);
    const { db, boot, params } = await production();
    const before = await prices(db);
    const r = await boot();
    expect(r.rows_affected).toBe(REPRICES_0216.length + AFFECTED.length);
    expect(await prices(db)).toEqual({ ...before, ...Object.fromEntries(REPRICES_0216.map((p) => [p.slug, p.to])) });
    // Bundle prices (first number) are all as they were. A stated sum is the one
    // the bundle catalogue declares; a bundle without these tools keeps its own.
    expect(await bundles(db)).toEqual(
      Object.fromEntries(BUNDLES.map((s) => [s.slug, [s.priceCents, runsMoved(s) ? s.componentSumCents : SEEDED_SUM]])),
    );
    const ledger = await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`);
    expect(ledger.rows).toEqual([{ block: REPRICE_0216_LEDGER_KEY, rows_affected: r.rows_affected }]);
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

  it("a later price change sticks, back to an old price included", async () => {
    const { db, boot } = await production();
    await boot();
    await db.exec(`UPDATE capabilities SET price_cents = 80 WHERE slug = 'canadian-company-data'`);
    const before = await snapshot(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await snapshot(db)).toEqual(before);
  });

  it("leaves a price somebody already changed, and the bundles that run only that tool", async () => {
    const { db, boot } = await production({ "whois-lookup": 7 });
    const r = await boot();
    expect(r.outcome).toContain("left alone: whois-lookup");
    expect((await prices(db))["whois-lookup"]).toBe(7);
    const after = await bundles(db);
    expect(after["domain-trust"][1]).toBe(SEEDED_SUM);
    expect(after["kyb-essentials-ca"][1]).toBe(35);
    // Still the sum of the prices next to it: whois at 7, not 2.
    const complete = BUNDLES.find((s) => s.slug === "kyb-complete-ca")!;
    expect(after["kyb-complete-ca"][1]).toBe(complete.componentSumCents + 5);
  });

  it("ends at the manifest prices, all inside the band of EUR 0.02-1.00 and all lower than before", () => {
    for (const { slug, from, to } of REPRICES_0216) {
      expect(to, slug).toBe(manifestPrice.get(slug));
      expect(to, slug).toBeGreaterThanOrEqual(2);
      expect(to, slug).toBeLessThan(from);
    }
  });
});
