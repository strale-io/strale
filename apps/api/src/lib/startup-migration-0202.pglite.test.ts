/**
 * Block 0202 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): the bundles that can name a Belgian bank say, before payment, that
 * the Belgian list is free. Once, and no other bundle or column moves.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import {
  BELGIAN_LIST_NOTICE_0202 as NOTICE,
  BELGIAN_LIST_NOTICE_0202_LEDGER_KEY,
  runMigration0202_belgianListNoticeInBundles,
  withBelgianListNotice0202,
} from "../startup-migrations/blocks/0202-belgian-list-notice-in-bundles.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { CATALOGUE_COPY_0123_SOLUTIONS } from "../startup-migrations/data/catalogue-copy-0123.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

/** The invoice bundles' text as block 0123 left it in production, one of them for a bundle the code no longer builds. */
const INVOICE = Object.fromEntries(
  CATALOGUE_COPY_0123_SOLUTIONS.filter((r) => r.column === "description" && r.slug.startsWith("invoice-verify-")).map((r) => [r.slug, r.value]),
);
type Bundle = { description: string; steps: string[]; active?: boolean };
const production: Record<string, Bundle> = {
  ...Object.fromEntries(Object.entries(INVOICE).map(([slug, description]) => [slug, { description, steps: ["iban-validate", "bank-bic-lookup"], active: slug !== "invoice-verify-sg" }])),
  "one-sentence": { description: "Names the bank behind an IBAN", steps: ["iban-to-bank"] },
  "iban-only": { description: "Checks an IBAN. Names no bank.", steps: ["iban-validate"] },
};

async function setUp(bundles = production) {
  const db = await realSchemaDb();
  for (const slug of ["iban-validate", "bank-bic-lookup", "iban-to-bank"]) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'validation', '{}', '{}', 5)`,
      [slug],
    );
  }
  for (const [slug, { description, steps, active }] of Object.entries(bundles)) {
    await db.query(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                              maintenance_level, geography, input_schema, is_active)
       VALUES ($1, $1, $2, 'compliance', 250, 180, 'compliance', 'low', 'global', '{}', $3)`,
      [slug, description, active ?? true],
    );
    for (const [i, step] of steps.entries()) {
      await db.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, input_map)
         SELECT id, $2, $3, '{}' FROM solutions WHERE slug = $1`,
        [slug, step, i + 1],
      );
    }
  }
  const { tx, params } = recordingExecutor(db);
  return { db, tx, params, boot: () => runMigration0202_belgianListNoticeInBundles(tx) };
}

const solutions = async (db: PGlite) =>
  (await db.query<Record<string, unknown> & { slug: string; description: string }>(`SELECT * FROM solutions ORDER BY slug`)).rows;
const descriptions = async (db: PGlite) => Object.fromEntries((await solutions(db)).map((r) => [r.slug, r.description]));

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0202 against the real schema", { timeout: 60_000 }, () => {
  it("puts the notice in every bundle that runs a bank-name tool, off-sale ones too, and in no other", async () => {
    const { db, boot, params } = await setUp();
    const before = await solutions(db);
    const affected = Object.keys(production).filter((slug) => slug !== "iban-only");
    expect((await boot()).rows_affected).toBe(affected.length);
    const after = await descriptions(db);
    for (const slug of affected) {
      expect(after[slug].split(NOTICE), slug).toHaveLength(2);
      // The rest of the text is what it was, and the notice survives the 402 answer's cut at 256 characters.
      expect(after[slug].replace(`${NOTICE} `, "").replace(`. ${NOTICE}`, ""), slug).toBe(production[slug].description);
      expect(after[slug].slice(0, 255), slug).toContain(NOTICE);
    }
    expect(after["iban-only"]).toBe(production["iban-only"].description);
    // No other column moves, updated_at included.
    expect((await solutions(db)).map((r) => ({ ...r, description: "" }))).toEqual(before.map((r) => ({ ...r, description: "" })));
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows).toEqual([
      { block: BELGIAN_LIST_NOTICE_0202_LEDGER_KEY, rows_affected: affected.length },
    ]);
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(["string", "number"]).toContain(typeof p);
  });

  it("applies once: a second boot changes nothing, a later edit included", async () => {
    const { db, boot } = await setUp();
    await boot();
    await db.query(`UPDATE solutions SET description = 'A later text. With two sentences.' WHERE slug = 'invoice-verify-be'`);
    const before = await solutions(db);
    expect((await boot()).rows_affected).toBe(0);
    expect(await solutions(db)).toEqual(before);
  });

  it.each([
    [1, `Edited 1. ${NOTICE} Then more.`, /^1 of 1 [^;]*$/],
    [2, "Edited 2. Then more.", /^0 of 1 .*NOT written.*: edited$/],
  ])("does not overwrite a text that is changed %i time(s) while it runs", async (times, expected, outcome) => {
    const { db, tx } = await setUp({ edited: { description: "Checks an invoice. Then more.", steps: ["bank-bic-lookup"] } });
    let edits = 0;
    const dialect = new PgDialect();
    const result = await runMigration0202_belgianListNoticeInBundles({
      execute: async (q: SQL) => {
        if (dialect.sqlToQuery(q).sql.includes("UPDATE solutions") && edits < times) {
          await db.query(`UPDATE solutions SET description = $1`, [`Edited ${++edits}. Then more.`]);
        }
        return tx.execute(q);
      },
    });
    expect((await descriptions(db)).edited).toBe(expected);
    expect(result.outcome).toMatch(outcome);
  });

  it("leaves a bundle that already has the notice alone", async () => {
    const description = `Checks an invoice. ${NOTICE} Then more.`;
    const { db, boot } = await setUp({ fresh: { description, steps: ["bank-bic-lookup"] } });
    expect((await boot()).rows_affected).toBe(0);
    expect((await descriptions(db)).fresh).toBe(description);
  });

  it("ends at the text the code builds, so a new database and production agree", () => {
    const built = buildAllKybSolutions().filter((s) => s.steps.some((step) => step.capabilitySlug === "bank-bic-lookup"));
    expect(built.length).toBeGreaterThan(17);
    for (const { slug, description } of built) expect(withBelgianListNotice0202(INVOICE[slug]), slug).toBe(description);
  });
});
