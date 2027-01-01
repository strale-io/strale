/**
 * Block 0226 against the real schema (PGlite): us-bank-check's stored test
 * numbers become text, in the manifest's words, and nothing else moves.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import yaml from "js-yaml";
import { runMigration0226_usBankCheckTextNumber as run } from "../startup-migrations/blocks/0226-us-bank-check-text-number.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { validateInputAgainstSchema } from "./test-runner.js";

const manifest = yaml.load(readFileSync(resolve(import.meta.dirname, "../../../../manifests/us-bank-check.yaml"), "utf8")) as {
  input_schema: Record<string, unknown>;
  test_fixtures: { known_answer: { input: unknown }; health_check_input: unknown };
};
const OLD = "2026-12-23T00:00:00.000Z";

// The first database of the process is the slow one.
beforeAll(async () => { await (await realSchemaDb()).close(); }, 60_000);

/** The suites onboarding stored on 2026-12-23, and the same number on another tool. */
async function database() {
  const db = await realSchemaDb();
  const suites: Array<[string, string, string, unknown]> = [
    ["us-bank-check", "1-known", "known_answer", { certificate_number: 24735 }],
    ["us-bank-check", "2-schema", "schema_check", { certificate_number: 24735 }],
    ["us-bank-check", "3-health", "dependency_health", { certificate_number: 628 }],
    ["us-bank-check", "4-negative", "negative", {}],
    ["us-bank-check", "5-edge", "edge_case", { certificate_number: "" }],
    ["us-bank-check", "6-name", "known_answer", { bank_name: "JPMorgan Chase Bank", state: "OH" }],
    ["another-tool", "7-other", "known_answer", { certificate_number: 628 }],
  ];
  for (const slug of ["us-bank-check", "another-tool"]) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'validation', '{}', '{}', 2)`,
      [slug],
    );
  }
  for (const [slug, name, type, input] of suites) {
    await db.query(
      `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, baseline_output, updated_at)
       VALUES ($1, $2, $3, $4, '{"checks":[]}', '{"result":"bank"}', $5)`,
      [slug, name, type, JSON.stringify(input), OLD],
    );
  }
  const rows = async () => (await db.query(`SELECT * FROM test_suites ORDER BY test_name`)).rows as Array<Record<string, unknown>>;
  return { db, rows };
}

describe("block 0226", () => {
  it("stores the three numbers as the manifest's text and touches nothing else", async () => {
    const { db, rows } = await database();
    const old = await rows();
    const { tx } = recordingExecutor(db);
    expect((await run(tx)).rows_affected).toBe(3);
    const now = await rows();
    const { known_answer, health_check_input } = manifest.test_fixtures;
    const expected = [known_answer.input, known_answer.input, health_check_input];
    for (const [i, row] of now.entries()) {
      if (i < 3) {
        expect(row).toEqual({ ...old[i], input: expected[i], updated_at: row.updated_at });
        expect(row.updated_at).not.toEqual(old[i].updated_at);
      } else expect(row).toEqual(old[i]);
    }
  });

  it("is what lets the scheduled schema check pass against the new schema", async () => {
    const { db, rows } = await database();
    const errors = async () =>
      (await rows()).slice(0, 3).flatMap((r) => validateInputAgainstSchema(r.input as Record<string, unknown>, manifest.input_schema));
    expect(await errors()).toHaveLength(3);
    await run(recordingExecutor(db).tx);
    expect(await errors()).toEqual([]);
  });

  it("changes nothing the second time, or where the tool does not exist", async () => {
    const { db, rows } = await database();
    const { tx } = recordingExecutor(db);
    await run(tx);
    const once = await rows();
    expect((await run(tx)).rows_affected).toBe(0);
    expect(await rows()).toEqual(once);
    expect((await run(recordingExecutor(await realSchemaDb()).tx)).rows_affected).toBe(0);
  });
});
