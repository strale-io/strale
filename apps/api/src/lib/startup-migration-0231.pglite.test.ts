/**
 * Block 0231 against the real schema (drizzle-kit DDL from src/db/schema.ts, in
 * PGlite). Starting from the texts production serves today, one run must leave
 * every bundle reading the same as the source it is written in, and a second
 * run must write nothing.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import {
  ENDING_COPY_CHANGES_0231,
  ENDING_INPUT_CHANGES_0231,
  runMigration0231_narrowWhoisEndingsCopy as run,
  type EndingCopyChange,
} from "../startup-migrations/blocks/0231-narrow-whois-endings-copy.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { STOPPED_ENDINGS } from "./rdap/stopped-endings.js";
import { BLOCKS } from "./startup-migrations.js";

const SOURCE = [...new Map([...buildAllKybSolutions(), ...SOLUTIONS].map((s) => [s.slug, s])).values()];
const NAMED = /not (for )?\.uk, \.us, \.no, \.fr, \.br or \.biz/;

const covers = (c: { slug: string }, slug: string) =>
  c.slug.endsWith("%") ? slug.startsWith(c.slug.slice(0, -1)) : c.slug === slug;
const changesFor = (slug: string) => ENDING_COPY_CHANGES_0231.filter((c) => covers(c, slug));
/** What production serves before the block: today's source with the phrase put back. */
function before(slug: string, column: EndingCopyChange["column"], text: string): string {
  return changesFor(slug).filter((c) => c.column === column).reduce((t, c) => t.replace(c.to, c.from), text);
}

type Schema = { properties: Record<string, { description?: string }> };
const inputsFor = (slug: string) => ENDING_INPUT_CHANGES_0231.filter((c) => covers(c, slug));
/** The same for the descriptions of its inputs. */
function schemaBefore(slug: string, schema: unknown): Schema {
  const copy = structuredClone(schema) as Schema;
  for (const c of inputsFor(slug)) if (copy.properties[c.input]?.description === c.to) copy.properties[c.input]!.description = c.from;
  return copy;
}

describe("block 0231: bundles name the endings whois-lookup does not cover (DEC-20270102-H)", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await realSchemaDb();
  }, 60_000);
  afterAll(async () => { await db?.close(); });

  const rows = async () =>
    (await db.query<{ slug: string; description: string; long_description: string | null; input_schema: Schema }>(
      "SELECT slug, description, long_description, input_schema FROM solutions ORDER BY slug",
    )).rows;

  it("every bundle that runs whois-lookup names them, and the block reaches each one", () => {
    const withStep = SOURCE.filter((s) => s.steps.some((st) => st.capabilitySlug === "whois-lookup"));
    expect(withStep.length).toBeGreaterThan(40);
    for (const s of withStep) {
      expect(`${s.description} ${s.longDescription ?? ""}`, s.slug).toMatch(NAMED);
      expect(changesFor(s.slug).length, s.slug).toBe(1);
    }
  });

  it("the input of KYB Complete and Invoice Verify that takes the domain names them too", () => {
    const bundles = SOURCE.filter((s) => /^(kyb-complete|invoice-verify)-/.test(s.slug));
    expect(bundles.length).toBeGreaterThan(30);
    for (const s of bundles) {
      const step = s.steps.find((st) => st.capabilitySlug === "whois-lookup")!;
      const input = String((step.inputMap as Record<string, string>).domain).replace("$input.", "");
      const said = (s.inputSchema as Schema).properties[input]?.description ?? "";
      for (const ending of STOPPED_ENDINGS) expect(said, s.slug).toMatch(new RegExp(`\\.${ending}\\b`));
      expect(inputsFor(s.slug).map((c) => [c.input, c.to]), s.slug).toEqual([[input, said]]);
    }
  });

  it("no new phrase contains the one it replaces, so a re-run cannot match", () => {
    for (const c of ENDING_COPY_CHANGES_0231) expect(c.to).not.toContain(c.from);
    // An input's description is matched whole.
    for (const c of ENDING_INPUT_CHANGES_0231) expect(c.to).not.toBe(c.from);
  });

  it("brings every bundle to its source text, leaves all other bundles and hand-edited text alone, and writes nothing twice", async () => {
    for (const s of SOURCE) {
      await db.query(
        `INSERT INTO solutions (slug, name, description, long_description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, input_schema, example_input, example_output, updated_at)
         VALUES ($1, $1, $2, $3, 'c', 10, 10, 'verification', 'low', 'global', $4, '{}', '{}', '2026-01-01')`,
        [s.slug, before(s.slug, "description", s.description), s.longDescription == null ? null : before(s.slug, "long_description", s.longDescription), JSON.stringify(schemaBefore(s.slug, s.inputSchema))],
      );
    }
    await db.query(
      `INSERT INTO solutions (slug, name, description, long_description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, input_schema, example_input, example_output)
       VALUES ('kyb-complete-edited', 'x', 'd', 'Written by hand since.', 'c', 10, 10, 'verification', 'low', 'global', '{"properties":{"domain":{"description":"By hand."}}}', '{}', '{}')`,
    );
    const affected = SOURCE.reduce((n, s) => n + changesFor(s.slug).length + inputsFor(s.slug).length, 0);
    expect((await rows()).filter((r) => NAMED.test(`${r.description} ${r.long_description}`) || JSON.stringify(r.input_schema).includes("WHOIS check"))).toEqual([]);

    const { tx } = recordingExecutor(db);
    const first = await run(tx as never);
    expect(first.rows_affected).toBe(affected);
    const after = await rows();
    for (const s of SOURCE) {
      const row = after.find((r) => r.slug === s.slug)!;
      expect(row.description, s.slug).toBe(s.description);
      expect(row.long_description, s.slug).toBe(s.longDescription ?? null);
      expect(row.input_schema, s.slug).toEqual(JSON.parse(JSON.stringify(s.inputSchema)));
    }
    expect(after.find((r) => r.slug === "kyb-complete-edited")).toMatchObject({
      long_description: "Written by hand since.",
      input_schema: { properties: { domain: { description: "By hand." } } },
    });
    const stamps = await db.query("SELECT 1 FROM solutions WHERE updated_at <> '2026-01-01' AND slug <> 'kyb-complete-edited'");
    expect(stamps.rows).toEqual([]);

    const second = await run(tx as never);
    expect(second.rows_affected).toBe(0);
    expect(second.outcome).toMatch(/^no change/);
    expect(await rows()).toEqual(after);
  });

  it("is registered, and runs once", () => {
    expect(BLOCKS).toContain(run);
    expect(BLOCK_RUN_POLICY.runMigration0231_narrowWhoisEndingsCopy?.policy).toBe("once");
  });
});
