/** The same-day launch job, run whole against the real schema in PGlite (DEC-20270102-B). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { realSchemaDb, realSchemaDdl } from "../test-helpers/real-schema-pglite.js";

let pg: PGlite;
/** Another instance holding the lock. PGlite is one session, so its own lock never refuses. */
let lockTaken = false;
const alerts = vi.hoisted(() => [] as string[]);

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
      async (parts: TemplateStringsArray) =>
        parts[0].includes("pg_try_advisory_lock") ? [{ acquired: !lockTaken }] : [],
      { unsafe: async (text: string, values: unknown[] = []) => (await pg.query(text, values)).rows, end: async () => {} },
    ),
}));
vi.mock("../lib/alert-once.js", () => ({ alertOnce: async (_key: string, _ms: number, a: { subject: string }) => { alerts.push(a.subject); return true; } }));

const { runSameDayLaunchOnce } = await import("./same-day-launch.js");
const { WAITING_WHEN_DECIDED } = await import("../lib/same-day-launch.js");
const { SAME_DAY_ROUNDS } = await import("./test-scheduler.js");

const A = "us-bank-check";
const calls: string[] = [];
let version = "v1";
let callPasses = true;
const run = () => runSameDayLaunchOnce({
  version: () => version,
  call: async (slug) => { calls.push(slug); return { passed: callPasses, reason: callPasses ? null : "HTTP 500", transactionId: null }; },
});

