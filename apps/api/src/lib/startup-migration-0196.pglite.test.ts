/**
 * Block 0196 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite): five bundles go from their live definition to the catalogue's, in one
 * piece each or not at all, and the vat_number text is corrected where the
 * register returns no VAT number. Prices, tools and step order stay.
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import {
  BUNDLE_REPAIRS_0196,
  VAT_INPUT_TEXTS_0196,
  type BundleRepair0196,
  type BundleStep0196,
} from "../startup-migrations/data/bundle-repairs-0196.js";
import { runMigration0196_repairBundleInputs } from "../startup-migrations/blocks/0196-repair-bundle-inputs.js";
import { SOLUTIONS, type SolutionDef } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { realSchemaDb, realSchemaDdl, recordingExecutor } from "../test-helpers/real-schema-pglite.js";

beforeAll(async () => {
  await realSchemaDdl();
}, 60_000);

const catalogue = new Map<string, SolutionDef>(
  [...SOLUTIONS, ...(buildAllKybSolutions() as SolutionDef[])].map((s) => [s.slug, s]),
);
const def = (slug: string) => catalogue.get(slug)!;
const stepRows = (d: SolutionDef): BundleStep0196[] =>
  d.steps.map((s) => ({
    capability_slug: s.capabilitySlug,
    step_order: s.stepOrder,
    can_parallel: s.canParallel,
    parallel_group: s.parallelGroup,
    input_map: s.inputMap,
  }));
/** The columns the block may write, as the catalogue now defines them. */
const columnsOf = (d: SolutionDef) => ({
  description: d.description,
  long_description: d.longDescription ?? null,
  agent_description: d.agentDescription ?? null,
  input_schema: d.inputSchema,
  example_input: d.exampleInput ?? null,
  example_output: d.exampleOutput ?? null,
});

const COLS = ["description", "long_description", "agent_description", "input_schema", "example_input", "example_output"] as const;
const isJson = (col: string) => col.startsWith("example") || col === "input_schema";

