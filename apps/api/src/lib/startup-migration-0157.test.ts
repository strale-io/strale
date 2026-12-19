import { describe, expect, it } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  TEST_SOLUTION_SLUG,
  runMigration0157_delistTestSolution,
} from "../startup-migrations/blocks/0157-delist-test-solution.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { isInternalArtifact } from "../routes/a2a.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";

const dialect = new PgDialect();
function recordingTx(count: number) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const tx = {
    execute: async (q: SQL) => {
      queries.push(dialect.sqlToQuery(q));
      return { count };
    },
  } as unknown as MigrationExecutor;
  return { tx, queries };
}
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

describe("block 0157: delist the scaffolding solution test-solution-delete-me (2026-12-19)", () => {
  it("runs one UPDATE of solutions.is_active only, guarded on slug, name, description, active and no steps", async () => {
    const { tx, queries } = recordingTx(1);
    const result = await runMigration0157_delistTestSolution(tx);
    expect(queries).toHaveLength(1);
    const text = flat(queries[0].sql);
    expect(text).toMatch(/^UPDATE solutions SET is_active = false WHERE slug = \$1 AND name = \$2 AND description = \$3 AND is_active = true AND NOT EXISTS \(SELECT 1 FROM solution_steps st WHERE st\.solution_id = solutions\.id\)$/);
    expect(text).not.toContain("updated_at");
    expect(queries[0].params).toEqual([TEST_SOLUTION_SLUG, "Test", "Test"]);
    for (const p of queries[0].params) expect(typeof p).toBe("string");
    expect(result.rows_affected).toBe(1);
    expect(result.outcome).toBe("test solution delisted");
  });

  it("targets only a slug the agent card already treats as scaffolding", () => {
    expect(isInternalArtifact(TEST_SOLUTION_SLUG)).toBe(true);
  });

  it("reports no change when the guard misses (a second run, or the row changed)", async () => {
    const { tx } = recordingTx(0);
    const result = await runMigration0157_delistTestSolution(tx);
    expect(result.rows_affected).toBe(0);
    expect(result.outcome).toMatch(/^no change/);
  });

  it("is registered after block 0156 in BLOCKS with run policy once", () => {
    expect(BLOCKS.indexOf(runMigration0157_delistTestSolution)).toBeGreaterThan(
      BLOCKS.findIndex((b) => b.name.startsWith("runMigration0156_")),
    );
    expect(BLOCK_RUN_POLICY.runMigration0157_delistTestSolution?.policy).toBe("once");
  });
});
