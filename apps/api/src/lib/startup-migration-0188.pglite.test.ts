import { afterEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { runMigration0188_frInsolvencyStepUsCopy as run, US_EXAMPLE_SLUGS } from "../startup-migrations/blocks/0188-fr-insolvency-step-us-copy.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";

/**
 * Real Postgres (PGlite). The old texts below are the ones production serves
 * before this block; after it, the database must read the same as the source
 * the bundles are written in, or the two drift apart again.
 */
const VAT = "EU VAT validation via VIES (using the registry's VAT number where the registry publishes one — some registries, e.g. the Austrian Firmenbuch and Slovak RPO, do not — otherwise the optional vat_number input; the step is skipped when neither is available), ";
const OLD: Record<string, { description: string; long?: RegExp | string }> = {
  "kyb-essentials-fr": {
    description: "Quick verification of a French company. Confirms the company exists in the official registry, validates VAT registration (from registry data or a VAT number you provide), screens against international sanctions lists, and checks LEI status.",
    long: `Performs 4 automated checks for French companies: official registry lookup via french-company-data, ${VAT}sanctions screening against OFAC/EU/UN lists, and LEI (Legal Entity Identifier) lookup. Returns structured check results with a disclaimer.`,
  },
  "kyb-essentials-us": {
    description: "Quick verification of a US company. Confirms the company exists in the official registry, screens against international sanctions lists, and checks LEI status.",
    long: "Performs 3 automated checks for US companies: official registry lookup via us-company-data, sanctions screening against OFAC/EU/UN lists, and LEI (Legal Entity Identifier) lookup. Returns structured check results with a disclaimer.",
  },
  "kyb-complete-us": {
    description: "Comprehensive verification of a US company. Full compliance check including registry verification, sanctions screening, PEP screening of a contact person you name, adverse media search, digital presence analysis, and a plain-language risk narrative.",
  },
  "invoice-verify-us": {
    description: "Fraud detection for invoices from US companies. Verifies the invoicing company exists, validates payment details",
  },
  "verify-us-company": {
    description: "Look up any US company using SEC EDGAR data, screen it against international sanctions lists, and scan for adverse media coverage. Filing data, company status, sanctions and media check.",
  },
};
const SOURCE = new Map([...buildAllKybSolutions(), ...SOLUTIONS].map((s) => [s.slug, s]));
const UNTOUCHED = "kyb-essentials-de";

const SCHEMA = `
  CREATE TABLE capabilities (slug text PRIMARY KEY, is_active boolean NOT NULL, visible boolean NOT NULL, lifecycle_state text NOT NULL);
  CREATE TABLE solutions (
    id serial PRIMARY KEY, slug text UNIQUE NOT NULL, description text NOT NULL, long_description text,
    price_cents int NOT NULL DEFAULT 150, component_sum_cents int NOT NULL DEFAULT 120, example_output jsonb
  );
  CREATE TABLE solution_steps (
    id serial PRIMARY KEY, solution_id int NOT NULL, capability_slug text NOT NULL, step_order int NOT NULL,
    can_parallel boolean NOT NULL DEFAULT false, parallel_group int, input_map jsonb NOT NULL
  );
  CREATE UNIQUE INDEX solution_steps_solution_order_unique ON solution_steps(solution_id, step_order);
`;
const FR_STEPS = SOURCE.get("kyb-essentials-fr")!.steps;

const open: PGlite[] = [];
afterEach(async () => { for (const db of open.splice(0)) await db.close(); });

async function database(lifecycle: string | null = "active") {
  const db = new PGlite();
  open.push(db);
  await db.exec(SCHEMA);
  if (lifecycle) await db.query(`INSERT INTO capabilities VALUES ('french-insolvency-check', true, true, $1)`, [lifecycle]);
  for (const [slug, old] of [...Object.entries(OLD), [UNTOUCHED, { description: OLD["kyb-essentials-fr"].description }] as const]) {
    // The long texts of the two larger US bundles: today's source with the two changed phrases put back.
    const long = "long" in old && old.long ? old.long
      : (SOURCE.get(slug)?.longDescription ?? "").replace("SEC filer lookup with filing dates,", slug === "kyb-complete-us" ? "official registry lookup," : "company registry verification,");
    const example = (US_EXAMPLE_SLUGS as readonly string[]).includes(slug) ? { checks: { company_exists: true, sanctions_clear: true } } : null;
    await db.query(`INSERT INTO solutions(slug, description, long_description, example_output) VALUES ($1,$2,$3,$4)`, [slug, old.description, long, example]);
  }
  for (const s of FR_STEPS.filter((x) => x.stepOrder < 5)) {
    await db.query(
      `INSERT INTO solution_steps(solution_id, capability_slug, step_order, can_parallel, parallel_group, input_map) SELECT id, $1, $2, $3, $4, $5 FROM solutions WHERE slug='kyb-essentials-fr'`,
      [s.capabilitySlug, s.stepOrder, s.canParallel, s.parallelGroup, s.inputMap],
    );
  }
  const params: unknown[] = [];
  const dialect = new PgDialect();
  const tx = {
    execute: async (q: SQL) => {
      const built = dialect.sqlToQuery(q);
      params.push(...built.params);
      const res = await db.query(built.sql, built.params as unknown[]);
      return Object.assign([...res.rows], { count: res.affectedRows ?? 0 });
    },
  };
  const all = async () => Object.fromEntries(((await db.query(`SELECT * FROM solutions`)).rows as any[]).map((r) => [r.slug, r]));
  const steps = async () => (await db.query(`SELECT capability_slug, step_order, can_parallel, parallel_group, input_map FROM solution_steps ORDER BY step_order`)).rows as any[];
  return { db, tx: tx as never, params, all, steps };
}
const asRow = (s: (typeof FR_STEPS)[number]) => ({
  capability_slug: s.capabilitySlug, step_order: s.stepOrder, can_parallel: s.canParallel, parallel_group: s.parallelGroup, input_map: s.inputMap,
});

describe("block 0188 against real Postgres", () => {
  it("leaves production reading exactly like the source, at the same price", async () => {
    const { tx, params, all, steps } = await database();
    const before = await all();
    const result = await run(tx);
    // 1 step + 1 French row, 8 US texts, 3 US examples.
    expect(result.rows_affected).toBe(13);
    const after = await all();
    for (const slug of ["kyb-essentials-fr", "kyb-essentials-us", "kyb-complete-us", "verify-us-company"]) {
      expect(after[slug].description, slug).toBe(SOURCE.get(slug)!.description);
    }
    expect(after["invoice-verify-us"].description).toBe(SOURCE.get("invoice-verify-us")!.description.slice(0, after["invoice-verify-us"].description.length));
    for (const slug of ["kyb-essentials-fr", "kyb-essentials-us", "kyb-complete-us", "invoice-verify-us"]) {
      expect(after[slug].long_description, slug).toBe(SOURCE.get(slug)!.longDescription);
      expect(after[slug].long_description, slug).not.toBe(before[slug].long_description);
    }
    for (const slug of US_EXAMPLE_SLUGS) expect(after[slug].example_output).toEqual({ checks: { sec_filer_found: true, sanctions_clear: true } });
    expect(await steps()).toEqual(FR_STEPS.map(asRow));
    expect(after["kyb-essentials-fr"]).toMatchObject({ price_cents: 150, component_sum_cents: 40 });
    expect(SOURCE.get("kyb-essentials-fr")).toMatchObject({ priceCents: 150, componentSumCents: 40 });
    expect(after[UNTOUCHED]).toEqual(before[UNTOUCHED]);
    // DEC-20260504-A: nothing the driver cannot encode.
    expect(params.length).toBeGreaterThan(0);
    expect(params.every((p) => typeof p === "string")).toBe(true);
    // The first database also loads and compiles PGlite, which can pass the default 10 seconds on a busy machine.
  }, 60_000);

  it("a second run writes nothing", async () => {
    const { tx, all, steps } = await database();
    await run(tx);
    const once = [await all(), await steps()];
    expect((await run(tx)).rows_affected).toBe(0);
    expect([await all(), await steps()]).toEqual(once);
  });

  it.each(["quarantined", null])("France waits while the tool cannot run (%s), and the next boot finishes it", async (lifecycle) => {
    const { db, tx, all, steps } = await database(lifecycle);
    const result = await run(tx);
    expect(result.outcome).toMatch(/France deferred/);
    expect(await steps()).toHaveLength(4);
    expect((await all())["kyb-essentials-fr"]).toMatchObject({ description: OLD["kyb-essentials-fr"].description, component_sum_cents: 120 });
    await db.exec(`INSERT INTO capabilities VALUES ('french-insolvency-check', true, true, 'active') ON CONFLICT (slug) DO UPDATE SET lifecycle_state='active'`);
    expect((await run(tx)).rows_affected).toBe(2);
    expect(await steps()).toHaveLength(5);
  });

  it("a run that stopped after the step still gets its text, once", async () => {
    const { db, tx, all } = await database();
    await run(tx);
    await db.query(`UPDATE solutions SET description=$1, long_description=$2, component_sum_cents=120 WHERE slug='kyb-essentials-fr'`,
      [OLD["kyb-essentials-fr"].description, OLD["kyb-essentials-fr"].long]);
    expect((await run(tx)).rows_affected).toBe(1);
    expect((await all())["kyb-essentials-fr"]).toMatchObject({ description: SOURCE.get("kyb-essentials-fr")!.description, component_sum_cents: 40 });
  });

  it("a step taken out on purpose later is not put back", async () => {
    const { db, tx, steps } = await database();
    await run(tx);
    await db.exec(`DELETE FROM solution_steps WHERE capability_slug='french-insolvency-check'`);
    expect((await run(tx)).rows_affected).toBe(0);
    expect(await steps()).toHaveLength(4);
  });
});

describe("US bundles in the source say what SEC data shows", () => {
  it.each(["verify-us-company", "kyb-essentials-us", "kyb-complete-us", "invoice-verify-us"])("%s", (slug) => {
    const s = SOURCE.get(slug)!;
    expect(`${s.description} ${s.longDescription ?? ""}`).not.toMatch(/exists|official registry|registry verification|company status|any US company/);
    expect(JSON.stringify(s.exampleOutput ?? {})).not.toContain("company_exists");
  });
  it("other countries keep the registry wording", () => {
    expect(SOURCE.get(UNTOUCHED)!.description).toContain("Confirms the company exists in the official registry");
  });
});
