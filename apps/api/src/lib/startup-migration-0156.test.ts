import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  COVERAGE_REMOVALS,
  COVERAGE_TEXT_UPDATES,
  runMigration0156_narrowSolutionComplianceCoverage,
} from "../startup-migrations/blocks/0156-narrow-solution-compliance-coverage.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { buildComplianceCoverage } from "../db/seed-solutions.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";

const dialect = new PgDialect();

function recordingTx(counts: number[]) {
  const queries: { sql: string; params: unknown[] }[] = [];
  let i = 0;
  const tx = {
    execute: async (q: SQL) => {
      queries.push(dialect.sqlToQuery(q));
      return { count: counts[i++] ?? 0 };
    },
  } as unknown as MigrationExecutor;
  return { tx, queries };
}

const flat = (s: string) => s.replace(/\s+/g, " ").trim();
const generated = SOLUTIONS.flatMap((s) => buildComplianceCoverage(s));

describe("block 0156: narrow the compliance coverage listed on solutions (2026-12-19)", () => {
  it("runs two statements, each a guarded UPDATE of solutions.compliance_coverage that never writes updated_at", async () => {
    const { tx, queries } = recordingTx([36, 36]);
    const result = await runMigration0156_narrowSolutionComplianceCoverage(tx);
    expect(queries).toHaveLength(2);
    for (const q of queries) {
      expect(flat(q.sql)).toMatch(/UPDATE solutions SET compliance_coverage = /);
      expect(q.sql).not.toContain("updated_at");
      expect(flat(q.sql)).toContain("jsonb_typeof(compliance_coverage) = 'array' AND EXISTS");
      for (const p of q.params) expect(typeof p).toBe("string");
    }
    expect(result.rows_affected).toBe(72);
  });

  it("drops the SOC 2 and Article 14 elements only where both reference and exact text match", async () => {
    const { tx, queries } = recordingTx([0, 0]);
    await runMigration0156_narrowSolutionComplianceCoverage(tx);
    expect(queries[0].params).toEqual(COVERAGE_REMOVALS.flatMap((r) => [r.reference, r.text]));
    expect(COVERAGE_REMOVALS.map((r) => r.reference)).toEqual(["Trust Service Criteria CC7.2 (SOC 2)", "Article 14"]);
    const text = flat(queries[0].sql);
    expect(text).toContain("WHERE r.reference = e ->> 'reference' AND r.text = e ->> 'straleProvides'");
    expect(text).toContain("COALESCE(");
    expect(text).toContain("ORDER BY ord");
  });

  it("rewrites straleProvides only on elements whose text equals a guarded old text, keeping order", async () => {
    const { tx, queries } = recordingTx([0, 0]);
    await runMigration0156_narrowSolutionComplianceCoverage(tx);
    expect(queries[1].params).toEqual(COVERAGE_TEXT_UPDATES.flatMap((u) => [u.from, u.to]));
    const text = flat(queries[1].sql);
    expect(text).toContain("LEFT JOIN v AS v2 ON v2.from_text = e ->> 'straleProvides'");
    expect(text).toContain("CASE WHEN v2.to_text IS NULL THEN e");
    expect(text).toContain("ORDER BY ord");
  });

  it("reports no change when every guard misses (a second run, or text edited since)", async () => {
    const { tx } = recordingTx([0, 0]);
    const result = await runMigration0156_narrowSolutionComplianceCoverage(tx);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/^no change/);
  });

  it("seed-solutions.ts now generates the narrowed coverage, so a re-seed cannot bring the claims back", () => {
    expect(generated.length).toBeGreaterThan(0);
    expect(generated.some((e) => /SOC ?2/i.test(`${e.reference} ${e.straleProvides}`))).toBe(false);
    expect(generated.some((e) => e.reference === "Article 14")).toBe(false);
    for (const r of COVERAGE_REMOVALS) expect(generated.some((e) => e.straleProvides === r.text)).toBe(false);
    for (const u of COVERAGE_TEXT_UPDATES) {
      expect(generated.some((e) => e.straleProvides === u.from)).toBe(false);
      expect(generated.some((e) => e.straleProvides === u.to)).toBe(true);
    }
  });

  it("narrows only: no new text claims per-step timestamps, completeness, every run, or regulator proof", () => {
    for (const u of COVERAGE_TEXT_UPDATES) {
      expect(u.to).not.toBe(u.from);
      for (const w of ["per-step timestamp", "beyond typical", "regulators", "complete", "authoritative", "every data point", "every execution", "every transaction", "fingerprint", "schema validation"]) {
        expect(u.to.toLowerCase()).not.toContain(w);
      }
    }
    for (const e of generated) {
      expect(e.straleProvides.toLowerCase()).not.toMatch(/per-step timestamp|on every (execution|transaction)|complete processing|authoritative source/);
    }
  });

  it("is registered after block 0155 in BLOCKS with run policy once", () => {
    expect(BLOCKS.indexOf(runMigration0156_narrowSolutionComplianceCoverage)).toBeGreaterThan(
      BLOCKS.findIndex((b) => b.name.startsWith("runMigration0155_")),
    );
    expect(BLOCK_RUN_POLICY.runMigration0156_narrowSolutionComplianceCoverage?.policy).toBe("once");
  });
});
