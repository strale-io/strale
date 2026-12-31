/**
 * Block 0199 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): the named values become what the definitions hold, nothing else is
 * written, the outcome names each value, and a value set back later stays.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  AGENT_DESCRIPTIONS_0199, DESCRIPTIONS_0199, GREEK_EXAMPLES_0199, LEDGER_KEY_0199, LONG_DESCRIPTIONS_0199, NUMBER_FIELD_0199,
  OWNERS_INPUT_0199, REGISTER_INPUT_0199,
  runMigration0199_diligenceBundleRecords,
} from "../startup-migrations/blocks/0199-diligence-bundle-records.js";
import { STEP_INPUTS_0214 } from "../startup-migrations/blocks/0214-bundle-register-name-first.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { BLOCKS } from "./startup-migrations.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const EDD = "enhanced-due-diligence";
const STEPS = [REGISTER_INPUT_0199, OWNERS_INPUT_0199];
const CATALOGUE = [...SOLUTIONS, ...buildAllKybSolutions()];
const NAMED = [EDD, "prospect-profile", ...GREEK_EXAMPLES_0199.map((g) => g.slug)];
/** The named bundles, and three that look like them and are not named. */
const BUNDLES = CATALOGUE.filter((b) => [...NAMED, "kyb-essentials-uk", "vendor-onboard", "customer-risk-screen"].includes(b.slug));
const before = (changes: ReadonlyArray<{ slug: string; from: string }>, slug: string, value: unknown) =>
  changes.find((c) => c.slug === slug)?.from ?? value;

/** What a step gets once block 0199 has run. Block 0214 comes later and changes four of them. */
const inputAfter = (slug: string, step: { capabilitySlug: string; inputMap: unknown }) =>
  STEP_INPUTS_0214.find((c) => c.slug === slug && c.capability === step.capabilitySlug)?.from ?? step.inputMap;

/** Rows as production has them once block 0198 has run: the definitions, with the old values. */
async function production() {
  const db = await realSchemaDb();
  for (const slug of new Set(BUNDLES.flatMap((b) => b.steps.map((s) => s.capabilitySlug)))) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'compliance', '{}', '{}', 20)`,
      [slug],
    );
  }
  for (const b of BUNDLES) {
    const schema = structuredClone(b.inputSchema) as { properties: Record<string, { description: string }> };
    const example = { ...(b.exampleInput as Record<string, unknown>) };
    if (b.slug === EDD) schema.properties.company_number.description = NUMBER_FIELD_0199.from;
    if (GREEK_EXAMPLES_0199.some((g) => g.slug === b.slug)) example.gemi_number = "000237954001";
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO solutions (slug, name, description, long_description, agent_description, category, price_cents, component_sum_cents, value_tier,
                              maintenance_level, geography, input_schema, example_input, is_active)
       VALUES ($1, $1, $2, $3, $4, 'compliance', 54, 140, 'compliance', 'low', 'nordic', $5, $6, true) RETURNING id`,
      [b.slug, before(DESCRIPTIONS_0199, b.slug, b.description), before(LONG_DESCRIPTIONS_0199, b.slug, b.longDescription),
        before(AGENT_DESCRIPTIONS_0199, b.slug, b.agentDescription),
        JSON.stringify(schema), JSON.stringify(example)],
    );
    for (const s of b.steps) {
      const map = (b.slug === EDD && STEPS.find((c) => c.capability === s.capabilitySlug)?.from) || inputAfter(b.slug, s);
      const gate = (s as { gateCondition?: unknown }).gateCondition;
      await db.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [rows[0].id, s.capabilitySlug, s.stepOrder, s.canParallel, s.parallelGroup, JSON.stringify(map), gate ? JSON.stringify(gate) : null],
      );
    }
  }
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0199_diligenceBundleRecords(tx) };
}

type Row = Record<string, unknown> & { slug: string };
const solutionsOf = async (db: PGlite) => (await db.query<Row>(`SELECT * FROM solutions ORDER BY slug`)).rows;
const stepsOf = async (db: PGlite) =>
  (await db.query<Row>(
    `SELECT s.slug, st.* FROM solution_steps st JOIN solutions s ON s.id = st.solution_id ORDER BY s.slug, st.step_order`,
  )).rows;

