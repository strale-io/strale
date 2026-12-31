/**
 * The all-capabilities readiness check must give each capability the verdict
 * the single check gives it, without a round of queries per capability.
 */
import { describe, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb } from "../test-helpers/real-schema-pglite.js";

const live = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("../db/index.js", async (original) => ({
  ...(await original<typeof import("../db/index.js")>()),
  getDb: () => live.db,
}));

const { checkAllReadiness, checkReadiness, clearReadinessCache } = await import("./capability-readiness.js");

describe("checkAllReadiness", () => {
  it("matches checkReadiness for every slug without a query round per slug", async () => {
    const pglite = await realSchemaDb();
    // Full, bare, and in between: each dimension differs somewhere.
    const tools: Array<[slug: string, suites: number, active: number, inactive: number, reliability: string | null]> = [
      ["complete", 2, 2, 1, '{"a":"guaranteed"}'],
      ["no-suites", 0, 1, 0, '{"a":"guaranteed"}'],
      ["no-limitations", 1, 0, 2, '{"b":"common"}'],
      ["bare", 0, 0, 0, null],
    ];
    for (const [slug, suites, active, inactive, reliability] of tools) {
      await pglite.query(
        `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema,
                                   output_field_reliability, price_cents, avg_latency_ms, transparency_tag)
         VALUES ($1, 'n', 'd', 'data', $2, $2, $3, 1, $4, $5)`,
        [slug, '{"properties":{"a":{"type":"string"}}}', reliability, slug === "bare" ? null : 5, slug === "bare" ? null : "algorithmic"],
      );
      await pglite.query(
        `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active)
         SELECT $1, 't', 'known_answer', '{}', '{}', n = 1 FROM generate_series(1, $2::int) n`,
        [slug, suites],
      );
      await pglite.query(
        `INSERT INTO capability_limitations (capability_slug, limitation_text, category, active)
         SELECT $1, 't', 'coverage', n <= $2::int FROM generate_series(1, $2::int + $3::int) n`,
        [slug, active, inactive],
      );
    }

    let queries = 0;
    live.db = drizzle(pglite, { logger: { logQuery: () => queries++ } });

    clearReadinessCache();
    const all = await checkAllReadiness();
    expect(queries).toBe(4);
    // All verdicts kept: only the slug list is read again.
    expect([...(await checkAllReadiness()).values()]).toEqual([...all.values()]);
    expect(queries).toBe(5);

    expect([...all.keys()]).toEqual([...all.keys()].sort());
    for (const [slug] of tools) expect(all.has(slug)).toBe(true);
    for (const [slug, check] of all) {
      clearReadinessCache();
      expect(check).toEqual(await checkReadiness(slug));
    }
  }, 30_000);
});
