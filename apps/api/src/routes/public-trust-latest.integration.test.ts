/**
 * The public trust badge against a real Postgres: each active suite's newest
 * result, aggregated per capability.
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
let publicTrust: typeof import("./public-trust.js");

describeMaybe("public capability trust against disposable Postgres", () => {
  const mixed = "test-public-trust-mixed";
  const bare = "test-public-trust-bare";
  const off = "test-public-trust-off";
  const slugs = [mixed, bare, off];
  const at = (day: number) => new Date(Date.UTC(2026, 0, day));

  beforeAll(async () => {
    ({ getDb, closeDbPool } = await import("../db/index.js"));
    publicTrust = await import("./public-trust.js");
    const db = getDb();
    await db.delete(testSuites).where(inArray(testSuites.capabilitySlug, slugs));

    const suite = async (slug: string, active: boolean, results: Array<[day: number, passed: boolean]>) => {
      const [{ id }] = await db
        .insert(testSuites)
        .values({ capabilitySlug: slug, testName: `${slug}-suite`, testType: "known_answer", input: {}, validationRules: {}, active })
        .returning({ id: testSuites.id });
      if (results.length > 0) {
        await db.insert(testResults).values(
          results.map(([day, passed]) => ({
            testSuiteId: id,
            capabilitySlug: slug,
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
    await suite(mixed, true, [[2, true]]);
    // No results: not counted.
    await suite(mixed, true, []);
    // Inactive: neither its result nor its later date counts.
    await suite(mixed, false, [[8, false]]);
    await suite(bare, true, []);
    await suite(off, false, [[8, true]]);
  });

  afterAll(async () => {
    await getDb().delete(testSuites).where(inArray(testSuites.capabilitySlug, slugs));
    await closeDbPool();
  });

  it("reports each active suite's newest result", async () => {
    const resp = await publicTrust.publicTrustRoute.request(`/capabilities/batch?slugs=${slugs.join(",")}`);
    const untested = { badge: null, badge_label: null, tested: false, last_tested_at: null, pass_rate: null };
    expect(await resp.json()).toEqual({
      [mixed]: {
        badge: "strale_tested",
        badge_label: "Strale tested",
        tested: true,
        last_tested_at: at(5).toISOString(),
        pass_rate: 67,
      },
      [bare]: untested,
      [off]: untested,
    });
  });

  it("reads about one result per suite, not every stored result", async () => {
    const client = postgres(DATABASE_URL_TEST!, { max: 1 });
    try {
      // Temporary copies hide the real tables by name, so the plan is made for
      // exactly these rows: 500 suites with 100 results each, 50 suites asked for.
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
        const ids = await tx.unsafe(`SELECT id FROM test_suites ORDER BY id LIMIT 50`);
        const query = new PgDialect().sqlToQuery(
          publicTrust.latestSuiteResultsQuery(ids.map((r) => r.id as string)),
        );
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
      expect(rowsRead).toBe(50);
    } finally {
      await client.end();
    }
  }, 60_000);
});
