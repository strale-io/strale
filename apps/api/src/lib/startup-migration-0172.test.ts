/**
 * Block 0172: data-protection-authority-lookup's stored test suites still ran
 * the input and assertions PR #1207 changed. Real Postgres (PGlite), so the
 * jsonb rewrites run as written; the rows mirror what the generators store
 * (onboard.ts, capability-onboarding.ts, db/seed-tests.ts).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { runMigration0172_dpaTestSuitesRefresh } from "../startup-migrations/blocks/0172-dpa-test-suites-refresh.js";
import { getExecutor } from "../capabilities/index.js";
import "../capabilities/data-protection-authority-lookup.js";
import { runKnownAnswerCheck, type KnownAnswerCheck } from "./known-answer-checks.js";
import { BLOCKS } from "./startup-migrations.js";
import { BLOCK_RUN_POLICY } from "../startup-migrations/run-policy.js";

const SLUG = "data-protection-authority-lookup";
const dialect = new PgDialect();
const OLD_URL = "https://www.imy.se/en/individuals/file-a-complaint/";
const OLD_ADDRESS = "Drottninggatan 29, Plan 5, 104 20 Stockholm, Sweden";

const notNull = (field: string): KnownAnswerCheck => ({ field, operator: "not_null" });
const GENERATED = ["website", "complaint_url", "contact_email", "authority_name"].map(notNull);

interface Seed {
  name: string;
  type: string;
  input: object;
  checks: KnownAnswerCheck[];
  slug?: string;
  baseline?: object;
}

const SEEDS: Seed[] = [
  { name: "dependency", type: "dependency_health", input: { country_code: "US" }, checks: [], baseline: { country_code: "AT" } },
  {
    name: "regression",
    type: "known_answer",
    input: { country_code: "US" },
    checks: [...["country_code", "country_name", "authority_name", "website", "complaint_url", "contact_email"].map(notNull), { field: "country_code", operator: "equals", value: "AT" }],
    baseline: { country_code: "AT" },
  },
  {
    name: "schema-se",
    type: "schema_check",
    input: { country_code: "SE" },
    checks: [
      ...GENERATED,
      { field: "complaint_url", operator: "type", value: "string" },
      { field: "address", operator: "equals", value: OLD_ADDRESS },
    ],
    baseline: { country_code: "SE", complaint_url: OLD_URL, address: OLD_ADDRESS },
  },
  { name: "schema-fr", type: "schema_check", input: { country_code: "FR" }, checks: [notNull("authority_name")], baseline: { country_code: "FR" } },
  { name: "non-eu", type: "edge_case", input: { country_code: "US" }, checks: [] },
  { name: "negative", type: "negative", input: {}, checks: [] },
  { name: "drifted", type: "schema_check", input: { country_code: "US", extra: 1 }, checks: [notNull("authority_name")] },
  { name: "other", slug: "other-capability", type: "dependency_health", input: { country_code: "US" }, checks: GENERATED },
];

async function seeded() {
  const db = new PGlite();
  await db.exec(`CREATE TABLE test_suites (
    test_name text PRIMARY KEY, capability_slug text NOT NULL, test_type text NOT NULL,
    input jsonb NOT NULL, validation_rules jsonb NOT NULL, baseline_output jsonb,
    baseline_captured_at timestamptz, updated_at timestamptz NOT NULL DEFAULT '2026-01-01')`);
  for (const s of SEEDS) {
    await db.query(
      `INSERT INTO test_suites(test_name,capability_slug,test_type,input,validation_rules,baseline_output,baseline_captured_at)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,now())`,
      [s.name, s.slug ?? SLUG, s.type, JSON.stringify(s.input), JSON.stringify({ checks: s.checks }), s.baseline ? JSON.stringify(s.baseline) : null],
    );
  }
  return db;
}

const bound: unknown[] = [];
function executorFor(db: PGlite) {
  return {
    execute: async (q: SQL) => {
      const { sql, params } = dialect.sqlToQuery(q);
      bound.push(...params);
      const res = await db.query(sql, params as unknown[]);
      return Object.assign([...res.rows], { count: res.affectedRows ?? 0 });
    },
  };
}

interface Row {
  test_name: string;
  test_type: string;
  input: Record<string, unknown>;
  validation_rules: { checks: KnownAnswerCheck[] };
  baseline_output: unknown;
}

async function rows(db: PGlite): Promise<Record<string, Row>> {
  const res = await db.query<Row>("SELECT * FROM test_suites");
  return Object.fromEntries(res.rows.map((r) => [r.test_name, r]));
}

/** The suites that must succeed, run against the real executor. */
async function failures(all: Record<string, Row>): Promise<string[]> {
  const out: string[] = [];
  for (const name of ["dependency", "regression", "schema-se", "schema-fr"]) {
    const row = all[name];
    try {
      const { output } = await getExecutor(SLUG)!(row.input);
      for (const check of row.validation_rules.checks) {
        const r = runKnownAnswerCheck(check, output);
        if (!r.passed) out.push(`${name}: ${r.reason}`);
      }
    } catch (err) {
      out.push(`${name}: ${(err as Error).message}`);
    }
  }
  return out;
}

