/**
 * Block 0217 against the real schema (PGlite): the input limit of
 * risk-narrative-generate reaches the stored schema once, in the manifest's
 * words, and nothing else in the row changes.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import yaml from "js-yaml";
import { CHECK_RESULTS_DESCRIPTION_0217, runMigration0217_riskNarrativeInputLimit as run } from "../startup-migrations/blocks/0217-risk-narrative-input-limit.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

const manifest = yaml.load(readFileSync(resolve(import.meta.dirname, "../../../../manifests/risk-narrative-generate.yaml"), "utf8")) as {
  input_schema: { properties: Record<string, { description: string }> };
};
/** The stored schema before the block: the manifest's, with the old description. */
const before = structuredClone(manifest.input_schema);
before.properties.check_results.description = "Structured check results from upstream capabilities";

// The first database of the process is the slow one: it is built statement by statement,
// the others are copies. Built here, its time does not count against the first test.
beforeAll(async () => { await (await realSchemaDb()).close(); }, 60_000);

async function database() {
  const db = await realSchemaDb();
  for (const slug of ["risk-narrative-generate", "another-tool"]) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'compliance', $2, '{}', 5)`,
      [slug, JSON.stringify(before)],
    );
  }
  const rows = async () => (await db.query(`SELECT * FROM capabilities ORDER BY slug`)).rows as Array<Record<string, unknown>>;
  return { db, rows };
}

describe("block 0217", () => {
  it("publishes the manifest's schema on that one row and touches nothing else", async () => {
    const { db, rows } = await database();
    const old = await rows();
    const { tx } = recordingExecutor(db);
    expect((await run(tx)).rows_affected).toBe(1);
    const now = await rows();
    expect(now[0]).toEqual(old[0]);
    expect(now[1]).toEqual({ ...old[1], input_schema: manifest.input_schema });
    expect(manifest.input_schema.properties.check_results.description).toBe(CHECK_RESULTS_DESCRIPTION_0217);
  });

  it("does not undo a later edit", async () => {
    const { db, rows } = await database();
    const { tx } = recordingExecutor(db);
    await run(tx);
    await db.query(`UPDATE capabilities SET input_schema = jsonb_set(input_schema, '{properties,check_results,description}', '"Edited"') WHERE slug = 'risk-narrative-generate'`);
    expect((await run(tx)).rows_affected).toBe(0);
    expect((await rows())[1].input_schema).toMatchObject({ properties: { check_results: { description: "Edited" } } });
  });

  it("does nothing where the tool does not exist", async () => {
    const { tx } = recordingExecutor(await realSchemaDb());
    expect((await run(tx)).rows_affected).toBe(0);
  });
});
