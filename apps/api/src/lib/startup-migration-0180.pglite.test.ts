/**
 * Block 0180 against real Postgres (PGlite): inputs the old stale_date rule
 * rewrote go back to what they were, and nothing else moves.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { runMigration0180_undoStaleDateRewrites } from "../startup-migrations/blocks/0180-undo-stale-date-rewrites.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { BLOCKS } from "./startup-migrations.js";

const dialect = new PgDialect();
let pg: PGlite;
let params: unknown[];
let tx: MigrationExecutor;

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE TABLE test_suites (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), n serial, capability_slug text NOT NULL,
      input jsonb NOT NULL, auto_remediation_log jsonb,
      baseline_output jsonb, baseline_captured_at timestamptz,
      updated_at timestamptz NOT NULL DEFAULT '2026-01-01'
    );
  `);
  params = [];
  tx = {
    execute: async (q: SQL) => {
      const built = dialect.sqlToQuery(q);
      params.push(...built.params);
      const res = await pg.query(built.sql, built.params as unknown[]);
      return Object.assign(res.rows as object[], { count: res.affectedRows });
    },
  } as unknown as MigrationExecutor;
});
afterEach(async () => {
  await pg.close();
});

const BASELINE = { rates: [] };
const ORIGINAL = { from: "USD", to: "EUR", start_date: "2025-01-15", end_date: "2025-12-31" };
const FIRST = { ...ORIGINAL, start_date: "2026-08-20", end_date: "2026-12-31" };
const SECOND = { ...FIRST, start_date: "2026-08-21" };

/** The entry the old rule logged for one rewrite. */
const rewrite = (previousInput: object, newInput: object) => ({
  timestamp: "2026-08-20T00:00:00.000Z", rule: "stale_date", confidence: "high", applied: true,
  description: "Updated stale date fields", previousInput, newInput,
});
const proposal = { rule: "stale_date", confidence: "low", applied: false, description: "Past date(s)" };

async function insert(slug: string, input: object, log: unknown) {
  await pg.query(
    `INSERT INTO test_suites (capability_slug, input, auto_remediation_log, baseline_output, baseline_captured_at)
     VALUES ($1, $2::jsonb, $3::jsonb, $4::jsonb, now())`,
    [slug, JSON.stringify(input), log === null ? null : JSON.stringify(log), JSON.stringify(BASELINE)],
  );
}
const rows = async () =>
  (await pg.query<Record<string, unknown>>(
    "SELECT input, baseline_output, updated_at > '2026-01-01' AS touched FROM test_suites ORDER BY n",
  )).rows;

describe("block 0180", () => {
  it("is registered", () => {
    expect(BLOCKS).toContain(runMigration0180_undoStaleDateRewrites);
  });

  it.each([
    ["one rewrite", FIRST, [rewrite(ORIGINAL, FIRST)]],
    ["a rewrite followed by a proposal", FIRST, [rewrite(ORIGINAL, FIRST), proposal]],
    ["rewrites of rewrites", SECOND, [rewrite(ORIGINAL, FIRST), rewrite(FIRST, SECOND)]],
    ["the same rewrite logged twice in one run", FIRST, [rewrite(ORIGINAL, FIRST), rewrite(FIRST, FIRST)]],
  ])("restores the original input after %s, once", async (_name, input, log) => {
    await insert("forex-history", input, log);
    expect((await runMigration0180_undoStaleDateRewrites(tx)).rows_affected).toBe(1);
    const restored = [{ input: ORIGINAL, baseline_output: null, touched: true }];
    expect(await rows()).toEqual(restored);
    expect(params.every((p) => typeof p === "string")).toBe(true);

    expect((await runMigration0180_undoStaleDateRewrites(tx)).rows_affected).toBe(0);
    expect(await rows()).toEqual(restored);
  });

  it("restores a numeric year", async () => {
    await insert("holiday-calendar", { country_code: "SE", year: 2026 }, [
      rewrite({ country_code: "SE", year: 2025 }, { country_code: "SE", year: 2026 }),
    ]);
    await runMigration0180_undoStaleDateRewrites(tx);
    expect((await rows())[0].input).toEqual({ country_code: "SE", year: 2025 });
  });

  it("leaves every row it cannot recognise alone", async () => {
    await insert("forex-history", FIRST, null);
    await insert("forex-history", ORIGINAL, [proposal]);
    // Edited by a person after the rewrite.
    await insert("forex-history", { ...FIRST, to: "SEK" }, [rewrite(ORIGINAL, FIRST)]);
    // Another rule wrote the input last.
    await insert("forex-history", FIRST, [rewrite(ORIGINAL, FIRST), { ...rewrite(ORIGINAL, FIRST), rule: "missing_input" }]);
    // The entry changed more than dates.
    await insert("forex-history", FIRST, [rewrite({ ...ORIGINAL, to: "SEK" }, FIRST)]);
    // A capability outside the list.
    await insert("uk-gazette-notice-search", FIRST, [rewrite(ORIGINAL, FIRST)]);
    const before = await rows();
    expect((await runMigration0180_undoStaleDateRewrites(tx)).rows_affected).toBe(0);
    expect(await rows()).toEqual(before);
    expect(before.every((r) => r.touched === false)).toBe(true);
  });
});
