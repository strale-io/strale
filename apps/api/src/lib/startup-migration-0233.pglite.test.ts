/**
 * Block 0233 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): the register step of enhanced-due-diligence gets the map the
 * catalogue has, every other step stays as it is, and a second run writes
 * nothing.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { REGISTER_INPUT_0233 as CHANGE, runMigration0233_diligenceRegisterCountry as run } from "../startup-migrations/blocks/0233-diligence-register-country.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { BLOCKS } from "./startup-migrations.js";

beforeAll(async () => { await realSchemaDdl(); }, 60_000);

const bundle = SOLUTIONS.find((s) => s.slug === CHANGE.slug)!;
const OTHER = "another-bundle";

/** The bundle as production has it before the block, and another bundle with the same steps. */
async function production(registerMap: unknown = CHANGE.from) {
  const db = await realSchemaDb();
  for (const { capabilitySlug } of bundle.steps) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents) VALUES ($1, $1, 'd', 'c', '{}', '{}', 20)`,
      [capabilitySlug],
    );
  }
  for (const slug of [CHANGE.slug, OTHER]) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, input_schema)
       VALUES ($1, $1, 'd', 'compliance', 300, 145, 'compliance', 'low', 'eu-global', '{}') RETURNING id`,
      [slug],
    );
    for (const s of bundle.steps) {
      await db.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map) VALUES ($1, $2, $3, $4, $5, $6)`,
        [rows[0]!.id, s.capabilitySlug, s.stepOrder, s.canParallel, s.parallelGroup, JSON.stringify(s.capabilitySlug === CHANGE.capability ? registerMap : s.inputMap)],
      );
    }
  }
  return db;
}
const stepsOf = async (db: PGlite) =>
  (await db.query<{ bundle: string; capability_slug: string; input_map: unknown }>(
    `SELECT s.slug AS bundle, st.* FROM solution_steps st JOIN solutions s ON s.id = st.solution_id ORDER BY s.slug, st.step_order`,
  )).rows;

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0233: enhanced-due-diligence sends the country to the UK register", { timeout: 60_000 }, () => {
  it("gives the one step the catalogue's map, changes nothing else, and writes nothing twice", async () => {
    const db = await production();
    const old = await stepsOf(db);
    const { tx, params } = recordingExecutor(db);

    expect(await run(tx)).toMatchObject({ block: "0233_diligenceRegisterCountry", rows_affected: 1 });
    const after = await stepsOf(db);
    expect(after).toEqual(old.map((row) =>
      row.bundle === CHANGE.slug && row.capability_slug === CHANGE.capability ? { ...row, input_map: CHANGE.to } : row));
    expect(after.filter((row) => row.bundle === CHANGE.slug).map((row) => row.input_map)).toEqual(bundle.steps.map((s) => s.inputMap));
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(typeof p).toBe("string");

    expect(await run(tx)).toMatchObject({ rows_affected: 0, outcome: expect.stringMatching(/^no change/) });
    expect(await stepsOf(db)).toEqual(after);
  });

  it("leaves a map that was changed by hand", async () => {
    const db = await production({ company_number: "$input.uk_number" });
    const old = await stepsOf(db);
    expect(await run(recordingExecutor(db).tx)).toMatchObject({ rows_affected: 0 });
    expect(await stepsOf(db)).toEqual(old);
  });

  it("is registered, and runs once", () => {
    expect(BLOCKS).toContain(run);
    expect(BLOCK_RUN_POLICY.runMigration0233_diligenceRegisterCountry?.policy).toBe("once");
  });
});
