/**
 * Block 0179 against real Postgres (PGlite): the rewritten
 * uk-gazette-notice-search window goes back to 2018, nothing else moves.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { runMigration0179_gazetteKnownAnswerWindow } from "../startup-migrations/blocks/0179-gazette-known-answer-window.js";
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
      id serial PRIMARY KEY, capability_slug text NOT NULL, input jsonb NOT NULL,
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

const SLUG = "uk-gazette-notice-search";
const GOOD = { query: "Carillion", date_from: "2018-01-01", date_to: "2018-12-31" };
const REWRITTEN = { query: "Carillion", date_from: "2026-08-20", date_to: "2026-12-31" };

async function insert(slug: string, input: object) {
  await pg.query(
    `INSERT INTO test_suites (capability_slug, input, baseline_output, baseline_captured_at)
     VALUES ($1, $2::jsonb, '{"returned_count":0}', now())`,
    [slug, JSON.stringify(input)],
  );
}
const rows = async () =>
  (await pg.query<{ input: unknown; baseline_output: unknown }>(
    "SELECT input, baseline_output FROM test_suites ORDER BY id",
  )).rows;

describe("block 0179", () => {
  it("is registered", () => {
    expect(BLOCKS).toContain(runMigration0179_gazetteKnownAnswerWindow);
  });

  it("restores the window, keeps other keys and clears the empty baseline", async () => {
    await insert(SLUG, { ...REWRITTEN, limit: 5 });
    const result = await runMigration0179_gazetteKnownAnswerWindow(tx);
    expect(result.rows_affected).toBe(1);
    expect(await rows()).toEqual([{ input: { ...GOOD, limit: 5 }, baseline_output: null }]);
    expect(params.every((p) => typeof p === "string")).toBe(true);
    expect((await runMigration0179_gazetteKnownAnswerWindow(tx)).rows_affected).toBe(0);
  });

  it("leaves a correct row, the health input and other capabilities alone", async () => {
    await insert(SLUG, GOOD);
    await insert(SLUG, { query: "test", limit: 1 });
    await insert("forex-history", REWRITTEN);
    const before = await rows();
    expect((await runMigration0179_gazetteKnownAnswerWindow(tx)).rows_affected).toBe(0);
    expect(await rows()).toEqual(before);
  });
});
