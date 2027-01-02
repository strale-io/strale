/**
 * The promotion job, run whole against the real schema in PGlite, with
 * lifecycle events written by the real transitionCapability.
 *
 * 2026-12-23: every tool passed by validate-capability.ts --apply gets the
 * event "validating → probation: ...". The job read that as a takedown and
 * flagged the tool for a human instead of listing it after its green week.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb, realSchemaDdl } from "../test-helpers/real-schema-pglite.js";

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

const { runCapabilityPromotionOnce } = await import("./capability-promotion.js");
const { transitionCapability } = await import("../lib/lifecycle.js");

/** Any tool with a permitted source-terms record that DEC-20270102-B does not cover. */
const SLUG = "japanese-company-data";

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
                               maintenance_class, is_active, visible, lifecycle_state, x402_enabled, created_at)
     VALUES ($1, 'n', 'd', 'compliance', '{}', '{}', 10, 1000, 'free-stable-api', true, false, 'validating', false, '2026-09-01')`,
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

const state = async () =>
  (await pg.query(`SELECT visible, lifecycle_state FROM capabilities WHERE slug = $1`, [SLUG])).rows[0];
const lifecycleEvents = async () =>
  (await pg.query<{ action_taken: string }>(
    `SELECT action_taken FROM health_monitor_events WHERE event_type = 'lifecycle_transition' ORDER BY created_at`,
  )).rows.map((r) => r.action_taken);
/** Moves what has happened so far back in time, so the order never rests on one clock tick. */
const later = (age = "1 hour") =>
  pg.query(`UPDATE health_monitor_events SET created_at = created_at - $1::interval`, [age]);
/** The call validate-capability.ts --apply makes for a tool that passes. */
const validated = () => transitionCapability(SLUG, "probation", "All Gate 1 checks passed", "validation");
const listed = () =>
  pg.query(`UPDATE capabilities SET visible = true, lifecycle_state = 'active' WHERE slug = $1`, [SLUG]);

describe("promotion job and the moves before a first listing", { timeout: 30_000 }, () => {
  it("lists a tool that validate-capability moved to probation, once its green week is met", async () => {
    await validated();
    expect(await lifecycleEvents()).toEqual(["validating → probation: All Gate 1 checks passed"]);
    expect(await runCapabilityPromotionOnce()).toMatchObject({ outcome: "ok", promoted: [SLUG], flagged: [], raced: [] });
    expect(await state()).toEqual({ visible: true, lifecycle_state: "active" });
  });

  it("leaves a new tool to the same-day rule, which also asks for a real call", async () => {
    await pg.query(`UPDATE capabilities SET created_at = '2027-01-02' WHERE slug = $1`, [SLUG]);
    expect(await runCapabilityPromotionOnce()).toMatchObject({ outcome: "ok", promoted: [], flagged: [] });
    expect(await state()).toEqual({ visible: false, lifecycle_state: "validating" });
  });

  it("lists a tool that was sent back to draft and validated again", async () => {
    await transitionCapability(SLUG, "draft", "Gate 1 failed: schema", "validation");
    await later();
    await transitionCapability(SLUG, "validating", "suites reseeded: active → later");
    await later();
    await validated();
    expect(await runCapabilityPromotionOnce()).toMatchObject({ promoted: [SLUG], flagged: [] });
  });

  it.each<[string, () => Promise<unknown>]>([
    [
      "suspended while on sale, then put back to validating",
      async () => {
        await listed();
        await transitionCapability(SLUG, "suspended", "source blocked us");
        await later();
        await transitionCapability(SLUG, "validating", "trying again");
      },
    ],
    [
      "taken from sale straight back to validating",
      async () => {
        await listed();
        await transitionCapability(SLUG, "validating", "pulled for rework");
      },
    ],
    [
      "unpublished by hand",
      () =>
        pg.query(
          `INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
           VALUES ('lifecycle_transition', $1, 1, 'Unpublished by admin', '{}')`,
          [SLUG],
        ),
    ],
  ])("still flags a tool that was %s, also after it is validated again", async (_label, takedown) => {
    await takedown();
    await later();
    await validated();
    expect(await runCapabilityPromotionOnce()).toMatchObject({ outcome: "ok", promoted: [], flagged: [SLUG] });
    expect(await state()).toEqual({ visible: false, lifecycle_state: "probation" });
  });

  it("still counts only results after a quality-floor quarantine, also when the tool is validated again", async () => {
    await pg.query(
      `INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
       VALUES ('quality_floor', $1, 2, 'quarantined', '{"mode":"enforce"}')`,
      [SLUG],
    );
    await later("1 day");
    await validated();
    expect(await runCapabilityPromotionOnce()).toMatchObject({ outcome: "ok", promoted: [], flagged: [], raced: [] });
    expect(await state()).toEqual({ visible: false, lifecycle_state: "probation" });
  });
});
