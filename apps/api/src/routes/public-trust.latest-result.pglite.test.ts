/**
 * The public trust badges need one result per suite: the newest. This pins the
 * answer, and that finding it does not read the suite's older results, on the
 * real schema.
 */
import { describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";

const live = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", async (original) => ({
  ...(await original<typeof import("../db/index.js")>()),
  getDb: () => live.db,
}));

const { publicTrustRoute } = await import("./public-trust.js");

const HISTORY = 500;

/** A suite whose older results all say the opposite of its newest one. */
async function suite(db: PGlite, slug: string, newest: boolean | null) {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules)
     VALUES ($1, 't', 'known_answer', '{}', '{}') RETURNING id`,
    [slug],
  );
  if (newest === null) return;
  await db.query(
    `INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, executed_at)
     SELECT $1, $2, CASE WHEN n = 1 THEN $3::boolean ELSE NOT $3::boolean END, 10,
            timestamptz '2026-12-01T00:00:00Z' - n * interval '1 hour'
     FROM generate_series(1, $4::int) n`,
    [rows[0].id, slug, newest, HISTORY],
  );
}

type Plan = { [key: string]: unknown; "Plans"?: Plan[] };

/** Rows of test_results the plan's scans touched. */
function historyRowsRead(plan: Plan): number {
  const own = plan["Relation Name"] === "test_results"
    ? ((plan["Actual Rows"] as number) + ((plan["Rows Removed by Filter"] as number) ?? 0)) *
      (plan["Actual Loops"] as number)
    : 0;
  return own + (plan.Plans ?? []).reduce((sum, p) => sum + historyRowsRead(p), 0);
}

describe("latest result per suite", () => {
  it("answers from each suite's newest result without reading its history", async () => {
    const pglite = await realSchemaDb();
    await suite(pglite, "a-tool", true);
    await suite(pglite, "a-tool", false);
    await suite(pglite, "a-tool", null);
    await suite(pglite, "b-tool", true);
    await suite(pglite, "never-run", null);
    await pglite.exec("ANALYZE");

    const queries: Array<{ text: string; params: unknown[] }> = [];
    live.db = drizzle(pglite, {
      logger: { logQuery: (text, params) => queries.push({ text, params }) },
    });

    const res = await publicTrustRoute.request("/capabilities/batch?slugs=a-tool,b-tool,never-run");
    const body = (await res.json()) as Record<string, { pass_rate: number | null; last_tested_at: string | null }>;
    expect(body["a-tool"]).toMatchObject({ pass_rate: 50, last_tested_at: "2026-11-30T23:00:00.000Z" });
    expect(body["b-tool"]).toMatchObject({ pass_rate: 100, last_tested_at: "2026-11-30T23:00:00.000Z" });
    expect(body["never-run"].pass_rate).toBeNull();

    const latest = queries.find((q) => q.text.includes("test_results"))!;
    const explained = await pglite.query<{ "QUERY PLAN": Array<{ Plan: Plan }> }>(
      `EXPLAIN (ANALYZE, FORMAT JSON) ${latest.text}`,
      latest.params,
    );
    // Three suites have results: one row each.
    expect(historyRowsRead(explained.rows[0]["QUERY PLAN"][0].Plan)).toBeLessThanOrEqual(3);
  });
});
