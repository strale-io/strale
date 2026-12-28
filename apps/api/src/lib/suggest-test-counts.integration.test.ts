/**
 * The catalogue's test counts against a real Postgres: each active suite's
 * newest result, grouped by the slug recorded on that result.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { useTestDatabase } from "../test-support/integration-db.js";
import { testResults, testSuites } from "../db/schema.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

let getDb: typeof import("../db/index.js")["getDb"];
let closeDbPool: typeof import("../db/index.js")["closeDbPool"];
let suiteTestCountsQuery: typeof import("./suggest.js")["suiteTestCountsQuery"];

describeMaybe("catalogue test counts against disposable Postgres", () => {
  const mixed = "test-suggest-counts-mixed";
  const single = "test-suggest-counts-single";
  const bare = "test-suggest-counts-bare";
  const off = "test-suggest-counts-off";
  // Not asked for: stands in for a result recorded under another slug.
  const other = "test-suggest-counts-other";
  const slugs = [mixed, single, bare, off];
  const at = (day: number) => new Date(Date.UTC(2026, 0, day));

  beforeAll(async () => {
    ({ getDb, closeDbPool } = await import("../db/index.js"));
    ({ suiteTestCountsQuery } = await import("./suggest.js"));
    const db = getDb();
    await db.delete(testSuites).where(inArray(testSuites.capabilitySlug, [...slugs, other]));

    const suite = async (
      slug: string,
      active: boolean,
      results: Array<[day: number, passed: boolean, recordedAs?: string]>,
    ) => {
      const [{ id }] = await db
        .insert(testSuites)
        .values({ capabilitySlug: slug, testName: `${slug}-suite`, testType: "known_answer", input: {}, validationRules: {}, active })
        .returning({ id: testSuites.id });
      if (results.length > 0) {
        await db.insert(testResults).values(
          results.map(([day, passed, recordedAs]) => ({
            testSuiteId: id,
            capabilitySlug: recordedAs ?? slug,
            passed,
            responseTimeMs: 1,
            executedAt: at(day),
          })),
        );
      }
    };
    // Newest passes, older ones failed.
    await suite(mixed, true, [[1, false], [3, true], [2, false]]);
    // Newest fails, older one passed.
    await suite(mixed, true, [[5, false], [4, true]]);
    // Newest is recorded under a slug that was not asked for: the one before counts.
    await suite(mixed, true, [[2, true], [9, false, other]]);
    // A suite of another capability whose result is recorded under `single`.
    await suite(other, true, [[6, true, single]]);
    await suite(bare, true, []);
    await suite(off, false, [[8, true]]);
  });

  afterAll(async () => {
    await getDb().delete(testSuites).where(inArray(testSuites.capabilitySlug, [...slugs, other]));
    await closeDbPool();
  });

  it("counts each active suite's newest result under the slug it was recorded as", async () => {
    const result: any = await getDb().execute(suiteTestCountsQuery(slugs));
    const rows = (Array.isArray(result) ? result : result.rows)
      .map((r: any) => [r.capability_slug, r.passed, r.total, new Date(r.last_tested_at).toISOString()])
      .sort();
    expect(rows).toEqual([
      [mixed, 2, 3, at(5).toISOString()],
      [single, 1, 1, at(6).toISOString()],
    ]);
  });

  it("reads about one result per suite, not the whole table", async () => {
    const query = new PgDialect().sqlToQuery(suiteTestCountsQuery(["plan-slug"]));
    const client = postgres(DATABASE_URL_TEST!, { max: 1 });
    try {
      // Temporary copies hide the real tables by name, so the plan is made for
      // exactly these rows: 500 suites with 100 results each.
      const explained = await client.begin(async (tx) => {
        await tx.unsafe(`CREATE TEMP TABLE test_suites (LIKE public.test_suites INCLUDING DEFAULTS INCLUDING INDEXES) ON COMMIT DROP`);
        await tx.unsafe(`CREATE TEMP TABLE test_results (LIKE public.test_results INCLUDING DEFAULTS INCLUDING INDEXES) ON COMMIT DROP`);
        await tx.unsafe(`
          INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules)
          SELECT 'plan-slug', 'plan-' || n, 'known_answer', '{}', '{}' FROM generate_series(1, 500) AS n`);
        await tx.unsafe(`
          INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, executed_at)
          SELECT s.id, s.capability_slug, true, 1, now() - n * interval '1 hour'
            FROM test_suites s, generate_series(1, 100) AS n`);
        await tx.unsafe(`ANALYZE test_suites`);
        await tx.unsafe(`ANALYZE test_results`);
        return tx.unsafe(`EXPLAIN (ANALYZE, FORMAT JSON) ${query.sql}`, query.params as string[]);
      });

      const scans: any[] = [];
      const walk = (node: any) => {
        if (node["Relation Name"] === "test_results") scans.push(node);
        (node.Plans ?? []).forEach(walk);
      };
      walk((explained as any)[0]["QUERY PLAN"][0].Plan);

      const rowsRead = scans.reduce(
        (sum, n) => sum + (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0)) * n["Actual Loops"],
        0,
      );
      expect(scans.map((n) => n["Index Name"])).toEqual(["test_results_test_suite_id_executed_at_idx"]);
      expect(rowsRead).toBe(500);
    } finally {
      await client.end();
    }
  }, 60_000);
});
