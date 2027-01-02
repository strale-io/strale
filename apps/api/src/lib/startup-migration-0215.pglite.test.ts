/**
 * Block 0215 against the real schema (PGlite): the stored example on the tools
 * the boot sync does not write gives way to the invented one in the manifest.
 */
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as yaml from "js-yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { runMigration0155_publishCzVatAndDomainReputationText } from "../startup-migrations/blocks/0155-publish-cz-vat-and-domain-reputation-text.js";
import { PUBLICATIONS_0169 } from "../startup-migrations/blocks/0169-publish-compliance-texts.js";
import { runMigration0215_writtenExamples } from "../startup-migrations/blocks/0215-written-examples.js";
import { EXAMPLE_OUTPUTS_0215 } from "../startup-migrations/data/example-outputs-0215.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { isReportOnly } from "./manifest-publication-policy.js";
import { BLOCKS } from "./startup-migrations.js";

const DIR = resolve(import.meta.dirname, "../../../../manifests");
type Manifest = Record<string, unknown> & { slug: string; output_schema: Record<string, unknown> };
const manifest = (slug: string) => yaml.load(readFileSync(resolve(DIR, `${slug}.yaml`), "utf8")) as Manifest;
const SLUGS = Object.keys(EXAMPLE_OUTPUTS_0215);
const CAPTURED = { company_name: "whatever the source said" };

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

async function production(schemas: Record<string, unknown>) {
  const db = await realSchemaDb();
  for (const [slug, schema] of Object.entries(schemas)) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'compliance', '{}', $2, 5)`,
      [slug, JSON.stringify(schema)],
    );
  }
  const { tx, params } = recordingExecutor(db);
  const rows = async () => Object.fromEntries((await db.query<{ slug: string; output_schema: unknown }>(`SELECT * FROM capabilities`)).rows.map((r) => [r.slug, r]));
  return { params, rows, boot: () => runMigration0215_writtenExamples(tx), boot0155: () => runMigration0155_publishCzVatAndDomainReputationText(tx) };
}

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0215 against the real schema", { timeout: 60_000 }, () => {
  it("runs once, and writes what the manifests say for tools the boot sync only reports on", () => {
    expect(BLOCKS).toContain(runMigration0215_writtenExamples);
    expect(BLOCK_RUN_POLICY.runMigration0215_writtenExamples.policy).toBe("once");
    expect(readdirSync(DIR).length).toBeGreaterThan(300);
    for (const slug of SLUGS) {
      const m = manifest(slug);
      expect(m.output_schema.example, slug).toEqual(EXAMPLE_OUTPUTS_0215[slug]);
      expect(isReportOnly(m), slug).toBe(true);
    }
  });

  it("replaces a captured example and nothing else, once", async () => {
    const stored = { type: "object", properties: { a: { type: "string" } }, example: CAPTURED };
    const { boot, rows, params } = await production(Object.fromEntries([...SLUGS, "sanctions-check"].map((slug) => [slug, stored])));
    const before = await rows();
    expect((await boot()).rows_affected).toBe(SLUGS.length);
    const after = await rows();
    for (const slug of SLUGS) {
      expect(after[slug]).toEqual({ ...before[slug], output_schema: { ...stored, example: EXAMPLE_OUTPUTS_0215[slug] } });
    }
    expect(after["sanctions-check"]).toEqual(before["sanctions-check"]);
    for (const p of params) expect(typeof p).toBe("string");

    expect((await boot()).rows_affected).toBe(0);
    expect(await rows()).toEqual(after);
  });

  // The one of the six whose stored example was written by hand: made-up hits about a real company.
  it("replaces the example that block 0169 published for adverse-media-check", async () => {
    const slug = "adverse-media-check";
    const schema = PUBLICATIONS_0169.find((p) => p.slug === slug)!.outputSchema!;
    expect(JSON.stringify(schema.example)).toContain("Wirecard");
    const { boot, rows } = await production({ [slug]: schema });
    expect((await boot()).rows_affected).toBe(1);
    const stored = (await rows())[slug].output_schema;
    expect(stored).toEqual({ ...schema, example: EXAMPLE_OUTPUTS_0215[slug] });
    expect(JSON.stringify(stored)).not.toContain("Wirecard");
  });

  it("leaves a row without an example as it is", async () => {
    const { boot, rows } = await production({ [SLUGS[0]]: { type: "object" } });
    const before = await rows();
    expect((await boot()).outcome).toContain("no change");
    expect(await rows()).toEqual(before);
  });

  // Block 0155 writes the whole output schema of this tool from a copy that has no example.
  it("is not undone by block 0155, on a new database or in either order", async () => {
    const slug = "cz-unreliable-vat-payer";
    const { example, ...schema } = manifest(slug).output_schema;
    const example0215 = EXAMPLE_OUTPUTS_0215[slug];
    expect(example).toEqual(example0215);

    // A new database: the row comes from today's manifest.
    const fresh = await production({ [slug]: { ...schema, example } });
    await fresh.boot0155();
    await fresh.boot();
    expect((await fresh.rows())[slug].output_schema).toEqual({ ...schema, example: example0215 });

    // An older row with a captured example, and 0155 once more after 0215.
    const older = await production({ [slug]: { type: "object", example: CAPTURED } });
    await older.boot0155();
    await older.boot();
    await older.boot0155();
    expect((await older.rows())[slug].output_schema).toEqual({ ...schema, example: example0215 });
  });
});