const ALL =
  "enhanced-due-diligence description, prospect-profile description, enhanced-due-diligence long description, " +
  "prospect-profile long description, enhanced-due-diligence agent description, enhanced-due-diligence company_number text, enhanced-due-diligence register step input, " +
  "enhanced-due-diligence owners step input, kyb-essentials-gr example, kyb-complete-gr example, invoice-verify-gr example";

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0199 against the real schema", { timeout: 60_000 }, () => {
  it("turns the named live values into what the definitions hold, and writes nothing else", async () => {
    const { db, boot, params } = await production();
    const [oldRows, oldSteps] = [await solutionsOf(db), await stepsOf(db)];
    expect(await boot()).toMatchObject({ rows_affected: 11, outcome: `changed: ${ALL}` });

    const defined = (slug: string) => CATALOGUE.find((b) => b.slug === slug)!;
    expect(await solutionsOf(db)).toEqual(oldRows.map((row) => ({
      ...row,
      description: defined(row.slug).description,
      long_description: defined(row.slug).longDescription,
      agent_description: defined(row.slug).agentDescription,
      input_schema: defined(row.slug).inputSchema,
      example_input: defined(row.slug).exampleInput,
      updated_at: NAMED.includes(row.slug) ? expect.any(Date) : row.updated_at,
    })));
    const changedAt = async (slug: string) => (await solutionsOf(db)).find((s) => s.slug === slug)!.updated_at as Date;
    for (const row of oldRows.filter((r) => NAMED.includes(r.slug))) {
      expect((await changedAt(row.slug)).getTime(), row.slug).toBeGreaterThan((row.updated_at as Date).getTime());
    }
    const stepOf = (row: Row) => defined(row.slug).steps.find((s) => s.stepOrder === row.step_order)!;
    expect(await stepsOf(db)).toEqual(oldSteps.map((row) => ({ ...row, input_map: inputAfter(row.slug, stepOf(row)) })));

    const touched = (a: Row[], b: Row[]) => a.filter((row, i) => JSON.stringify(row) !== JSON.stringify(b[i])).map((row) => row.slug);
    expect(touched(await solutionsOf(db), oldRows)).toEqual([...NAMED].sort());
    expect(touched(await stepsOf(db), oldSteps)).toEqual([EDD, EDD]);
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows).toEqual([{ block: LEDGER_KEY_0199, rows_affected: 11 }]);
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(["string", "number"]).toContain(typeof p);
  });

  it("leaves a value that is not as expected, and names it", async () => {
    const { db, boot } = await production();
    await db.query(`UPDATE solutions SET description = 'Edited since', agent_description = 'Edited since', input_schema = '{"properties":{}}' WHERE slug = $1`, [EDD]);
    await db.query(`UPDATE solutions SET example_input = '{"gemi_number":"1"}' WHERE slug = 'kyb-complete-gr'`);
    await db.query(`UPDATE solution_steps SET gate_condition = NULL`);
    await db.query(`DELETE FROM solution_steps WHERE solution_id = (SELECT id FROM solutions WHERE slug = 'invoice-verify-gr')`);
    await db.query(`DELETE FROM solutions WHERE slug = 'invoice-verify-gr'`);
    const r = await boot();
    expect(r).toMatchObject({
      rows_affected: 5,
      outcome:
        "changed: prospect-profile description, enhanced-due-diligence long description, prospect-profile long description, " +
        "enhanced-due-diligence owners step input, kyb-essentials-gr example; " +
        "left alone (absent, or not as expected): enhanced-due-diligence description, enhanced-due-diligence agent description, " +
        "enhanced-due-diligence company_number text, enhanced-due-diligence register step input, kyb-complete-gr example, invoice-verify-gr example",
    });
    const edd = (await solutionsOf(db)).find((s) => s.slug === EDD)!;
    expect(edd).toMatchObject({ description: "Edited since", input_schema: { properties: {} } });
    expect((await stepsOf(db)).find((s) => s.slug === EDD)!.input_map).toEqual(REGISTER_INPUT_0199.from);
  });

  it("leaves an owners step whose input was changed since", async () => {
    const { db, boot } = await production();
    const map = { company_name: "$input.company_name" };
    await db.query(`UPDATE solution_steps SET input_map = $1 WHERE capability_slug = $2`, [JSON.stringify(map), OWNERS_INPUT_0199.capability]);
    expect((await boot()).outcome).toMatch(/left alone \(absent, or not as expected\): enhanced-due-diligence owners step input$/);
    expect((await stepsOf(db)).find((s) => s.slug === EDD && s.capability_slug === OWNERS_INPUT_0199.capability)!.input_map).toEqual(map);
  });

  it.each(STEPS)("writes the $step step only, also when other steps of the bundle have the same input", async ({ slug, capability, from, to }) => {
    const { db, boot } = await production();
    await db.query(
      `UPDATE solution_steps SET input_map = $1, gate_condition = '{"without_input":"x"}'
        WHERE solution_id = (SELECT id FROM solutions WHERE slug = $2)`,
      [JSON.stringify(from), slug],
    );
    await boot();
    const maps = (await stepsOf(db)).filter((s) => s.slug === slug).map((s) => [s.capability_slug, s.input_map]);
    expect(maps).toHaveLength(4);
    for (const [step, map] of maps) expect([step, map]).toEqual([step, step === capability ? to : from]);
  });

  it("leaves a bundle that is not named, also when it holds the same old values", async () => {
    const { db, boot } = await production();
    const other = "customer-risk-screen";
    await db.query(
      `UPDATE solutions SET description = $2, long_description = $3, agent_description = $4, input_schema = $5, example_input = $6 WHERE slug = $1`,
      [other, DESCRIPTIONS_0199[0].from, LONG_DESCRIPTIONS_0199[0].from, AGENT_DESCRIPTIONS_0199[0].from,
        JSON.stringify({ properties: { company_number: { description: NUMBER_FIELD_0199.from } } }),
        JSON.stringify({ gemi_number: GREEK_EXAMPLES_0199[0].from })],
    );
    for (const [i, step] of STEPS.entries()) {
      await db.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, input_map, gate_condition)
         SELECT id, $2, $4, false, $3, '{"without_input":"x"}' FROM solutions WHERE slug = $1`,
        [other, step.capability, JSON.stringify(step.from), 9 + i],
      );
    }
    const state = async () => [
      (await solutionsOf(db)).find((s) => s.slug === other),
      (await stepsOf(db)).filter((s) => s.slug === other),
    ];
    const old = await state();
    expect(await boot()).toMatchObject({ rows_affected: 11 });
    expect(await state()).toEqual(old);
  });

  it("sets updated_at with each value it writes to a bundle, also when that is the only one", async () => {
    const { db, boot } = await production();
    await boot();
    const text = (column: string, changes: ReadonlyArray<{ slug: string; from: string }>) =>
      changes.map(({ slug, from }) => ({ label: `${slug} ${column.replace("_", " ")}`, slug, assign: `${column} = $2`, from }));
    const values = [
      ...text("description", DESCRIPTIONS_0199), ...text("long_description", LONG_DESCRIPTIONS_0199), ...text("agent_description", AGENT_DESCRIPTIONS_0199),
      {
        label: `${EDD} company_number text`, slug: EDD, from: NUMBER_FIELD_0199.from,
        assign: "input_schema = jsonb_set(input_schema, '{properties,company_number,description}', to_jsonb($2::text))",
      },
      ...GREEK_EXAMPLES_0199.map(({ slug, from }) =>
        ({ label: `${slug} example`, slug, from, assign: "example_input = jsonb_set(example_input, '{gemi_number}', to_jsonb($2::text))" })),
    ];
    // The two others are step inputs, and solution_steps has no such column.
    expect([...values.map((v) => v.label), ...STEPS.map((s) => `${s.slug} ${s.step} step input`)].sort()).toEqual(ALL.split(", ").sort());
    for (const { label, slug, assign, from } of values) {
      await db.query(`DELETE FROM startup_migration_ledger`);
      await db.query(`UPDATE solutions SET updated_at = '2026-01-01T00:00:00Z'`);
      await db.query(`UPDATE solutions SET ${assign} WHERE slug = $1`, [slug, from]);
      expect((await boot()).outcome).toMatch(new RegExp(`^changed: ${label}; already so: `));
      const stamped = (await db.query<Row>(`SELECT slug FROM solutions WHERE updated_at > '2026-01-01T00:00:00Z'`)).rows.map((r) => r.slug);
      expect(stamped, label).toEqual([slug]);
    }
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
    const old = DESCRIPTIONS_0199[0].from;
    await db.query(`UPDATE solutions SET description = $1 WHERE slug = $2`, [old, EDD]);
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect((await solutionsOf(db)).find((s) => s.slug === EDD)!.description).toBe(old);
    expect(BLOCK_RUN_POLICY.runMigration0199_diligenceBundleRecords.policy).toBe("once");
    expect(BLOCKS).toContain(runMigration0199_diligenceBundleRecords);
  });
});
