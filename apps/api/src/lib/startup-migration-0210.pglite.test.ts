/**
 * Block 0210 against the real schema (PGlite): the personal-data label on four
 * tools, once, and nothing else.
 */
import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { load } from "js-yaml";
import { LEDGER_KEY_0210, PERSONAL_DATA_LABELS_0210, runMigration0210_personalDataLabels } from "../startup-migrations/blocks/0210-personal-data-labels.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { PII_CATEGORY_ENUM } from "./onboarding-gates.js";
import { BLOCKS } from "./startup-migrations.js";

beforeAll(async () => { await realSchemaDdl(); }, 60_000);

const FOUR = Object.keys(PERSONAL_DATA_LABELS_0210);

async function boot(slugs: string[]) {
  const db = await realSchemaDb();
  for (const slug of slugs) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible, x402_enabled)
       VALUES ($1, 'n', 'd', 'data-extraction', '{}', '{}', 5, true, true, true)`, [slug]);
  }
  const { tx, params } = recordingExecutor(db);
  return { db, params, run: () => runMigration0210_personalDataLabels(tx) };
}
const all = async (db: PGlite) => (await db.query<Record<string, unknown>>(`SELECT * FROM capabilities ORDER BY slug`)).rows;
const labels = async (db: PGlite) =>
  Object.fromEntries((await all(db)).map((r) => [r.slug, r.processes_personal_data ? r.personal_data_categories : false]));

describe("block 0210 against the real schema", { timeout: 60_000 }, () => {
  it("labels the four tools with their kinds of data and changes nothing else on any row", async () => {
    const { db, params, run } = await boot([...FOUR, "other-tool"]);
    const before = await all(db);
    expect(await run()).toMatchObject({ rows_affected: 4 });
    expect(await labels(db)).toEqual({ ...PERSONAL_DATA_LABELS_0210, "other-tool": false });
    const rest = (rows: Record<string, unknown>[]) =>
      rows.map(({ processes_personal_data: _p, personal_data_categories: _c, ...others }) => others);
    expect(rest(await all(db))).toEqual(rest(before));
    expect(params.every((p) => typeof p === "string" || typeof p === "number")).toBe(true);
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows).toEqual([{ block: LEDGER_KEY_0210, rows_affected: 4 }]);
  });

  it("does not put back a label that was changed later", async () => {
    const { db, run } = await boot(FOUR);
    await run();
    await db.query(`UPDATE capabilities SET processes_personal_data = false, personal_data_categories = '{}' WHERE slug = 'company-news'`);
    expect(await run()).toMatchObject({ rows_affected: 0 });
    expect((await labels(db))["company-news"]).toBe(false);
  });

  it("leaves a tool that already has a label as it is", async () => {
    const { db, run } = await boot(FOUR);
    await db.query(`UPDATE capabilities SET processes_personal_data = true, personal_data_categories = '{name,phone}' WHERE slug = 'lei-lookup'`);
    expect(await run()).toMatchObject({ rows_affected: 3 });
    expect((await labels(db))["lei-lookup"]).toEqual(["name", "phone"]);
  });
});

describe("block 0210: what it covers", () => {
  it("is registered, runs once, and writes what the manifests declare", () => {
    expect(BLOCKS).toContain(runMigration0210_personalDataLabels);
    expect(BLOCK_RUN_POLICY.runMigration0210_personalDataLabels?.policy).toBe("once");
    for (const [slug, categories] of Object.entries(PERSONAL_DATA_LABELS_0210)) {
      const manifest = load(readFileSync(new URL(`../../../../manifests/${slug}.yaml`, import.meta.url), "utf8"));
      expect(manifest, slug).toMatchObject({ processes_personal_data: true, personal_data_categories: categories });
      for (const c of categories) expect(PII_CATEGORY_ENUM, slug).toContain(c);
    }
  });
});
