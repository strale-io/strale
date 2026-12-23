/**
 * free_tier_health's streak query against real Postgres (PGlite): one DNS
 * blip does not page, an outage that lasts does, and it clears on recovery.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";

let pg: PGlite;
const dialect = new PgDialect();
vi.mock("../db/index.js", () => ({
  getDb: () => ({
    execute: async (q: SQL) => {
      const built = dialect.sqlToQuery(q);
      return (await pg.query(built.sql, built.params as unknown[])).rows;
    },
  }),
}));
vi.mock("./health-monitor.js", () => ({ logHealthEvent: vi.fn(async () => {}) }));

const { checkFreeTierHealth } = await import("./meta-monitoring.js");

beforeEach(async () => {
  pg = new PGlite();
  await pg.exec(`
    CREATE TABLE capabilities (slug text, capability_type text, is_free_tier boolean, is_active boolean);
    CREATE TABLE test_suites (id int, active boolean);
    CREATE TABLE test_results (test_suite_id int, capability_slug text, passed boolean, failure_classification text, executed_at timestamptz);
    INSERT INTO capabilities VALUES ('dns-lookup', 'stable_api', true, true);
    INSERT INTO test_suites VALUES (1, true), (2, true), (3, false);
  `);
});
afterEach(async () => {
  await pg.close();
});

/** One result for a suite, `hoursAgo` hours old; null means it passed. */
const result = (suite: number, hoursAgo: number, classification: string | null) =>
  pg.query("INSERT INTO test_results VALUES ($1, 'dns-lookup', $2, $3, NOW() - $4 * INTERVAL '1 hour')", [
    suite, classification === null, classification, hoursAgo,
  ]);

describe("checkFreeTierHealth on stored results", () => {
  it("does not page on one blip, retested or not", async () => {
    await result(1, 30, "upstream_transient");
    expect((await checkFreeTierHealth()).passed).toBe(true);
    await result(1, 6, null);
    expect((await checkFreeTierHealth()).passed).toBe(true);
  });

  it("does not page when one blip hits several suites, or one suite twice within minutes", async () => {
    await result(1, 5, "upstream_transient");
    await result(1, 4.9, "upstream_transient");
    await result(2, 5, "upstream_transient");
    expect((await checkFreeTierHealth()).passed).toBe(true);
  });

  it("pages on an outage that outlasts the retest", async () => {
    await result(1, 50, null);
    await result(1, 26, "upstream_transient");
    await result(1, 2, "upstream_transient");
    const check = await checkFreeTierHealth();
    expect(check.passed).toBe(false);
    expect(check.details).toContain("dns-lookup: 2 external failures");
  });

  it("stops paging once the suite passes again, and ignores a retired suite", async () => {
    for (const suite of [1, 3]) {
      await result(suite, 50, "upstream_transient");
      await result(suite, 26, "upstream_transient");
    }
    await result(1, 2, null);
    expect((await checkFreeTierHealth()).passed).toBe(true);
  });
});