describe("block 0172 — DPA lookup test suites", () => {
  let db: PGlite;
  beforeEach(async () => {
    bound.length = 0;
    db = await seeded();
  });

  it("the stored suites fail before the block and pass after it", async () => {
    expect((await failures(await rows(db))).length).toBeGreaterThan(0);
    await runMigration0172_dpaTestSuitesRefresh(executorFor(db));
    expect(await failures(await rows(db))).toEqual([]);
  });

  it("moves US to SE, drops obsolete checks and stale baselines", async () => {
    const result = await runMigration0172_dpaTestSuitesRefresh(executorFor(db));
    const all = await rows(db);
    expect(all.dependency.input).toEqual({ country_code: "SE" });
    expect(all.dependency.baseline_output).toBeNull();
    expect(all.regression.validation_rules.checks).toEqual(
      ["country_code", "country_name", "authority_name", "website", "contact_email"].map(notNull),
    );
    expect(all["schema-se"].validation_rules.checks).toEqual(["website", "contact_email", "authority_name"].map(notNull));
    expect(all["schema-se"].baseline_output).toBeNull();
    expect(all["schema-fr"].baseline_output).toEqual({ country_code: "FR" });
    expect(result.rows_affected).toBeGreaterThan(0);
    expect(result.outcome).toContain("moved 2 suite input(s)");
    expect(result.outcome).toContain("skipped 2 suite(s) still on US (edge_case=1, schema_check=1)");
  });

  it("leaves the no-match case, a drifted input and other capabilities alone", async () => {
    const before = await rows(db);
    await runMigration0172_dpaTestSuitesRefresh(executorFor(db));
    const after = await rows(db);
    for (const name of ["non-eu", "negative", "drifted", "other", "schema-fr"]) {
      expect(after[name], name).toEqual(before[name]);
    }
  });

  it("writes nothing on a second run, and tolerates rules without a checks array", async () => {
    await db.exec(`UPDATE test_suites SET validation_rules = '{}' WHERE test_name = 'dependency'`);
    await runMigration0172_dpaTestSuitesRefresh(executorFor(db));
    expect((await rows(db)).dependency.validation_rules).toEqual({});
    const second = await runMigration0172_dpaTestSuitesRefresh(executorFor(db));
    expect(second.rows_affected).toBe(0);
  });

  it("is registered, runs once, and binds only strings (DEC-20260504-A)", async () => {
    expect(BLOCKS).toContain(runMigration0172_dpaTestSuitesRefresh);
    expect(BLOCK_RUN_POLICY.runMigration0172_dpaTestSuitesRefresh.policy).toBe("once");
    await runMigration0172_dpaTestSuitesRefresh(executorFor(db));
    expect(bound.length).toBeGreaterThan(0);
    expect(bound.filter((p) => typeof p !== "string")).toEqual([]);
  });
});
