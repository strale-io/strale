/**
 * Block 0198 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): the register step of each named bundle gets the gate its definition
 * has, nothing else is written, and a gate changed later is not put back.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  BUNDLES_0198, LEDGER_KEY_0198, OWN_REASON_0198, REASON_0198, RECORD_FIELD_0198, WITHOUT_INPUT_0198, runMigration0198_companyRecordGate,
} from "../startup-migrations/blocks/0198-company-record-gate.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { BLOCKS } from "./startup-migrations.js";
import { BUNDLES_WITHOUT_RECORD_GATE, SOLUTIONS } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

interface Step { capabilitySlug: string; stepOrder: number; parallelGroup: number | null; gateCondition?: unknown }
interface Bundle { slug: string; steps: Step[] }
const step = (capabilitySlug: string, stepOrder: number, over: Partial<Step> = {}): Step =>
  ({ capabilitySlug, stepOrder, parallelGroup: null, ...over });

const CATALOGUE: Bundle[] = [...SOLUTIONS, ...buildAllKybSolutions()];
/** The Singapore bundles are rows in the database without a definition on this branch. */
const SINGAPORE: Bundle[] = ["kyb-essentials-sg", "kyb-complete-sg", "invoice-verify-sg"].map((slug) => ({
  slug, steps: [step("singapore-company-data", 1), step("sanctions-check", 2)],
}));
const gate = (register: string) => ({ field: RECORD_FIELD_0198[register], equals: null, reason: REASON_0198 });
const dueDiligence = { reason: OWN_REASON_0198["enhanced-due-diligence"], without_input: WITHOUT_INPUT_0198["enhanced-due-diligence"] };

