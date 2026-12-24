/**
 * Block 0204 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): from the values production has, with block 0169 run for real, the row
 * becomes what the manifest holds; nothing else is written, the outcome names
 * each value, and a value set back later stays.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  INPUT_SCHEMA_0204, LEDGER_KEY_0204, LIMITATION_0204, SLUG_0204, runMigration0204_noBankruptcyCheckNames,
} from "../startup-migrations/blocks/0204-no-bankruptcy-check-names.js";
import { runMigration0169_publishComplianceTexts } from "../startup-migrations/blocks/0169-publish-compliance-texts.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { BLOCKS } from "./startup-migrations.js";
import { readTextManifests, textPayload } from "./manifest-text-sync.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const OTHER = "insolvency-check";
const manifest = async () => textPayload(await (await readTextManifests()).find((m) => m.slug === SLUG_0204)!.load());

/** This tool and another one with the same input schema, and the texts published by block 0169. */
async function production() {
  const db = await realSchemaDb();
  for (const slug of [SLUG_0204, OTHER]) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'compliance', $2, '{"type":"object","properties":{}}', 5)`,
      [slug, JSON.stringify(INPUT_SCHEMA_0204.from)],
    );
  }
  const { tx, params } = recordingExecutor(db);
  await runMigration0169_publishComplianceTexts(tx);
  params.length = 0;
  return { db, params, boot: () => runMigration0204_noBankruptcyCheckNames(tx) };
}

type Row = Record<string, unknown>;
const tool = async (db: PGlite, slug: string) => (await db.query<Row>(`SELECT * FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const limitations = async (db: PGlite, slug: string) =>
  (await db.query<Row>(`SELECT title, limitation_text AS "limitationText", category, severity, workaround
                          FROM capability_limitations WHERE capability_slug = $1 AND active ORDER BY sort_order`, [slug])).rows;

const ALL = "input_schema, output fields, reliability of the output fields, limitation on names";

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0204 against the real schema", { timeout: 60_000 }, () => {
  it("turns the live values into what the manifest holds, and writes nothing else", async () => {
    const { db, boot, params } = await production();
    const [oldTool, other, otherTexts] = [await tool(db, SLUG_0204), await tool(db, OTHER), await limitations(db, OTHER)];
    expect(await boot()).toMatchObject({ rows_affected: 4, outcome: `changed: ${ALL}` });
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(["string", "number"]).toContain(typeof p);

    const { patch, limitations: texts } = await manifest();
    expect(await tool(db, SLUG_0204)).toEqual({
      ...oldTool, input_schema: patch.inputSchema, output_schema: patch.outputSchema, output_field_reliability: patch.outputFieldReliability,
    });
    expect(await limitations(db, SLUG_0204)).toEqual(texts.map(({ title, limitationText, category, severity, workaround }) => ({ title, limitationText, category, severity, workaround })));
    expect(await tool(db, OTHER)).toEqual(other);
    expect(await limitations(db, OTHER)).toEqual(otherTexts);
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows).toEqual([{ block: LEDGER_KEY_0204, rows_affected: 4 }]);
  });

  it("leaves a value that is not as expected, and names it", async () => {
    const { db, boot } = await production();
    await db.query(`UPDATE capabilities SET input_schema = '{"type":"object"}', output_schema = '{"type":"object"}' WHERE slug = $1`, [SLUG_0204]);
    await db.query(`UPDATE capability_limitations SET title = $1 WHERE capability_slug = $2 AND sort_order = 0`, [LIMITATION_0204.title, SLUG_0204]);
    expect(await boot()).toMatchObject({
      rows_affected: 1,
      outcome: "changed: reliability of the output fields; left alone (absent, or not as expected): input_schema, output fields, limitation on names",
    });
    expect(await tool(db, SLUG_0204)).toMatchObject({ input_schema: { type: "object" }, output_schema: { type: "object" } });
  });

  it("says that the values are there already after a stop before the ledger row", async () => {
    const { db, boot } = await production();
    await boot();
    await db.query(`DELETE FROM startup_migration_ledger`);
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: `changed: nothing; already so: ${ALL}` });
  });

  it("runs once: a value set back later stays", async () => {
    const { db, boot } = await production();
    await boot();
    await db.query(`UPDATE capabilities SET input_schema = $1 WHERE slug = $2`, [JSON.stringify(INPUT_SCHEMA_0204.from), SLUG_0204]);
    await db.query(`DELETE FROM capability_limitations WHERE title = $1`, [LIMITATION_0204.title]);
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect((await tool(db, SLUG_0204)).input_schema).toEqual(INPUT_SCHEMA_0204.from);
    expect((await limitations(db, SLUG_0204)).map((l) => l.title)).not.toContain(LIMITATION_0204.title);
    expect(BLOCK_RUN_POLICY.runMigration0204_noBankruptcyCheckNames.policy).toBe("once");
    expect(BLOCKS).toContain(runMigration0204_noBankruptcyCheckNames);
  });
});
