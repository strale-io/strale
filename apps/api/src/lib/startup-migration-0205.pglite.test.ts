/**
 * Block 0205 against the real schema (PGlite): one gate, on one step of one
 * bundle, once.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { GATE_0205, LEDGER_KEY_0205, runMigration0205_hrScreenNameGate } from "../startup-migrations/blocks/0205-hr-screen-name-gate.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { parseGateCondition } from "./solution-executor.js";
import { BLOCKS } from "./startup-migrations.js";

beforeAll(async () => { await realSchemaDdl(); }, 60_000);

const HR = "hr-candidate-screen";
type Step = { slug: string; order: number; group?: number; gate?: unknown };
const PRODUCTION: Step[] = [
  { slug: "resume-parse", order: 1 },
  { slug: "email-validate", order: 2, group: 1 },
  { slug: "sanctions-check", order: 3, group: 1 },
];

async function boot(bundles: Record<string, Step[]>) {
  const db = await realSchemaDb();
  for (const slug of ["resume-parse", "email-validate", "sanctions-check"]) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, is_active, visible, x402_enabled)
       VALUES ($1, 'n', 'd', 'compliance', '{}', '{}', 20, true, true, true)`, [slug]);
  }
  for (const [slug, steps] of Object.entries(bundles)) {
    const { rows: [made] } = await db.query<{ id: string }>(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, input_schema)
       VALUES ($1, $1, 'd', 'data-research', 80, 75, 'verification', 'low', 'global', '{}') RETURNING id`, [slug]);
    for (const s of steps) {
      await db.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition)
         VALUES ($1, $2, $3, $4, $5, '{}', $6)`,
        [made.id, s.slug, s.order, s.group != null, s.group ?? null, s.gate ? JSON.stringify(s.gate) : null]);
    }
  }
  const { tx, params } = recordingExecutor(db);
  return { db, params, run: () => runMigration0205_hrScreenNameGate(tx) };
}
const gates = async (db: PGlite) =>
  (await db.query<{ bundle: string; step: string; gate: unknown }>(
    `SELECT s.slug AS bundle, st.capability_slug AS step, st.gate_condition AS gate
       FROM solution_steps st JOIN solutions s ON s.id = st.solution_id WHERE st.gate_condition IS NOT NULL ORDER BY 1, 2`)).rows;

describe("block 0205 against the real schema", { timeout: 60_000 }, () => {
  it("gates the resume step of hr-candidate-screen and nothing else, with a gate the executor accepts", async () => {
    const { db, params, run } = await boot({ [HR]: PRODUCTION, "other-bundle": PRODUCTION });
    expect(await run()).toMatchObject({ rows_affected: 1 });
    expect(await gates(db)).toEqual([{ bundle: HR, step: "resume-parse", gate: GATE_0205 }]);
    expect(parseGateCondition((await gates(db))[0].gate)).toEqual(GATE_0205);
    expect(params.every((p) => typeof p === "string" || typeof p === "number")).toBe(true);
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows).toEqual([{ block: LEDGER_KEY_0205, rows_affected: 1 }]);
  });

  it("does not put back a gate that was removed later", async () => {
    const { db, run } = await boot({ [HR]: PRODUCTION });
    await run();
    await db.query(`UPDATE solution_steps SET gate_condition = NULL`);
    expect(await run()).toMatchObject({ rows_affected: 0 });
    expect(await gates(db)).toEqual([]);
  });

  const own = { field: "name", equals: "x" };
  it.each<[string, Step[], unknown[]]>([
    ["already has a gate", [{ ...PRODUCTION[0], gate: own }, ...PRODUCTION.slice(1)], [own]],
    ["runs beside other steps", [{ ...PRODUCTION[0], group: 1 }, ...PRODUCTION.slice(1)], []],
    ["no longer runs first", [{ slug: "email-validate", order: 1 }, { slug: "resume-parse", order: 2 }], []],
  ])("leaves the bundle as it is when the resume step %s", async (_label, steps, want) => {
    const { db, run } = await boot({ [HR]: steps });
    expect(await run()).toMatchObject({ rows_affected: 0 });
    expect((await gates(db)).map((g) => g.gate)).toEqual(want);
  });
});

describe("block 0205: what it covers", () => {
  it("runs once, at boot, and writes what a new database gets from the catalogue", () => {
    expect(BLOCKS).toContain(runMigration0205_hrScreenNameGate);
    expect(BLOCK_RUN_POLICY.runMigration0205_hrScreenNameGate?.policy).toBe("once");
    expect(SOLUTIONS.find((s) => s.slug === HR)!.steps[0]).toMatchObject({ capabilitySlug: "resume-parse", gateCondition: GATE_0205 });
  });
});
