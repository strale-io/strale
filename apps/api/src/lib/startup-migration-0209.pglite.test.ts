/**
 * Block 0209 against the real schema (PGlite): the hidden fda-safety-search row
 * gets the personal-data label its manifest has, and nothing else moves.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as yaml from "js-yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { PERSONAL_DATA_0209, runMigration0209_fdaSafetySearchPersonalData } from "../startup-migrations/blocks/0209-fda-safety-search-personal-data.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { decideFieldAuthority } from "./capability-field-authority.js";
import { BLOCKS } from "./startup-migrations.js";

const { slug: SLUG } = PERSONAL_DATA_0209;
const manifest = yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${SLUG}.yaml`), "utf8")) as {
  processes_personal_data: boolean;
  personal_data_categories: string[];
};

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

async function production(labelled = false, categories: string[] = []) {
  const db = await realSchemaDb();
  for (const slug of [SLUG, "clinical-trials-search"]) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, processes_personal_data, personal_data_categories)
       VALUES ($1, $1, 'd', 'data-extraction', '{}', '{}', 5, $2, $3)`,
      [slug, labelled, categories],
    );
  }
  const { tx, params } = recordingExecutor(db);
  const rows = async () => (await db.query<Record<string, unknown>>(`SELECT * FROM capabilities ORDER BY slug DESC`)).rows;
  return { params, rows, boot: () => runMigration0209_fdaSafetySearchPersonalData(tx) };
}

/** What a backfill run decides for the two fields, given the stored row. */
const backfill = (row: Record<string, unknown>) =>
  (["processes_personal_data", "personal_data_categories"] as const).map((field) =>
    decideFieldAuthority(field, manifest[field], { processesPersonalData: row.processes_personal_data, personalDataCategories: row.personal_data_categories }, { bypassAuthority: false }).action,
  );

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0209 against the real schema", { timeout: 60_000 }, () => {
  it("is registered, and writes what the manifest says", () => {
    expect(BLOCKS).toContain(runMigration0209_fdaSafetySearchPersonalData);
    expect(manifest.processes_personal_data).toBe(true);
    expect(manifest.personal_data_categories).toEqual([...PERSONAL_DATA_0209.categories]);
  });

  it("labels the one row, once, after which a backfill run is no longer refused", async () => {
    const { boot, rows, params } = await production();
    const [other, tool] = (await rows()).reverse();
    expect(backfill(tool)).toEqual(["violation-manifest", "violation-manifest"]);

    expect((await boot()).rows_affected).toBe(1);
    const [otherAfter, after] = (await rows()).reverse();
    expect(after).toEqual({ ...tool, processes_personal_data: true, personal_data_categories: ["name", "address"] });
    expect(otherAfter).toEqual(other);
    expect(backfill(after)).toEqual(["keep", "keep"]);
    for (const p of params) expect(typeof p).toBe("string");

    expect((await boot()).rows_affected).toBe(0);
    expect((await rows()).reverse()).toEqual([other, after]);
  });

  it("leaves categories someone chose since", async () => {
    const { boot, rows } = await production(true, ["name"]);
    const before = await rows();
    expect((await boot()).outcome).toContain("no change");
    expect(await rows()).toEqual(before);
  });
});
