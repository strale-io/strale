import { describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  runMigration0177_x402WebsiteLaunchCheck,
  WEBSITE_LAUNCH_CHECK_SIBLINGS,
  X402_WEBSITE_LAUNCH_CHECK_LEDGER_KEY,
} from "../startup-migrations/blocks/0177-x402-website-launch-check.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { X402_GROWTH_BUNDLE_SLUGS } from "../startup-migrations/blocks/0092-x402-growth-bundles.js";

/**
 * Block 0177 against real Postgres (PGlite): website-launch-check goes on
 * x402 once its seeded row is active and both sibling web bundles are on
 * x402, exactly once, and a later delisting is never undone.
 */
const dialect = new PgDialect();

const SCHEMA = `
  CREATE TABLE solutions (
    id serial PRIMARY KEY, slug text UNIQUE NOT NULL,
    is_active boolean NOT NULL DEFAULT true, x402_enabled boolean NOT NULL DEFAULT false,
    deactivation_reason text, updated_at timestamptz NOT NULL DEFAULT now()
  );
`;

function executorFor(db: PGlite) {
  const bound: unknown[] = [];
  return {
    bound,
    execute: async (q: SQL) => {
      const { sql, params } = dialect.sqlToQuery(q);
      bound.push(...(params as unknown[]));
      const res = await db.query(sql, params as unknown[]);
      return Object.assign([...res.rows], { count: res.affectedRows ?? 0 });
    },
  };
}

async function setup(rows: string) {
  const db = new PGlite();
  await db.exec(SCHEMA);
  if (rows) await db.exec(`INSERT INTO solutions(slug, is_active, x402_enabled, deactivation_reason) VALUES ${rows};`);
  return db;
}
const SIBLINGS_ON = `('page-seo-check', true, true, NULL), ('competitor-read', true, true, NULL)`;

async function state(db: PGlite) {
  const sol = await db.query<{ x402_enabled: boolean }>(
    `SELECT x402_enabled FROM solutions WHERE slug = 'website-launch-check'`,
  );
  const ledger = await db.query(`SELECT block FROM startup_migration_ledger WHERE block = $1`, [
    X402_WEBSITE_LAUNCH_CHECK_LEDGER_KEY,
  ]);
  return { x402: sol.rows[0]?.x402_enabled ?? null, ledgered: ledger.rows.length > 0 };
}

describe("block 0177", () => {
  it("targets a solution that exists in the catalogue, with siblings that 0092 put on x402", () => {
    expect(SOLUTIONS.some((s) => s.slug === "website-launch-check")).toBe(true);
    for (const sib of WEBSITE_LAUNCH_CHECK_SIBLINGS) {
      expect(X402_GROWTH_BUNDLE_SLUGS as readonly string[]).toContain(sib);
      expect(SOLUTIONS.some((s) => s.slug === sib)).toBe(true);
    }
  });

  it("puts the seeded, active bundle on x402 when both siblings are on x402, and ledgers it", async () => {
    const db = await setup(`${SIBLINGS_ON}, ('website-launch-check', true, false, NULL)`);
    const ex = executorFor(db);
    const res = await runMigration0177_x402WebsiteLaunchCheck(ex as never);
    expect(res.rows_affected).toBe(1);
    expect(await state(db)).toEqual({ x402: true, ledgered: true });
    // DEC-20260504-A: only strings reach the bind list.
    for (const p of ex.bound) {
      expect(p instanceof Date || Buffer.isBuffer(p)).toBe(false);
    }
  });

  it("waits, writing nothing, before the seed run", async () => {
    const db = await setup(SIBLINGS_ON);
    const res = await runMigration0177_x402WebsiteLaunchCheck(executorFor(db) as never);
    expect(res.rows_affected).toBe(0);
    expect(await state(db)).toEqual({ x402: null, ledgered: false });
  });

  it.each([
    ["a sibling is off x402", `('page-seo-check', true, false, NULL), ('competitor-read', true, true, NULL), ('website-launch-check', true, false, NULL)`],
    ["a sibling is inactive", `('page-seo-check', true, true, NULL), ('competitor-read', false, true, NULL), ('website-launch-check', true, false, NULL)`],
    ["a sibling is missing", `('page-seo-check', true, true, NULL), ('website-launch-check', true, false, NULL)`],
    ["the bundle is inactive", `${SIBLINGS_ON}, ('website-launch-check', false, false, NULL)`],
    ["the bundle was deactivated on purpose", `${SIBLINGS_ON}, ('website-launch-check', true, false, 'operator: hold')`],
  ])("leaves it off x402 and unledgered when %s", async (_label, rows) => {
    const db = await setup(rows);
    const res = await runMigration0177_x402WebsiteLaunchCheck(executorFor(db) as never);
    expect(res.rows_affected).toBe(0);
    expect(await state(db)).toEqual({ x402: false, ledgered: false });
  });

  it("acts on a later boot once the condition holds, then never again", async () => {
    const db = await setup(`('page-seo-check', true, false, NULL), ('competitor-read', true, true, NULL), ('website-launch-check', true, false, NULL)`);
    await runMigration0177_x402WebsiteLaunchCheck(executorFor(db) as never);
    expect(await state(db)).toEqual({ x402: false, ledgered: false });

    await db.exec(`UPDATE solutions SET x402_enabled = true WHERE slug = 'page-seo-check'`);
    await runMigration0177_x402WebsiteLaunchCheck(executorFor(db) as never);
    expect(await state(db)).toEqual({ x402: true, ledgered: true });

    // An operator delists it; the next boot must not put it back.
    await db.exec(`UPDATE solutions SET x402_enabled = false WHERE slug = 'website-launch-check'`);
    const res = await runMigration0177_x402WebsiteLaunchCheck(executorFor(db) as never);
    expect(res.rows_affected).toBe(0);
    expect(await state(db)).toEqual({ x402: false, ledgered: true });
  });

  it("records an operator's own x402 switch-on, so a later delisting is not undone", async () => {
    const db = await setup(`('page-seo-check', true, false, NULL), ('competitor-read', true, false, NULL), ('website-launch-check', true, true, NULL)`);
    const res = await runMigration0177_x402WebsiteLaunchCheck(executorFor(db) as never);
    expect(res.rows_affected).toBe(0);
    expect(await state(db)).toEqual({ x402: true, ledgered: true });
  });
});
