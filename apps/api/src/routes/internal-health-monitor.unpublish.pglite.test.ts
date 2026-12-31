/**
 * A person's unpublish of a tool that is already hidden has to be on record.
 *
 * The route answered already_hidden and wrote nothing. A tool the quality floor
 * had hidden therefore still read as a floor quarantine, and the promotion job
 * could put it back on sale after a person had said to take it down.
 *
 * The real route, the real promotion job and query, the real schema in PGlite.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb, realSchemaDdl } from "../test-helpers/real-schema-pglite.js";

const SECRET = vi.hoisted(() => (process.env.ADMIN_SECRET = "test-admin-secret-0123456789abcdef0123456789"));

/** A fresh database per test. */
let pg: PGlite;

/** PGlite reports affectedRows where postgres.js, which the job reads, reports count. */
type Queryable = { query: (text: string, ...rest: unknown[]) => Promise<{ affectedRows?: number }> };
const counting = <T extends object>(client: T): T =>
  new Proxy(client, {
    get(target, key) {
      if (key === "query") {
        return async (text: string, ...rest: unknown[]) => {
          const res = await (target as unknown as Queryable).query(text, ...rest);
          return Object.assign(res, { count: res.affectedRows ?? 0 });
        };
      }
      if (key === "transaction") {
        return (fn: (tx: object) => Promise<unknown>) => (target as unknown as PGlite).transaction((tx) => fn(counting(tx)));
      }
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

vi.mock("../db/index.js", () => ({ getDb: () => drizzle(counting(pg)) }));
vi.mock("postgres", () => ({
  default: () =>
    Object.assign(
      async (parts: TemplateStringsArray, ...values: unknown[]) =>
        (await pg.query(parts.reduce((text, part, i) => text + "$" + i + part), values)).rows,
      { unsafe: async (text: string) => (await pg.query(text)).rows, end: async () => {} },
    ),
}));

const { internalHealthMonitorRoute } = await import("./internal-health-monitor.js");
const { runCapabilityPromotionOnce } = await import("../jobs/capability-promotion.js");

/** Any tool with a permitted source-terms record. */
const SLUG = "us-medical-device-check";

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", "postgres://unused.invalid/test");
  vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true");
  await realSchemaDdl();
}, 60_000);
afterAll(() => {
  vi.unstubAllEnvs();
});

beforeEach(async () => {
  pg = await realSchemaDb();
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, avg_latency_ms,
                               maintenance_class, is_active, visible, lifecycle_state, x402_enabled)
     VALUES ($1, 'n', 'd', 'compliance', '{}', '{}', 10, 1000, 'free-stable-api', true, false, 'active', false)`,
    [SLUG],
  );
  for (const type of ["known_answer", "schema_check", "negative", "edge_case", "dependency_health"]) {
    await pg.query(
      `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active)
       VALUES ($1, $2, $2, '{}', '{"checks":[]}', true)`,
      [SLUG, type],
    );
  }
  // A green week by the job's own gates: two passes of each suite a day, for six days.
  await pg.query(
    `INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, executed_at)
     SELECT s.id, s.capability_slug, true, 10, now() - make_interval(days => d, hours => h)
     FROM test_suites s, generate_series(0, 5) d, generate_series(1, 2) h`,
  );
}, 30_000);

/** The quality floor hid the tool ten days ago, so the whole green week is after it. */
const quarantinedByFloor = () =>
  pg.query(
    `INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, created_at)
     VALUES ('quality_floor', $1, 2, 'quarantined', '{"mode":"enforce"}', now() - interval '10 days')`,
    [SLUG],
  );

const post = async (action: "publish" | "unpublish") => {
  const res = await internalHealthMonitorRoute.request(`/capabilities/${SLUG}/${action}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${SECRET}` },
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
};
const records = async () =>
  (await pg.query<{ action_taken: string; details: Record<string, unknown>; human_override: boolean }>(
    `SELECT action_taken, details, human_override FROM health_monitor_events
     WHERE capability_slug = $1 AND event_type = 'lifecycle_transition' ORDER BY created_at`,
    [SLUG],
  )).rows;
const visible = async () =>
  (await pg.query<{ visible: boolean }>(`SELECT visible FROM capabilities WHERE slug = $1`, [SLUG])).rows[0]!.visible;
/** Moves what has happened so far back in time, so the order never rests on one clock tick. */
const later = () => pg.query(`UPDATE health_monitor_events SET created_at = created_at - interval '1 hour'`);

describe("unpublish of a tool that is already hidden", { timeout: 30_000 }, () => {
  it("control: the job relists a tool the floor hid once its green week is met", async () => {
    await quarantinedByFloor();
    expect(await runCapabilityPromotionOnce()).toMatchObject({ outcome: "ok", promoted: [SLUG], flagged: [] });
    expect(await visible()).toBe(true);
  });

  it("holds the tool off sale after a person unpublishes it", async () => {
    await quarantinedByFloor();
    const answer = await post("unpublish");
    expect(answer).toMatchObject({ status: 200, body: { slug: SLUG, already_hidden: true } });
    expect(await runCapabilityPromotionOnce()).toMatchObject({ outcome: "ok", promoted: [], flagged: [SLUG] });
    expect(await visible()).toBe(false);
    expect(await records()).toEqual([
      {
        action_taken: "Unpublished: removed from catalog (lifecycle_state remains 'active')",
        details: { action: "unpublish", triggered_by: "admin", already_hidden: true },
        human_override: true,
      },
    ]);
  });

  it("records a repeat too, so the record is as recent as the last unpublish", async () => {
    await quarantinedByFloor();
    await post("unpublish");
    await later();
    expect((await post("unpublish")).body).toMatchObject({ already_hidden: true });
    expect(await records()).toHaveLength(2);
    expect(await runCapabilityPromotionOnce()).toMatchObject({ promoted: [], flagged: [SLUG] });
  });

  it("can be published afterwards, and unpublished again", async () => {
    await quarantinedByFloor();
    await post("unpublish");
    await later();
    expect((await post("publish")).body).toMatchObject({ published: true });
    expect(await visible()).toBe(true);
    await later();
    expect((await post("unpublish")).body).toMatchObject({ unpublished: true });
    expect(await visible()).toBe(false);
    expect(await runCapabilityPromotionOnce()).toMatchObject({ promoted: [], flagged: [SLUG] });
  });
});
