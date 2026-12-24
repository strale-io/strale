/**
 * Block 0203 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): from the values production has, with blocks 0169 and 0090 run for
 * real, the row becomes what the manifest holds; nothing else is written, the
 * outcome names each value, and a value set back later stays.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  EXAMPLE_0203, INPUT_SCHEMA_0203, LEDGER_KEY_0203, LIMITATION_0203, SLUG_0203, TEST_INPUTS_0203,
  runMigration0203_ukOwnersLookupTexts,
} from "../startup-migrations/blocks/0203-uk-owners-lookup-texts.js";
import { runMigration0090_capabilityOutputContracts } from "../startup-migrations/blocks/0090-capability-output-contracts.js";
import { runMigration0169_publishComplianceTexts } from "../startup-migrations/blocks/0169-publish-compliance-texts.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { BLOCKS } from "./startup-migrations.js";
import { readTextManifests, textPayload } from "./manifest-text-sync.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const OTHER = "uk-disqualified-director-check";
const manifest = async () => textPayload(await (await readTextManifests()).find((m) => m.slug === SLUG_0203)!.load());

/** This tool and another one with the same old values, texts published by block 0169, output fields by block 0090. */
async function production() {
  const db = await realSchemaDb();
  for (const slug of [SLUG_0203, OTHER]) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'compliance', $2, $3, 25)`,
      [slug, JSON.stringify(INPUT_SCHEMA_0203.from), JSON.stringify({ type: "object", example: EXAMPLE_0203.from, properties: {} })],
    );
  }
  for (const { slug, from } of [...TEST_INPUTS_0203, { slug: OTHER, from: { company_name: "Tesco" } }]) {
    for (const [type, input] of [["schema_check", from], ["negative", from], ["known_answer", { company_name: "Tesco PLC" }]] as const) {
      await db.query(
        `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, baseline_output, baseline_captured_at)
         VALUES ($1, $2, $2, $3, '{"checks":[]}', '{"old":true}', now())`, [slug, type, JSON.stringify(input)],
      );
    }
  }
  const { tx, params } = recordingExecutor(db);
  await runMigration0169_publishComplianceTexts(tx);
  await runMigration0090_capabilityOutputContracts(tx);
  params.length = 0;
  return { db, tx, params, boot: () => runMigration0203_ukOwnersLookupTexts(tx) };
}

type Row = Record<string, unknown>;
const tool = async (db: PGlite, slug: string) => (await db.query<Row>(`SELECT * FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const limitations = async (db: PGlite, slug: string) =>
  (await db.query<Row>(`SELECT title, limitation_text AS "limitationText", category, severity, workaround
                          FROM capability_limitations WHERE capability_slug = $1 AND active ORDER BY sort_order`, [slug])).rows;

const suites = async (db: PGlite) =>
  (await db.query<Row>(`SELECT capability_slug AS slug, test_type AS type, input, baseline_output AS baseline FROM test_suites ORDER BY 1, 2`)).rows;

const TESTS = "test input of beneficial-ownership-lookup, test input of uk-companies-house-officers";
const ALL = `input_schema, output example, limitation on listed companies, ${TESTS}`;

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0203 against the real schema", { timeout: 60_000 }, () => {
  it("turns the live values into what the manifest holds, and writes nothing else", async () => {
    const { db, tx, boot, params } = await production();
    const [oldTool, other, otherTexts, oldSuites] = [await tool(db, SLUG_0203), await tool(db, OTHER), await limitations(db, OTHER), await suites(db)];
    expect(await boot()).toMatchObject({ rows_affected: 5, outcome: `changed: ${ALL}` });
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(["string", "number"]).toContain(typeof p);

    // Block 0090 runs again at every start and must leave the new example alone.
    await runMigration0090_capabilityOutputContracts(tx);
    const { patch, limitations: texts } = await manifest();
    const now = await tool(db, SLUG_0203);
    expect(now).toEqual({ ...oldTool, input_schema: patch.inputSchema, output_schema: patch.outputSchema, output_field_reliability: patch.outputFieldReliability });
    expect(await limitations(db, SLUG_0203)).toEqual(texts.map(({ title, limitationText, category, severity, workaround }) => ({ title, limitationText, category, severity, workaround })));

    // Only the test that expects an answer, and only for the two tools.
    expect(await suites(db)).toEqual(oldSuites.map((s) =>
      s.type === "schema_check" && s.slug !== OTHER ? { ...s, input: { company_number: "00445790" }, baseline: null } : s));
    expect(await tool(db, OTHER)).toEqual(other);
    expect(await limitations(db, OTHER)).toEqual(otherTexts);
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows).toEqual([{ block: LEDGER_KEY_0203, rows_affected: 5 }]);
  });

  it("leaves a value that is not as expected, and names it", async () => {
    const { db, boot } = await production();
    await db.query(`UPDATE capabilities SET input_schema = '{"type":"object"}' WHERE slug = $1`, [SLUG_0203]);
    await db.query(`UPDATE capability_limitations SET limitation_text = 'Edited since' WHERE title = $1`, [LIMITATION_0203.from.title]);
    await db.query(`UPDATE test_suites SET input = '{"company_name":"Edited since"}' WHERE test_type = 'schema_check'`);
    expect(await boot()).toMatchObject({
      rows_affected: 1,
      outcome: `changed: output example; left alone (absent, or not as expected): input_schema, limitation on listed companies, ${TESTS}`,
    });
    expect((await tool(db, SLUG_0203)).input_schema).toEqual({ type: "object" });
    expect((await limitations(db, SLUG_0203)).map((l) => l.limitationText)).toContain("Edited since");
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
    await db.query(`UPDATE capabilities SET input_schema = $1 WHERE slug = $2`, [JSON.stringify(INPUT_SCHEMA_0203.from), SLUG_0203]);
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect((await tool(db, SLUG_0203)).input_schema).toEqual(INPUT_SCHEMA_0203.from);
    expect(BLOCK_RUN_POLICY.runMigration0203_ukOwnersLookupTexts.policy).toBe("once");
    expect(BLOCKS).toContain(runMigration0203_ukOwnersLookupTexts);
  });
});