/** Production before the block: the old values, on top of the columns that do not change. */
async function production(edit: (db: PGlite) => Promise<unknown> = async () => undefined) {
  const db = await realSchemaDb();
  const insert = async (slug: string, cols: Record<string, unknown>, steps: readonly BundleStep0196[]) => {
    const d = def(slug);
    for (const s of steps) {
      await db.query(
        `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents)
         VALUES ($1, $1, 'd', 'security', '{}', '{}', 5) ON CONFLICT (slug) DO NOTHING`,
        [s.capability_slug],
      );
    }
    const values = COLS.map((c) => (isJson(c) && cols[c] !== null ? JSON.stringify(cols[c]) : cols[c]));
    const { rows } = await db.query<{ id: string }>(
      `INSERT INTO solutions (slug, name, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography,
                              updated_at, ${COLS.join(", ")})
       VALUES ($1, $1, $2, $3, $4, $5, $6, $7, '2026-01-01', $8, $9, $10, $11, $12, $13) RETURNING id`,
      [slug, d.category, d.priceCents, d.componentSumCents, d.valueTier, d.maintenanceLevel, d.geography, ...values],
    );
    for (const s of steps) {
      await db.query(
        `INSERT INTO solution_steps (solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [rows[0].id, s.capability_slug, s.step_order, s.can_parallel, s.parallel_group, JSON.stringify(s.input_map)],
      );
    }
  };
  for (const r of BUNDLE_REPAIRS_0196) await insert(r.slug, { ...columnsOf(def(r.slug)), ...r.from }, r.stepsFrom);
  for (const t of VAT_INPUT_TEXTS_0196) await insert(t.slug, withVatText(t.slug, t.from), stepRows(def(t.slug)));
  // A bundle whose register does return a VAT number keeps the very same old text.
  await insert("kyb-complete-fr", columnsOf(def("kyb-complete-fr")), stepRows(def("kyb-complete-fr")));
  await edit(db);
  const { tx, params } = recordingExecutor(db);
  return { db, params, boot: () => runMigration0196_repairBundleInputs(tx) };
}
function withVatText(slug: string, text: string) {
  const cols = structuredClone(columnsOf(def(slug)));
  (cols.input_schema as { properties: Record<string, { description: string }> }).properties.vat_number.description = text;
  return cols;
}

const snapshot = async (db: PGlite) => ({
  solutions: (await db.query<Record<string, unknown>>(`SELECT * FROM solutions ORDER BY slug`)).rows,
  steps: (await db.query<Record<string, unknown>>(`SELECT * FROM solution_steps ORDER BY solution_id, step_order`)).rows,
});
async function live(db: PGlite, slug: string) {
  const [row] = (await db.query<Record<string, unknown>>(`SELECT * FROM solutions WHERE slug = $1`, [slug])).rows;
  const steps = (
    await db.query<BundleStep0196>(
      `SELECT capability_slug, step_order, can_parallel, parallel_group, input_map
         FROM solution_steps WHERE solution_id = $1 ORDER BY step_order`,
      [row.id],
    )
  ).rows;
  return { row, columns: Object.fromEntries(COLS.map((c) => [c, row[c]])), steps };
}
const changedSteps = (r: BundleRepair0196) =>
  r.stepsTo.filter((s, i) => JSON.stringify(s) !== JSON.stringify(r.stepsFrom[i])).length;
const STEPS_CHANGED = BUNDLE_REPAIRS_0196.reduce((n, r) => n + changedSteps(r), 0);

// Each test builds a PGlite database, which passes the 10 s default on a busy machine.
describe("block 0196 against the real schema", { timeout: 60_000 }, () => {
  it("ends at the catalogue's definition for every bundle it writes, and touches no other row or price", async () => {
    const { db, boot, params } = await production();
    const before = await snapshot(db);
    const r = await boot();
    expect(r.outcome).toBe(
      `${BUNDLE_REPAIRS_0196.length} bundle(s) repaired, ${STEPS_CHANGED} step(s) rewritten; ${VAT_INPUT_TEXTS_0196.length} vat_number text(s) corrected`,
    );
    expect(r.rows_affected).toBe(BUNDLE_REPAIRS_0196.length + STEPS_CHANGED + VAT_INPUT_TEXTS_0196.length);
    for (const slug of [...BUNDLE_REPAIRS_0196, ...VAT_INPUT_TEXTS_0196].map((x) => x.slug)) {
      const now = await live(db, slug);
      expect(now.columns, slug).toEqual(columnsOf(def(slug)));
      expect(now.steps, slug).toEqual(stepRows(def(slug)));
      const old = before.solutions.find((s) => s.slug === slug)!;
      expect(+(now.row.updated_at as Date), slug).toBeGreaterThan(+(old.updated_at as Date));
      // Every other column is as it was: price, component sum, flags, names.
      const rest = (row: Record<string, unknown>) =>
        Object.fromEntries(Object.entries(row).filter(([k]) => k !== "updated_at" && !(COLS as readonly string[]).includes(k)));
      expect(rest(now.row), slug).toEqual(rest(old));
    }
    const after = await snapshot(db);
    const fr = (s: typeof before) => s.solutions.find((x) => x.slug === "kyb-complete-fr");
    expect(fr(after)).toEqual(fr(before));
    // DEC-20260504-A: no Date or Buffer reaches a sql template.
    for (const p of params) expect(typeof p).toBe("string");
  });

  it("a second run changes nothing and says what it left alone", async () => {
    const { db, boot } = await production();
    await boot();
    const before = await snapshot(db);
    const r = await boot();
    expect(r.rows_affected).toBe(0);
    expect(r.outcome).toContain("no change; left alone");
    expect(await snapshot(db)).toEqual(before);
  });

  const ofBundle = (slug: string) => `(SELECT id FROM solutions WHERE slug = '${slug}')`;
  it.each<[string, string, string]>([
    ["a later edit of its text", "repo-health-check", `UPDATE solutions SET description = 'edited' WHERE slug = 'repo-health-check'`],
    ["a cleared text", "api-quality-check", `UPDATE solutions SET long_description = NULL WHERE slug = 'api-quality-check'`],
    ["a later edit of its input schema", "pre-merge-check", `UPDATE solutions SET input_schema = input_schema || '{"x":1}' WHERE slug = 'pre-merge-check'`],
    ["one input map edited since", "pre-merge-check", `UPDATE solution_steps SET input_map = '{"text":"$input.diff"}' WHERE step_order = 2 AND solution_id = ${ofBundle("pre-merge-check")}`],
    ["a step regrouped since", "repo-health-check", `UPDATE solution_steps SET parallel_group = 2 WHERE step_order = 4 AND solution_id = ${ofBundle("repo-health-check")}`],
    ["a step removed since", "invoice-verify-sg", `DELETE FROM solution_steps WHERE step_order = 12 AND solution_id = ${ofBundle("invoice-verify-sg")}`],
  ])("leaves a bundle whole after %s (%s), names it, and still repairs the others", async (_l, slug, edit) => {
    const { db, boot } = await production((d) => d.exec(edit));
    const before = await live(db, slug);
    const r = await boot();
    expect(r.outcome).toContain(`${BUNDLE_REPAIRS_0196.length - 1} bundle(s) repaired`);
    expect(r.outcome).toContain(`left alone (absent, or not as expected): ${slug}`);
    expect(await live(db, slug)).toEqual(before);
    const other = BUNDLE_REPAIRS_0196.find((b) => b.slug !== slug)!.slug;
    expect((await live(db, other)).steps).toEqual(stepRows(def(other)));
  });

  it("keeps a vat_number text that was edited since", async () => {
    const { db, boot } = await production((d) =>
      d.exec(`UPDATE solutions SET input_schema = jsonb_set(input_schema, '{properties,vat_number,description}', '"mine"') WHERE slug = 'kyb-complete-de'`),
    );
    const before = await live(db, "kyb-complete-de");
    const r = await boot();
    expect(r.outcome).toContain("left alone (absent, or not as expected): kyb-complete-de.vat_number");
    expect(await live(db, "kyb-complete-de")).toEqual(before);
  });

  it("does nothing on a database without the bundles", async () => {
    const db = await realSchemaDb();
    const r = await runMigration0196_repairBundleInputs(recordingExecutor(db).tx);
    expect(r.rows_affected).toBe(0);
  });

  it("invoice-process keeps its inputs, and says that the target currency is EUR when left out", async () => {
    const { db, boot } = await production();
    const before = (await live(db, "invoice-process")).row.input_schema as Record<string, any>;
    await boot();
    const after = (await live(db, "invoice-process")).row.input_schema as Record<string, any>;
    expect(before.properties.target_currency).not.toHaveProperty("default");
    expect(after.properties.target_currency).toMatchObject({ type: "string", default: "EUR", description: expect.stringContaining("EUR when left out") });
    expect({ ...after, properties: { ...after.properties, target_currency: null } }).toEqual({ ...before, properties: { ...before.properties, target_currency: null } });
  });

  it("no repair changes which tools a bundle runs or their order", () => {
    const shape = (steps: readonly BundleStep0196[]) => steps.map((s) => [s.step_order, s.capability_slug]);
    for (const r of BUNDLE_REPAIRS_0196) {
      expect(shape(r.stepsTo), r.slug).toEqual(shape(r.stepsFrom));
      // invoice-process gets an input default only; the others were sold with steps that could not work.
      if (r.slug === "invoice-process") {
        expect(changedSteps(r)).toBe(0);
        expect(r.to).not.toEqual(r.from);
      } else expect(changedSteps(r), r.slug).toBeGreaterThan(0);
      expect(Object.keys(r.to)).toEqual(Object.keys(r.from));
    }
  });
});