/** Bundles as production has them: the definitions' steps, without the new gates. */
async function production(bundles: Bundle[]) {
  const db = await realSchemaDb();
  for (const slug of new Set(bundles.flatMap((b) => b.steps.map((s) => s.capabilitySlug)))) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
       VALUES ($1, $1, 'd', 'compliance', '{}', '{}', 20)`,
      [slug],
    );
  }
  for (const b of bundles) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier,
                              maintenance_level, geography, input_schema, is_active)
       VALUES ($1, $1, 'd', 'compliance', 150, 120, 'compliance', 'low', 'nordic', '{}', $2) RETURNING id`,
      [b.slug, !b.slug.endsWith("-se")],
    );
    for (const s of b.steps) {
      await db.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition)
         VALUES ($1, $2, $3, $4, $5, '{}', $6)`,
        [rows[0].id, s.capabilitySlug, s.stepOrder, s.parallelGroup !== null, s.parallelGroup, s.gateCondition ? JSON.stringify(s.gateCondition) : null],
      );
    }
  }
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0198_companyRecordGate(tx) };
}

type Row = { slug: string; capability_slug: string; step_order: number; gate_condition: unknown };
const stepsOf = async (db: PGlite) =>
  (await db.query<Row>(
    `SELECT s.slug, st.* FROM solution_steps st JOIN solutions s ON s.id = st.solution_id ORDER BY s.slug, st.step_order, st.capability_slug`,
  )).rows;
const gates = async (db: PGlite) =>
  Object.fromEntries((await stepsOf(db)).filter((r) => r.gate_condition).map((r) => [`${r.slug}#${r.step_order}`, r.gate_condition]));

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0198 against the real schema", { timeout: 60_000 }, () => {
  it("gives every live row the gate its definition has, and writes nothing else", async () => {
    const isCompanyCheck = (b: Bundle) => b.steps.some((s) => s.stepOrder === 1 && s.capabilitySlug.endsWith("-company-data"));
    const checks = CATALOGUE.filter(isCompanyCheck);
    const { db, boot, params } = await production([
      ...checks.map((b) => ({ ...b, steps: b.steps.map((s) => ({ ...s, gateCondition: undefined })) })),
      ...SINGAPORE,
      CATALOGUE.find((b) => b.slug === "page-seo-check")!,
    ]);
    const before = await stepsOf(db);
    const solutions = (await db.query(`SELECT * FROM solutions ORDER BY slug`)).rows;

    const r = await boot();
    expect(r).toMatchObject({ rows_affected: BUNDLES_0198.length, outcome: expect.not.stringContaining("left alone") });

    const defined = Object.fromEntries(
      [...checks, CATALOGUE.find((b) => b.slug === "page-seo-check")!].flatMap((b) =>
        b.steps.filter((s) => s.gateCondition).map((s) => [`${b.slug}#${s.stepOrder}`, s.gateCondition])),
    );
    for (const { slug } of SINGAPORE) defined[`${slug}#1`] = gate("singapore-company-data");
    expect(await gates(db)).toEqual(defined);

    const bare = (rows: Row[]) => rows.map(({ gate_condition: _g, ...rest }) => rest);
    expect(bare(await stepsOf(db))).toEqual(bare(before));
    expect((await db.query(`SELECT * FROM solutions ORDER BY slug`)).rows).toEqual(solutions);
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows)
      .toEqual([{ block: LEDGER_KEY_0198, rows_affected: BUNDLES_0198.length }]);
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(["string", "number"]).toContain(typeof p);
  });

  it("leaves a bundle that is not as expected, and names it", async () => {
    const own = { field: "status", equals: "closed" };
    const { db, boot } = await production([
      { slug: "kyc-sweden", steps: [step("swedish-company-data", 1, { gateCondition: own }), step("sanctions-check", 2)] },
      { slug: "kyc-norway", steps: [step("norwegian-company-data", 1, { parallelGroup: 1 }), step("sanctions-check", 2, { parallelGroup: 1 })] },
      { slug: "kyc-finland", steps: [step("vat-validate", 1), step("finnish-company-data", 2)] },
      { slug: "vendor-onboard", steps: [step("swedish-company-data", 1), step("sanctions-check", 2)] },
      { slug: "enhanced-due-diligence", steps: [step("uk-company-data", 1), step("sanctions-check", 2)] },
      ...[...BUNDLES_WITHOUT_RECORD_GATE.keys()].map((slug) => ({ slug, steps: [step("uk-company-data", 1), step("sanctions-check", 2)] })),
    ]);
    const r = await boot();
    expect(r.rows_affected).toBe(2);
    expect(r.outcome).toMatch(/left alone .*kyc-sweden, kyc-norway/);
    expect(r.outcome).not.toContain("already has");
    expect(await gates(db)).toEqual({
      "kyc-sweden#1": own,
      "vendor-onboard#1": gate("swedish-company-data"),
      "enhanced-due-diligence#1": { ...gate("uk-company-data"), ...dueDiligence },
    });
  });

  it("says that the gates are there already after a stop before the ledger row, and does not name them as left alone", async () => {
    const { db, boot } = await production([
      { slug: "vendor-onboard", steps: [step("swedish-company-data", 1), step("sanctions-check", 2)] },
      { slug: "enhanced-due-diligence", steps: [step("uk-company-data", 1), step("sanctions-check", 2)] },
      { slug: "kyc-norway", steps: [step("norwegian-company-data", 1, { gateCondition: { field: "org_number", equals: null } }), step("sanctions-check", 2)] },
    ]);
    await boot();
    const written = await gates(db);
    await db.query(`DELETE FROM startup_migration_ledger`);

    const r = await boot();
    expect(r.rows_affected).toBe(0);
    expect(r.outcome).toContain("0 company check(s) now stop unbilled without a company record; already has this gate: 2; left alone");
    const left = r.outcome.slice(r.outcome.indexOf("left alone"));
    expect(left).toContain("kyc-norway");
    expect(left).not.toContain("vendor-onboard");
    expect(left).not.toContain("enhanced-due-diligence");
    expect(await gates(db)).toEqual(written);
  });

  it("runs once: a gate removed later stays removed", async () => {
    const { db, boot } = await production([{ slug: "vendor-onboard", steps: [step("swedish-company-data", 1), step("sanctions-check", 2)] }]);
    await boot();
    await db.query(`UPDATE solution_steps SET gate_condition = NULL`);
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect(await gates(db)).toEqual({});
    expect(BLOCK_RUN_POLICY.runMigration0198_companyRecordGate.policy).toBe("once");
    expect(BLOCKS).toContain(runMigration0198_companyRecordGate);
  });
});