async function add(slug: string, over = ""): Promise<void> {
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, avg_latency_ms, maintenance_class,
                               is_active, visible, lifecycle_state, x402_enabled, x402_method, cost_class, created_at)
     VALUES ($1, 'n', 'd', 'compliance', '{}', '{}', 10, 1000, 'free-stable-api', true, false, 'validating', false, 'GET', 'free_unlimited', '2026-12-25')`, [slug]);
  if (over) await pg.query(`UPDATE capabilities SET ${over} WHERE slug = $1`, [slug]);
  for (const type of ["known_answer", "negative"]) {
    await pg.query(
      `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active, scheduled_testing_eligible)
       VALUES ($1, $2, $2, '{}', '{"checks":[]}', true, true)`, [slug, type]);
  }
  await event(slug, "tool_version", "first_seen", { version: "v1" }, 60 * 24 * 5);
}
const event = (slug: string, type: string, action: string, details: object, minutesAgo: number) =>
  pg.query(`INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details, created_at)
            VALUES ($1, $2, 1, $3, $4, now() - make_interval(mins => $5))`, [type, slug, action, JSON.stringify(details), minutesAgo]);
/** One result of one test, or of both. */
const tested = (slug: string, minutesAgo: number, passed = true, test = "%", reason: string | null = passed ? null : "wrong answer") =>
  pg.query(`INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, failure_reason, executed_at)
            SELECT id, capability_slug, $2, 10, $4, now() - make_interval(mins => $3) FROM test_suites WHERE capability_slug = $1 AND test_type LIKE $5`,
    [slug, passed, minutesAgo, reason, test]);
const green = async (slug: string) => { for (const m of [5, 65, 125]) await tested(slug, m); };
const state = async (slug: string) =>
  (await pg.query(`SELECT visible, x402_enabled, lifecycle_state FROM capabilities WHERE slug = $1`, [slug])).rows[0];
const ON = { visible: true, x402_enabled: true, lifecycle_state: "active" };
/** Everything recorded so far moves back in time. */
const later = async (minutes: number) => {
  await pg.query(`UPDATE health_monitor_events SET created_at = created_at - make_interval(mins => $1)`, [minutes]);
  await pg.query(`UPDATE test_results SET executed_at = executed_at - make_interval(mins => $1)`, [minutes]);
};

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", "postgres://unused.invalid/test");
  await realSchemaDdl();
}, 60_000);
afterAll(() => { vi.unstubAllEnvs(); });
beforeEach(async () => {
  vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true");
  pg = await realSchemaDb();
  calls.length = 0; alerts.length = 0; version = "v1"; callPasses = true; lockTaken = false;
}, 30_000);

describe("same-day launch", { timeout: 60_000 }, () => {
  it("puts a tool on sale after three rounds and one real call, and records both", async () => {
    await add(A); await green(A);
    expect(await run()).toMatchObject({ outcome: "ok", launched: [A] });
    expect(await state(A)).toEqual(ON);
    expect(calls).toEqual([A]);
    await run();
    expect(calls).toEqual([A]);
  });

  it("holds without three passes, without a successful call, and when not armed", async () => {
    await add(A); await tested(A, 5); await tested(A, 65);
    expect((await run()).launched).toEqual([]);
    expect(calls).toEqual([]);
    await tested(A, 125);
    callPasses = false;
    expect((await run()).launched).toEqual([]);
    expect(calls).toEqual([A]);
    callPasses = true;
    await later(61); await tested(A, 1);
    vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "false");
    expect((await run()).outcome).toBe("skipped-not-armed");
    expect(await state(A)).toMatchObject({ visible: false });
  });

  it("starts over when the tool's version changes", async () => {
    await add(A); await green(A);
    version = "v2";
    expect((await run()).launched).toEqual([]);
    expect(calls).toEqual([]);
    await later(200); await green(A);
    expect((await run()).launched).toEqual([A]);
  });

  it("launches all 15 waiting tools in one run, and stops at the brake", async () => {
    for (const slug of WAITING_WHEN_DECIDED) { await add(slug); await green(slug); }
    expect((await run()).launched).toHaveLength(15);
    await pg.query(`UPDATE capabilities SET visible = false, lifecycle_state = 'validating'`);
    await pg.query(`DELETE FROM health_monitor_events WHERE event_type = 'launch_call'`);
    await pg.query(`INSERT INTO health_monitor_events (event_type, tier, action_taken, details)
                    SELECT 'capability_promotion', 1, 'promoted', '{"mode":"enforce","rule":"DEC-20270102-B"}' FROM generate_series(1, 5)`);
    const sixteenth = "japanese-company-data";
    await add(sixteenth, `created_at = '2027-01-05'`); await green(sixteenth);
    expect((await run()).launched).toEqual([]);
    expect(calls).toHaveLength(15);
    await later(25 * 60); await green(sixteenth);
    expect((await run()).launched).toEqual([sixteenth]);
  });

  it.each<[string, string, [string, string] | null]>([
    ["german-company-data", "created_at = '2026-05-01'", null],
    [A, "lifecycle_state = 'active'", null],
    [A, "lifecycle_state = 'active'", ["lifecycle_transition", "Unpublished by admin"]],
    [A, "lifecycle_state = 'suspended'", ["lifecycle_transition", "active → suspended: source blocked us"]],
    [A, "lifecycle_state = 'active'", ["quality_floor", "quarantined"]],
    [A, "deactivation_reason = 'terms'", null],
  ])("never brings back %s with %s and %j", async (slug, over, last) => {
    await add(slug, over); await green(slug);
    if (last) await event(slug, last[0], last[1], { mode: "enforce" }, 1000);
    expect((await run()).launched).toEqual([]);
    expect(calls).toEqual([]);
    expect(await state(slug)).toMatchObject({ visible: false });
  });

  it("takes a tool off after the same test fails twice in a row, tells once, and brings it back", async () => {
    await add(A); await green(A); await run();
    await later(300);
    await tested(A, 130, false, "negative"); await tested(A, 130, true, "known_answer");
    await tested(A, 100, false, "%", "Capability 'x' has exhausted its daily test budget (free_quota). Customer traffic is unaffected.");
    expect((await run()).takenOff).toEqual([]);
    await tested(A, 70, false, "negative");
    expect((await run()).takenOff).toEqual([A]);
    expect(await state(A)).toEqual({ visible: false, x402_enabled: false, lifecycle_state: "active" });
    await run();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain(A);
    await later(400); await green(A);
    expect((await run()).launched).toEqual([A]);
    expect(calls).toEqual([A, A]);
    expect(await state(A)).toEqual(ON);
  });

  it("leaves tools that went on sale another way alone", async () => {
    await add(A, "visible = true, lifecycle_state = 'active'");
    await event(A, "capability_promotion", "promoted", { mode: "enforce" }, 1000);
    await tested(A, 5, false); await tested(A, 65, false);
    expect((await run()).takenOff).toEqual([]);
    expect(await state(A)).toMatchObject({ visible: true });
  });

  it.each([
    ["suspends it", () => pg.query(`UPDATE capabilities SET lifecycle_state = 'suspended'`)],
    ["gives a reason to keep it off", () => pg.query(`UPDATE capabilities SET deactivation_reason = 'terms'`)],
    ["takes it off the marketplace", () => pg.query(`UPDATE capabilities SET marketplace_eligible = false`)],
    ["switches it off", () => pg.query(`UPDATE capabilities SET is_active = false`)],
    ["lists it", () => pg.query(`UPDATE capabilities SET visible = true`)],
    ["changes its price", () => pg.query(`UPDATE capabilities SET price_cents = 20`)],
    ["records a takedown", () => event(A, "lifecycle_transition", "Unpublished by admin", {}, 0)],
  ])("leaves the tool as it is when someone %s during the real call", async (_what, act) => {
    await add(A); await green(A);
    const out = await runSameDayLaunchOnce({ version: () => "v1", call: async () => { await act(); return { passed: true, reason: null, transactionId: null }; } });
    expect(out.launched).toEqual([]);
    expect((await pg.query(`SELECT 1 FROM health_monitor_events WHERE action_taken LIKE 'promoted%'`)).rows).toEqual([]);
  });

  it("does nothing while another instance runs, and writes one launch when two run at once", async () => {
    await add(A); await green(A);
    lockTaken = true;
    expect((await run()).outcome).toBe("skipped-lock-busy");
    lockTaken = false;
    // Without the lock, the conditional write still lets only one of them through.
    const both = await Promise.all([run(), run()]);
    expect(both.flatMap((r) => r.launched)).toEqual([A]);
  });

  it("tests a waiting tool hourly within its quota, and a tool on sale only after a failure", async () => {
    const fast = async () => ((await drizzle(pg).execute(sql`
      SELECT ${SAME_DAY_ROUNDS} AS fast FROM capabilities c JOIN test_suites ts ON ts.capability_slug = c.slug
      WHERE ts.test_type = 'negative'`)).rows[0] as { fast: boolean }).fast;
    await add(A, "cost_class = 'free_quota'");
    expect(await fast()).toBe(true);
    for (const m of [5, 65, 125, 185]) await tested(A, m);
    expect(await fast()).toBe(false);
    await pg.query(`UPDATE capabilities SET cost_class = 'free_unlimited'`);
    expect(await fast()).toBe(true);
    await run();
    expect(await fast()).toBe(false);
    await tested(A, 0, false);
    expect(await fast()).toBe(true);
  });
});
