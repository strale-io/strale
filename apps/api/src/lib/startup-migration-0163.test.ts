import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import {
  OLD_EXAMPLE_FAILURE_REGEX,
  PAID_PREPAID_OPENAPI_SLUGS,
  runMigration0163_descriptionsOneTruth,
} from "../startup-migrations/blocks/0163-descriptions-one-truth.js";
import { EXAMPLE_OUTPUTS_0163 } from "../startup-migrations/data/example-outputs-0163.js";
import type { MigrationExecutor } from "../startup-migrations/types.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";
import { CAPABILITY_OUTPUT_CONTRACTS } from "./capability-output-contracts.js";
// @ts-expect-error plain .mjs helper shared with the CI scripts
import { COST_CLASS_ENUM, exampleFailureHits, invalidCostClass } from "../../scripts/lib/manifest-lint-rules.mjs";
// @ts-expect-error plain .mjs CI script
import { evaluate } from "../../scripts/check-example-outputs.mjs";

const dialect = new PgDialect();
const MANIFESTS = join(__dirname, "..", "..", "..", "..", "manifests");
const manifest = (slug: string) => yaml.load(readFileSync(join(MANIFESTS, `${slug}.yaml`), "utf8")) as Record<string, any>;

function recordingTx(count = 1) {
  const queries: { sql: string; params: unknown[] }[] = [];
  const tx = {
    execute: async (q: SQL) => {
      queries.push(dialect.sqlToQuery(q));
      return { count };
    },
  } as unknown as MigrationExecutor;
  return { tx, queries };
}

describe("block 0163: one truth for descriptions", () => {
  it("is registered, with a run policy", () => {
    expect(BLOCKS).toContain(runMigration0163_descriptionsOneTruth);
    expect(BLOCK_RUN_POLICY.runMigration0163_descriptionsOneTruth).toBeDefined();
  });

  it("every example it writes equals the manifest's example, and reads like a success", () => {
    for (const [slug, ex] of Object.entries(EXAMPLE_OUTPUTS_0163)) {
      expect(manifest(slug).output_schema.example, slug).toEqual(ex);
      expect(exampleFailureHits(ex), slug).toEqual([]);
    }
    expect(Object.keys(EXAMPLE_OUTPUTS_0163)).toHaveLength(9);
  });

  it("only touches slugs whose output_schema no other block owns", () => {
    for (const slug of Object.keys(EXAMPLE_OUTPUTS_0163)) {
      expect(Object.keys(CAPABILITY_OUTPUT_CONTRACTS), slug).not.toContain(slug);
    }
  });

  it("classifies the nine slugs as paid_prepaid in their manifests", () => {
    for (const slug of PAID_PREPAID_OPENAPI_SLUGS) expect(manifest(slug).cost_class, slug).toBe("paid_prepaid");
    expect(PAID_PREPAID_OPENAPI_SLUGS).toHaveLength(9);
  });

  it("runs one guarded classify UPDATE and one guarded example UPDATE per tool, binding strings only", async () => {
    const { tx, queries } = recordingTx(1);
    const res = await runMigration0163_descriptionsOneTruth(tx);
    expect(queries).toHaveLength(1 + 9);
    const classify = queries[0].sql.replace(/\s+/g, " ");
    expect(classify).toContain("SET cost_class = 'paid_prepaid'");
    expect(classify).toContain("AND cost_class IS NULL");
    for (const q of queries.slice(1)) {
      const text = q.sql.replace(/\s+/g, " ");
      expect(text).toContain("jsonb_set(output_schema::jsonb, '{example}'");
      expect(text).toMatch(/\(output_schema::jsonb -> 'example'\)::text ~\* \$\d+/);
      expect(q.params).toContain(OLD_EXAMPLE_FAILURE_REGEX);
    }
    // DEC-20260504-A bind shape: nothing but strings reaches the encoder.
    for (const q of queries) for (const v of q.params) expect(typeof v, "bound value").toBe("string");
    expect(res.rows_affected).toBe(10);
  });

  it("reports nothing changed on a second run", async () => {
    const res = await runMigration0163_descriptionsOneTruth(recordingTx(0).tx);
    expect(res.rows_affected).toBe(0);
  });

  it("the failure regex matches the examples the catalogue used to show, and none of the new ones", () => {
    const rx = new RegExp(OLD_EXAMPLE_FAILURE_REGEX, "i");
    expect(rx.test(JSON.stringify({ explanation: "The provided SQL query 'test' is not a valid SQL statement." }))).toBe(true);
    expect(rx.test(JSON.stringify({ estimated_improvement: "N/A" }))).toBe(true);
    for (const ex of Object.values(EXAMPLE_OUTPUTS_0163)) expect(rx.test(JSON.stringify(ex))).toBe(false);
  });
});

describe("manifest lints (audit #10, #14)", () => {
  it("rejects a cost_class outside the database enum, accepts every real one and an absent one", () => {
    expect(invalidCostClass({ cost_class: "paid_per_call" })).toMatch(/paid_per_call/);
    for (const c of COST_CLASS_ENUM) expect(invalidCostClass({ cost_class: c })).toBeNull();
    expect(invalidCostClass({})).toBeNull();
  });

  it("no manifest in the repository declares an invalid cost_class", () => {
    const bad = readdirSync(MANIFESTS)
      .filter((f) => f.endsWith(".yaml"))
      .map((f) => yaml.load(readFileSync(join(MANIFESTS, f), "utf8")) as Record<string, unknown>)
      .filter((m) => m && invalidCostClass(m));
    expect(bad.map((m) => m.slug)).toEqual([]);
  });

  it("flags the old sql-optimize example, and passes a real one", () => {
    const old = {
      explanation: "The provided SQL query 'test' is not a valid SQL statement.",
      optimized_sql: "Unable to optimize - invalid input provided",
      estimated_improvement: "N/A",
    };
    expect(exampleFailureHits(old).length).toBe(3);
    expect(exampleFailureHits(EXAMPLE_OUTPUTS_0163["sql-optimize"])).toEqual([]);
  });

  it("the CI check fails on a new offender and on a stale allowlist entry", () => {
    const good = { ok: { a: "fine" } };
    expect(evaluate(good, [])).toEqual([]);
    expect(evaluate({ ...good, bad: { m: "is not a valid thing" } }, [])[0]).toMatch(/^bad:/);
    expect(evaluate({ ...good, bad: { m: "is not a valid thing" } }, ["bad"])).toEqual([]);
    expect(evaluate(good, ["ok"])[0]).toMatch(/remove it from the list/);
  });
});
