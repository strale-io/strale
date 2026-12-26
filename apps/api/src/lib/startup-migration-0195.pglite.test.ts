/**
 * Block 0195 against the real schema (PGlite): us-product-recall-search stops
 * calling itself real-time, and nothing else in the catalogue moves.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as yaml from "js-yaml";
import { beforeAll, describe, expect, it } from "vitest";
import {
  RECALL_SEARCH_FRESHNESS_0195,
  runMigration0195_recallSearchReadsACopy,
} from "../startup-migrations/blocks/0195-recall-search-reads-a-copy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { BLOCKS } from "./startup-migrations.js";
import { computeFreshnessGrade } from "./trust-grade.js";

const SLUG = "us-product-recall-search";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

async function production(category: string | null) {
  const db = await realSchemaDb();
  for (const [slug, value] of [[SLUG, category], ["sec-edgar-filings", "live-fetch"]]) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, freshness_category)
       VALUES ($1, $1, 'd', 'compliance', '{}', '{}', 5, $2)`,
      [slug, value],
    );
  }
  const { tx, params } = recordingExecutor(db);
  const rows = async () => (await db.query<Record<string, unknown>>(`SELECT * FROM capabilities ORDER BY slug DESC`)).rows;
  return { params, rows, boot: () => runMigration0195_recallSearchReadsACopy(tx) };
}

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0195 against the real schema", { timeout: 60_000 }, () => {
  it("is registered, and writes what the manifest says", () => {
    expect(BLOCKS).toContain(runMigration0195_recallSearchReadsACopy);
    const manifest = yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${SLUG}.yaml`), "utf8")) as { freshness_category: string };
    expect(manifest.freshness_category).toBe(RECALL_SEARCH_FRESHNESS_0195.to);
  });

  it.each(["live-fetch", null])("moves the one row from %s, and nothing else in it or beside it", async (category) => {
    const { boot, rows, params } = await production(category);
    const [tool, other] = await rows();
    const r = await boot();
    expect(r.rows_affected).toBe(1);
    const [after, otherAfter] = await rows();
    expect(after).toEqual({ ...tool, freshness_category: "reference-data", data_update_cycle_days: 1 });
    expect(otherAfter).toEqual(other);
    for (const p of params) expect(["string", "number"]).toContain(typeof p);

    // What a caller then reads, and require_fresh (which refuses grade C) still answers.
    const freshness = computeFreshnessGrade({
      freshnessCategory: after.freshness_category as string,
      dataUpdateCycleDays: after.data_update_cycle_days as number,
      datasetLastUpdated: after.dataset_last_updated as Date | null,
    });
    expect(freshness).toMatchObject({ grade: "B", label: "Reference data (last update not tracked)" });

    expect((await boot()).rows_affected).toBe(0);
    expect(await rows()).toEqual([after, otherAfter]);
  });

  it("leaves a category someone chose since", async () => {
    const { boot, rows } = await production("computed");
    const before = await rows();
    const r = await boot();
    expect(r.rows_affected).toBe(0);
    expect(r.outcome).toContain("no change");
    expect(await rows()).toEqual(before);
  });
});
