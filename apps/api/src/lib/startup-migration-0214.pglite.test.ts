/**
 * Block 0214 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): four step inputs become what the definitions hold, nothing else is
 * written, and a step that is not exactly as expected is left alone.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { LEDGER_KEY_0214, STEP_INPUTS_0214, runMigration0214_bundleRegisterNameFirst } from "../startup-migrations/blocks/0214-bundle-register-name-first.js";
import { OWNERS_INPUT_0199, runMigration0199_diligenceBundleRecords } from "../startup-migrations/blocks/0199-diligence-bundle-records.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { BLOCKS } from "./startup-migrations.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const NAMED = ["enhanced-due-diligence", "vendor-onboard"];
/** The two bundles, and two that screen a typed name and are not named. */
const BUNDLES = SOLUTIONS.filter((b) => [...NAMED, "customer-risk-screen", "vendor-risk-assess"].includes(b.slug));
const LONG_AGO = "2026-01-01T00:00:00Z";
const labelOf = (s: { slug: string; capability: string }) => `${s.slug} ${s.capability}`;
const ALL = STEP_INPUTS_0214.map(labelOf).join(", ");
const changeOf = (slug: string, capability: string) => STEP_INPUTS_0214.find((c) => c.slug === slug && c.capability === capability);

/** Rows as production has them once block 0199 has run: the definitions, with the old inputs. */
async function production() {
  const db = await realSchemaDb();
  for (const slug of new Set(BUNDLES.flatMap((b) => b.steps.map((s) => s.capabilitySlug)))) {
    await db.query(
      `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents) VALUES ($1, $1, 'd', 'compliance', '{}', '{}', 20)`,
      [slug],
    );
  }
  for (const b of BUNDLES) {
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO solutions (slug, name, description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography,
                              input_schema, example_input, is_active, updated_at)
       VALUES ($1, $1, 'd', 'compliance', $2, $3, 'compliance', 'low', 'nordic', $4, '{}', true, $5) RETURNING id`,
      [b.slug, b.priceCents, b.componentSumCents, JSON.stringify(b.inputSchema), LONG_AGO],
    );
    for (const s of b.steps) {
      const gate = (s as { gateCondition?: unknown }).gateCondition;
      await db.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map, gate_condition) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [rows[0].id, s.capabilitySlug, s.stepOrder, s.canParallel, s.parallelGroup,
          JSON.stringify(changeOf(b.slug, s.capabilitySlug)?.from ?? s.inputMap), gate ? JSON.stringify(gate) : null],
      );
    }
  }
  const { tx, params, statements } = recordingExecutor(db);
  return { db, tx, params, statements, boot: () => runMigration0214_bundleRegisterNameFirst(tx) };
}

type Row = Record<string, unknown> & { slug: string; capability_slug: string };
const solutionsOf = async (db: PGlite) => (await db.query<Row>(`SELECT * FROM solutions ORDER BY slug`)).rows;
const stepsOf = async (db: PGlite) =>
  (await db.query<Row>(`SELECT s.slug, st.* FROM solution_steps st JOIN solutions s ON s.id = st.solution_id ORDER BY s.slug, st.step_order`)).rows;
/** The bundles whose updated_at is no longer the one they were seeded with. */
const stamped = async (db: PGlite) =>
  (await db.query<Row>(`SELECT slug FROM solutions WHERE updated_at > $1 ORDER BY slug`, [LONG_AGO])).rows.map((r) => r.slug);
const setInput = (db: PGlite, slug: string, capability: string, map: unknown) =>
  db.query(
    `UPDATE solution_steps SET input_map = $3 WHERE capability_slug = $2 AND solution_id = (SELECT id FROM solutions WHERE slug = $1)`,
    [slug, capability, JSON.stringify(map)],
  );

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0214 against the real schema", { timeout: 60_000 }, () => {
  it("turns the four inputs into what the definitions hold, and writes nothing else but updated_at", async () => {
    const { db, boot, params } = await production();
    const [oldRows, oldSteps] = [await solutionsOf(db), await stepsOf(db)];
    expect(await boot()).toMatchObject({ block: LEDGER_KEY_0214, rows_affected: 4, outcome: `changed: ${ALL}` });

    const defined = (row: Row) => BUNDLES.find((b) => b.slug === row.slug)!.steps.find((s) => s.capabilitySlug === row.capability_slug)!.inputMap;
    const steps = await stepsOf(db);
    expect(steps).toEqual(oldSteps.map((row) => ({ ...row, input_map: defined(row) })));
    expect(steps.filter((row, i) => JSON.stringify(row) !== JSON.stringify(oldSteps[i]))).toHaveLength(4);
    expect(await solutionsOf(db)).toEqual(oldRows.map((row) => ({ ...row, updated_at: NAMED.includes(row.slug) ? expect.any(Date) : row.updated_at })));
    expect(await stamped(db)).toEqual(NAMED);
    expect((await db.query(`SELECT block, rows_affected FROM startup_migration_ledger`)).rows).toEqual([{ block: LEDGER_KEY_0214, rows_affected: 4 }]);
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(["string", "number"]).toContain(typeof p);
  });

  it.each(STEP_INPUTS_0214)("leaves $slug $capability alone when its input is not exactly the old one, and names it", async (step) => {
    const { db, boot } = await production();
    const edited = { ...step.from, jurisdiction: "gb" };
    await setInput(db, step.slug, step.capability, edited);
    expect(await boot()).toMatchObject({
      rows_affected: 3,
      outcome: `changed: ${STEP_INPUTS_0214.filter((s) => s !== step).map(labelOf).join(", ")}; left alone (absent, or not as expected): ${labelOf(step)}`,
    });
    expect((await stepsOf(db)).find((s) => s.slug === step.slug && s.capability_slug === step.capability)!.input_map).toEqual(edited);
  });

  it("sets updated_at with each step it changes, also when that is the only one, and not without a change", async () => {
    const { db, boot } = await production();
    await boot();
    for (const step of [...STEP_INPUTS_0214, null]) {
      await db.query(`DELETE FROM startup_migration_ledger`);
      await db.query(`UPDATE solutions SET updated_at = $1`, [LONG_AGO]);
      if (step) await setInput(db, step.slug, step.capability, step.from);
      expect((await boot()).outcome).toMatch(step ? new RegExp(`^changed: ${labelOf(step)}; already so: `) : /^changed: nothing; already so: /);
      expect(await stamped(db)).toEqual(step ? [step.slug] : []);
    }
  });

  it("never leaves a changed step in a bundle without the time, wherever a start breaks off, and the next start does the rest", async () => {
    const whole = await production();
    await whole.boot();
    const all = whole.statements.length;
    expect(all).toBeGreaterThan(5);
    for (let broken = 0; broken < all; broken++) {
      const { db, tx, boot } = await production();
      const old = await stepsOf(db);
      let n = 0;
      const breaking = { execute: async (q: Parameters<typeof tx.execute>[0]) => {
        if (n++ === broken) throw new Error("the start broke off");
        return tx.execute(q);
      } };
      await expect(runMigration0214_bundleRegisterNameFirst(breaking), `statement ${broken}`).rejects.toThrow("broke off");
      const changedIn = (await stepsOf(db)).filter((step, i) => JSON.stringify(step) !== JSON.stringify(old[i])).map((step) => step.slug);
      expect(await stamped(db), `statement ${broken}`).toEqual([...new Set(changedIn)].sort());
      await boot();
      expect(await stamped(db)).toEqual(NAMED);
      expect((await db.query(`SELECT block FROM startup_migration_ledger`)).rows).toEqual([{ block: LEDGER_KEY_0214 }]);
    }
  }, 240_000);

  it("leaves a bundle that no longer starts with its register, and one that is gone", async () => {
    const { db, boot } = await production();
    await db.query(`UPDATE solution_steps SET step_order = 9 WHERE capability_slug = 'uk-company-data'`);
    await db.query(`DELETE FROM solutions WHERE slug = 'vendor-onboard'`);
    const old = await stepsOf(db);
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: `changed: nothing; left alone (absent, or not as expected): ${ALL}` });
    expect(await stepsOf(db)).toEqual(old);
    expect(await stamped(db)).toEqual([]);
  });

  it.each(NAMED)("leaves a bundle that is not named, also when it has the steps of %s", async (slug) => {
    const { db, boot } = await production();
    const other = "customer-risk-screen";
    await db.query(`DELETE FROM solution_steps WHERE solution_id = (SELECT id FROM solutions WHERE slug = $1)`, [other]);
    await db.query(
      `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, input_map)
       SELECT (SELECT id FROM solutions WHERE slug = $2), st.capability_slug, st.step_order, st.can_parallel, st.input_map
         FROM solution_steps st JOIN solutions s ON s.id = st.solution_id WHERE s.slug = $1`,
      [slug, other],
    );
    const stepsOfOther = async () => (await stepsOf(db)).filter((s) => s.slug === other);
    const old = await stepsOfOther();
    expect(old.length).toBeGreaterThan(3);
    expect(await boot()).toMatchObject({ rows_affected: 4 });
    expect(await stepsOfOther()).toEqual(old);
    expect(await stamped(db)).toEqual(NAMED);
  });

  it("runs once: an input set back later stays", async () => {
    const { db, boot } = await production();
    await boot();
    for (const { slug, capability, from } of STEP_INPUTS_0214) await setInput(db, slug, capability, from);
    const old = [await solutionsOf(db), await stepsOf(db)];
    expect(await boot()).toMatchObject({ rows_affected: 0, outcome: expect.stringContaining("already applied once") });
    expect([await solutionsOf(db), await stepsOf(db)]).toEqual(old);
    expect(BLOCK_RUN_POLICY.runMigration0214_bundleRegisterNameFirst.policy).toBe("once");
  });

  it("comes after block 0199, whose owners input is the old one here", () => {
    expect(changeOf(OWNERS_INPUT_0199.slug, OWNERS_INPUT_0199.capability)!.from).toEqual(OWNERS_INPUT_0199.to);
    expect(BLOCKS.indexOf(runMigration0214_bundleRegisterNameFirst)).toBeGreaterThan(BLOCKS.indexOf(runMigration0199_diligenceBundleRecords));
  });
});
