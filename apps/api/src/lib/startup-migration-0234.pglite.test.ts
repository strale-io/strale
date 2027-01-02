/**
 * invoice-extract is tested on an invoice: the sample the website serves holds
 * what the manifest's example and test expect, and block 0234 (against the real
 * schema, PGlite) points the stored suites at it and moves nothing else.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { beforeAll, describe, expect, it } from "vitest";
import { readPdfText } from "../capabilities/lib/pdf-text.js";
import { TEST_INVOICE_0234 as CHANGE, runMigration0234_invoiceExtractTestInvoice as run } from "../startup-migrations/blocks/0234-invoice-extract-test-invoice.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { BLOCKS } from "./startup-migrations.js";

const ROOT = resolve(import.meta.dirname, "../../../..");
const manifest = yaml.load(readFileSync(resolve(ROOT, "manifests/invoice-extract.yaml"), "utf8")) as {
  output_schema: { example: Record<string, unknown> };
  test_fixtures: { known_answer: { input: unknown; expected_fields: Array<{ field: string; operator: string; value: unknown }> }; health_check_input: unknown };
};

beforeAll(async () => { await realSchemaDdl(); }, 60_000);

describe("the sample invoice", () => {
  it("is what the manifest's tests read, and holds every value of the example", async () => {
    const { known_answer, health_check_input } = manifest.test_fixtures;
    expect([known_answer.input, health_check_input]).toEqual([{ url: CHANGE.to }, { url: CHANGE.to }]);

    const file = readFileSync(resolve(ROOT, "apps/web/public", new URL(CHANGE.to).pathname.slice(1)));
    const text = JSON.stringify(await readPdfText(file));
    const { confidence: _confidence, line_items, iban, ...fields } = manifest.output_schema.example;
    expect(iban).toBeNull();
    for (const value of [fields, ...(line_items as object[])].flatMap((part) => Object.values(part))) expect(text).toContain(String(value));
    for (const { field, operator, value } of known_answer.expected_fields) {
      if (operator === "equals") expect(fields[field]).toBe(value);
    }
  });
});

describe("block 0234", { timeout: 60_000 }, () => {
  it("points the tool's suites that hold the photo at the invoice, once, and leaves the rest", async () => {
    const db = await realSchemaDb();
    for (const slug of ["invoice-extract", "another-tool"]) {
      await db.query(
        `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents) VALUES ($1, $1, 'd', 'c', '{}', '{}', 50)`,
        [slug],
      );
    }
    for (const [slug, name, type, input] of [
      ["invoice-extract", "1-known", "known_answer", { url: CHANGE.from, task: "kept" }],
      ["invoice-extract", "2-health", "dependency_health", { url: CHANGE.from }],
      ["invoice-extract", "3-negative", "negative", {}],
      ["invoice-extract", "4-own", "known_answer", { url: "https://example.com/invoice.pdf" }],
      ["another-tool", "5-other", "known_answer", { url: CHANGE.from }],
    ] as const) {
      await db.query(
        `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, baseline_output, baseline_captured_at, updated_at)
         VALUES ($1, $2, $3, $4, '{"checks":[]}', '{"vendor_name":null}', '2026-12-23T00:00:00Z', '2026-12-23T00:00:00Z')`,
        [slug, name, type, JSON.stringify(input)],
      );
    }
    const rows = async () => (await db.query(`SELECT * FROM test_suites ORDER BY test_name`)).rows as Array<Record<string, unknown>>;
    const old = await rows();
    const { tx, params } = recordingExecutor(db);

    expect(await run(tx)).toMatchObject({ block: "0234_invoiceExtractTestInvoice", rows_affected: 2 });
    const after = await rows();
    const moved = (row: Record<string, unknown>, input: unknown) => ({ ...row, input, baseline_output: null, baseline_captured_at: null, updated_at: expect.anything() });
    expect(after).toEqual([moved(old[0]!, { url: CHANGE.to, task: "kept" }), moved(old[1]!, { url: CHANGE.to }), ...old.slice(2)]);
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(typeof p).toBe("string");

    expect(await run(tx)).toMatchObject({ rows_affected: 0 });
    expect(await rows()).toEqual(after);
  });

  it("is registered, and runs once", () => {
    expect(BLOCKS).toContain(run);
    expect(BLOCK_RUN_POLICY.runMigration0234_invoiceExtractTestInvoice?.policy).toBe("once");
  });
});
