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
  runMigration0231_narrowWhoisEndingsCopy as run,
  type EndingCopyChange,
} from "../startup-migrations/blocks/0231-narrow-whois-endings-copy.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { realSchemaDb, recordingExecutor } from "../test-helpers/real-schema-pglite.js";
import { BLOCKS } from "./startup-migrations.js";

const SOURCE = [...new Map([...buildAllKybSolutions(), ...SOLUTIONS].map((s) => [s.slug, s])).values()];
const NAMED = /not (for )?\.uk, \.no, \.fr, \.br or \.biz/;

const covers = (c: EndingCopyChange, slug: string) =>
  c.slug.endsWith("%") ? slug.startsWith(c.slug.slice(0, -1)) : c.slug === slug;
const changesFor = (slug: string) => ENDING_COPY_CHANGES_0231.filter((c) => covers(c, slug));
/** What production serves before the block: today's source with the phrase put back. */
function before(slug: string, column: EndingCopyChange["column"], text: string): string {
  return changesFor(slug).filter((c) => c.column === column).reduce((t, c) => t.replace(c.to, c.from), text);
}

describe("block 0231: bundles name the endings whois-lookup does not cover (DEC-20270102-H)", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = await realSchemaDb();
  }, 60_000);
  afterAll(async () => { await db?.close(); });

  const rows = async () =>
    (await db.query<{ slug: string; description: string; long_description: string | null }>(
      "SELECT slug, description, long_description FROM solutions ORDER BY slug",
    )).rows;

  it("every bundle that runs whois-lookup and says so names them, and the block reaches each of those", () => {
    const withStep = SOURCE.filter((s) =>
      s.steps.some((st) => st.capabilitySlug === "whois-lookup") && /WHOIS/.test(`${s.description} ${s.longDescription ?? ""}`));
    expect(withStep.length).toBeGreaterThan(40);
    for (const s of withStep) {
      expect(`${s.description} ${s.longDescription ?? ""}`, s.slug).toMatch(NAMED);
      expect(changesFor(s.slug).length, s.slug).toBe(1);
    }
  });

  it("no new phrase contains the one it replaces, so a re-run cannot match", () => {
    for (const c of ENDING_COPY_CHANGES_0231) expect(c.to).not.toContain(c.from);
  });

  it("brings every bundle to its source text, leaves all other bundles and hand-edited text alone, and writes nothing twice", async () => {
    for (const s of SOURCE) {
      await db.query(
        `INSERT INTO solutions (slug, name, description, long_description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, input_schema, example_input, example_output, updated_at)
         VALUES ($1, $1, $2, $3, 'c', 10, 10, 'verification', 'low', 'global', '{}', '{}', '{}', '2026-01-01')`,
        [s.slug, before(s.slug, "description", s.description), s.longDescription == null ? null : before(s.slug, "long_description", s.longDescription)],
      );
    }
    await db.query(
      `INSERT INTO solutions (slug, name, description, long_description, category, price_cents, component_sum_cents, value_tier, maintenance_level, geography, input_schema, example_input, example_output)
       VALUES ('kyb-complete-edited', 'x', 'd', 'Written by hand since.', 'c', 10, 10, 'verification', 'low', 'global', '{}', '{}', '{}')`,
    );
    const affected = SOURCE.filter((s) => changesFor(s.slug).length > 0).length;
    expect((await rows()).filter((r) => NAMED.test(`${r.description} ${r.long_description}`))).toEqual([]);

    const { tx } = recordingExecutor(db);
    const first = await run(tx as never);
    expect(first.rows_affected).toBe(affected);
    const after = await rows();
    for (const s of SOURCE) {
      const row = after.find((r) => r.slug === s.slug)!;
      expect(row.description, s.slug).toBe(s.description);
      expect(row.long_description, s.slug).toBe(s.longDescription ?? null);
    }
    expect(after.find((r) => r.slug === "kyb-complete-edited")!.long_description).toBe("Written by hand since.");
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
