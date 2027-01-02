/** The same-day launch job, run whole against the real schema in PGlite (DEC-20270102-B). */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import type { LaunchReview } from "../lib/launch-review.js";
import { realSchemaDb, realSchemaDdl } from "../test-helpers/real-schema-pglite.js";

let pg: PGlite;
/** Another instance holding the lock. PGlite is one session, so its own lock never refuses. */
let lockTaken = false;
const alerts = vi.hoisted(() => [] as string[]);
const alerting = vi.hoisted(() => ({ told: new Set<string>(), broken: false }));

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
vi.mock("../lib/alert-once.js", () => ({
  alertOnce: async (key: string, _ms: number, a: { subject: string }) => {
    if (alerting.broken) throw new Error("the alert bus is down");
    if (alerting.told.has(key)) return false;
    alerting.told.add(key);
    alerts.push(a.subject);
    return true;
  },
}));

const { runSameDayLaunchOnce } = await import("./same-day-launch.js");
const { REBUILT_ON, WAITING_WHEN_DECIDED } = await import("../lib/same-day-launch.js");
/** A new tool on a row from February 2026. Here it was rebuilt two days ago, so that this file does not age. */
const OLD_ROW = "hong-kong-company-data";
const DAY = 24 * 60 * 60_000;
const rebuilt = (daysAgo: number) => { REBUILT_ON[OLD_ROW] = new Date(Date.now() - daysAgo * DAY); };
rebuilt(2);
const { SAME_DAY_ROUNDS } = await import("./test-scheduler.js");
const { runCapabilityPromotionOnce } = await import("./capability-promotion.js");
const { cleanupOldTestData } = await import("../lib/data-retention.js");

const A = "us-bank-check";
const calls: string[] = [];
let version = "v1";
let callPasses = true;
let review: LaunchReview = { problem: null, tests: "t1" };
const run = () => runSameDayLaunchOnce({
  version: () => version,
  review: async () => review,
  call: async (slug) => { calls.push(slug); return { passed: callPasses, reason: callPasses ? null : "HTTP 500", transactionId: null }; },
});

async function add(slug: string, over = ""): Promise<void> {
  await pg.query(
    `INSERT INTO capabilities (slug, name, description, category, input_schema, output_schema, price_cents, avg_latency_ms, maintenance_class,
                               is_active, visible, lifecycle_state, x402_enabled, x402_method, cost_class, created_at)
     VALUES ($1, 'n', 'd', 'compliance', '{}', '{}', 10, 1000, 'free-stable-api', true, false, 'validating', false, 'GET', 'free_unlimited', now() - interval '6 days')`, [slug]);
  if (over) await pg.query(`UPDATE capabilities SET ${over} WHERE slug = $1`, [slug]);
  for (const type of ["known_answer", "negative"]) {
    await pg.query(
      `INSERT INTO test_suites (capability_slug, test_name, test_type, input, validation_rules, active, scheduled_testing_eligible)
       VALUES ($1, $2, $2, '{}', '{"checks":[]}', true, true)`, [slug, type]);
  }
  await event(slug, "tool_version", "first_seen", { version: "v1:t1" }, 60 * 24 * 5);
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
const newestEvents = async () =>
  (await pg.query<{ action_taken: string }>(`SELECT action_taken FROM health_monitor_events WHERE event_type IN ('lifecycle_transition', 'capability_promotion') ORDER BY created_at DESC`)).rows.map((r) => r.action_taken);
/** The older daily job, after a green week by its own gates. */
const olderJob = async () => {
  await pg.query(`INSERT INTO test_results (test_suite_id, capability_slug, passed, response_time_ms, executed_at)
                  SELECT s.id, s.capability_slug, true, 10, now() - make_interval(days => d, hours => h)
                  FROM test_suites s, generate_series(0, 6) d, generate_series(1, 3) h`);
  return runCapabilityPromotionOnce();
};
/** Half a year passes, the real purge runs, and then the tool passes everything again. */
const halfAYearLater = async (slug = A) => {
  await later(181 * 24 * 60);
  await pg.query(`UPDATE capabilities SET created_at = created_at - interval '181 days'`);
  rebuilt(183);
  await cleanupOldTestData();
  await run();
  await later(200); await green(slug);
  return run();
};
const fastTests = async () => ((await drizzle(pg).execute(sql`
  SELECT bool_and(${SAME_DAY_ROUNDS}) AS fast FROM capabilities c JOIN test_suites ts ON ts.capability_slug = c.slug`)).rows[0] as { fast: boolean }).fast;
/** What us-bank-check's test stores when our name lookup is down. */
const NO_ANSWER = "Execution error: Upstream unavailable: FDIC BankFind: network error (ENOTFOUND); retry shortly.";

beforeAll(async () => {
  vi.stubEnv("DATABASE_URL", "postgres://unused.invalid/test");
  await realSchemaDdl();
}, 60_000);
afterAll(() => { vi.unstubAllEnvs(); });
beforeEach(async () => {
  vi.stubEnv("CAPABILITY_PROMOTION_ENFORCE", "true");
  pg = await realSchemaDb();
  calls.length = 0; alerts.length = 0; version = "v1"; review = { problem: null, tests: "t1" }; callPasses = true; lockTaken = false;
  alerting.told.clear(); alerting.broken = false; rebuilt(2);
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

  it("holds a tool whose stored tests are not the reviewed ones, without calling it", async () => {
    await add(A); await green(A);
    review = { problem: "its stored known answers are not the reviewed ones", tests: "t1" };
    expect(await run()).toMatchObject({ launched: [], held: [{ slug: A, reason: review.problem }] });
    expect(calls).toEqual([]);
  });

  it("starts over when a stored question or expected answer changes", async () => {
    await add(A); await green(A);
    review = { problem: null, tests: "t2" };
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
    await add(sixteenth, `created_at = now()`); await green(sixteenth);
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
    await tested(A, 125, false, "negative");
    expect((await run()).takenOff).toEqual([]);
    await tested(A, 70, false, "negative");
    alerting.broken = true;
    expect((await run()).takenOff).toEqual([A]);
    alerting.broken = false;
    expect(await state(A)).toEqual({ visible: false, x402_enabled: false, lifecycle_state: "active" });
    await run();
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain(A);
    await later(400); await green(A);
    expect((await run()).launched).toEqual([A]);
    expect(calls).toEqual([A, A]);
    expect(await state(A)).toEqual(ON);
  });

  it("never brings back a tool a person took off after this rule did, once that record is purged", async () => {
    await add(A); await green(A); await run();
    await later(300);
    await tested(A, 130, false); await tested(A, 70, false);
    expect((await run()).takenOff).toEqual([A]);
    await later(10);
    await event(A, "lifecycle_transition", "Unpublished by admin", {}, 0);
    calls.length = 0;
    const out = await halfAYearLater();
    expect(await newestEvents()).toEqual(["taken_off_failed_tests", "promoted_with_x402"]);
    expect(out.launched).toEqual([]);
    expect(calls).toEqual([]);
    expect((await olderJob()).promoted).toEqual([]);
    expect(await state(A)).toMatchObject({ visible: false });
  });

  it.each([
    ["unpublished by a person before it was ever on sale", ["Unpublished by admin"]],
    ["suspended and restored to testing", ["validating → suspended: source blocked us", "suspended → validating: restored by admin"]],
  ])("never brings back a waiting tool %s, once that record is purged", async (_what, actions) => {
    await add(A);
    for (const [i, action] of actions.entries()) await event(A, "lifecycle_transition", action, {}, 10 - i);
    const out = await halfAYearLater();
    expect(await newestEvents()).toEqual([]);
    expect(out.launched).toEqual([]);
    expect(calls).toEqual([]);
    expect((await olderJob()).promoted).toEqual([]);
    expect(await state(A)).toMatchObject({ visible: false });
  });

  it("launches a new tool on a row from February 2026, and tests it hourly until then", async () => {
    await add(OLD_ROW, "created_at = '2026-02-26'");
    expect(await fastTests()).toBe(true);
    await green(OLD_ROW);
    expect((await run()).launched).toEqual([OLD_ROW]);
    expect(await state(OLD_ROW)).toEqual(ON);
  });

  it.each([["after it was rebuilt", 0], ["the day before", 3]])("never brings back a new tool on an old row that a person took down %s", async (_when, days) => {
    await add(OLD_ROW, "created_at = '2026-02-26'");
    await event(OLD_ROW, "lifecycle_transition", "Unpublished: removed from catalog", {}, days * 24 * 60);
    await green(OLD_ROW);
    expect(await fastTests()).toBe(false);
    expect((await run()).held).toEqual([{ slug: OLD_ROW, reason: expect.stringContaining("Unpublished: removed") }]);
    const out = await halfAYearLater(OLD_ROW);
    expect(await newestEvents()).toEqual([]);
    expect(out.held).toEqual([{ slug: OLD_ROW, reason: expect.stringContaining("a person must list it") }]);
    expect(calls).toEqual([]);
    expect((await olderJob()).promoted).toEqual([]);
    expect(await state(OLD_ROW)).toMatchObject({ visible: false });
  });

  it("says why a new tool that waited too long is held, and says nothing of older tools", async () => {
    await add(A, "created_at = now() - interval '171 days'"); await green(A);
    await add("german-company-data", "created_at = '2026-05-01'"); await green("german-company-data");
    expect((await run()).held).toEqual([{ slug: A, reason: expect.stringContaining("a person must list it") }]);
  });

  it("takes off every tool that gives wrong answers, however many at once", async () => {
    for (const slug of WAITING_WHEN_DECIDED) { await add(slug); await green(slug); }
    await run(); await later(300);
    for (const slug of WAITING_WHEN_DECIDED) for (const m of [130, 70]) await tested(slug, m, false, "known_answer", "status: expected 'active', got 'timeout'");
    expect((await run()).takenOff).toHaveLength(15);
    expect((await pg.query(`SELECT 1 FROM health_monitor_events WHERE event_type = 'launch_hold'`)).rows).toEqual([]);
  });

  it("reads an 'unknown' status as no answer only when the answer says that its lookup failed", async () => {
    const twice = async () => {
      for (const slug of WAITING_WHEN_DECIDED) for (const m of [130, 70]) await tested(slug, m, false, "known_answer", "status: expected 'active', got 'unknown'");
    };
    for (const slug of WAITING_WHEN_DECIDED) { await add(slug); await green(slug); }
    await run(); await later(300);
    await twice();
    await pg.query(`UPDATE test_results SET actual_output = '{"status":"unknown","tier_2_status":"upstream_unavailable"}' WHERE NOT passed`);
    expect((await run()).takenOff).toEqual([]);
    expect((await pg.query(`SELECT 1 FROM health_monitor_events WHERE event_type = 'launch_hold'`)).rows).toHaveLength(1);
    await later(300);
    await twice();
    expect((await run()).takenOff).toHaveLength(15);
  });

  it("takes off only the tools with two wrong answers while most get no answer", async () => {
    const [wrong, once, ...rest] = WAITING_WHEN_DECIDED;
    for (const slug of WAITING_WHEN_DECIDED) { await add(slug); await green(slug); }
    await run(); await later(300);
    for (const m of [130, 70]) {
      await tested(wrong, m, false, "known_answer");
      await tested(once, m, false, "known_answer", m === 130 ? "wrong answer" : NO_ANSWER);
      for (const slug of rest) await tested(slug, m, false, "known_answer", NO_ANSWER);
    }
    expect((await run()).takenOff).toEqual([wrong]);
    expect((await pg.query(`SELECT 1 FROM health_monitor_events WHERE event_type = 'launch_hold'`)).rows).toHaveLength(1);
    // A wrong answer from before the hold still counts; the failures without an answer do not.
    await later(60);
    await tested(once, 5, false, "known_answer");
    await tested(rest[0], 5, false, "known_answer");
    expect((await run()).takenOff).toEqual([once]);
  });

  it("takes nothing off while most tools fail together, tells once, and still takes off one that keeps failing", async () => {
    const slugs = WAITING_WHEN_DECIDED;
    for (const slug of slugs) { await add(slug); await green(slug); }
    expect((await run()).launched).toHaveLength(15);
    await later(300);
    for (const slug of slugs) for (const m of [130, 70]) await tested(slug, m, false, "known_answer", NO_ANSWER);
    expect((await run()).takenOff).toEqual([]);
    expect((await run()).takenOff).toEqual([]);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toContain("fail their tests together");
    expect((await pg.query(`SELECT 1 FROM health_monitor_events WHERE event_type = 'launch_hold'`)).rows).toHaveLength(1);
    // The outage is over, and one tool really is broken.
    await later(130);
    for (const slug of slugs) for (const m of [70, 10]) await tested(slug, m, slug !== A, "known_answer");
    expect((await run()).takenOff).toEqual([A]);
    expect(alerts).toHaveLength(2);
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
    ["changes its stored tests", () => { review = { problem: null, tests: "t2" }; }],
    ["breaks its stored tests", () => { review = { problem: "its stored known answers are not the reviewed ones", tests: "t1" }; }],
  ])("leaves the tool as it is when someone %s during the real call", async (_what, act) => {
    await add(A); await green(A);
    const out = await runSameDayLaunchOnce({ version: () => "v1", review: async () => review, call: async () => { await act(); return { passed: true, reason: null, transactionId: null }; } });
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
    await pg.query(`UPDATE capabilities SET visible = false`);
    await event(A, "capability_promotion", "taken_off_failed_tests", { mode: "enforce" }, 0);
    expect(await fast()).toBe(true);
    await later(1);
    await event(A, "lifecycle_transition", "Unpublished by admin", {}, 0);
    expect(await fast()).toBe(false);
  });

  it("does not test a tool hourly that a person took off before it was ever on sale, or that waits too long", async () => {
    const fast = async () => ((await drizzle(pg).execute(sql`
      SELECT bool_or(${SAME_DAY_ROUNDS}) AS fast FROM capabilities c JOIN test_suites ts ON ts.capability_slug = c.slug`)).rows[0] as { fast: boolean }).fast;
    await add(A);
    expect(await fast()).toBe(true);
    await event(A, "lifecycle_transition", "validating → probation: passed", {}, 2);
    expect(await fast()).toBe(true);
    await event(A, "lifecycle_transition", "Unpublished by admin", {}, 1);
    expect(await fast()).toBe(false);
    await pg.query(`DELETE FROM health_monitor_events WHERE event_type = 'lifecycle_transition'`);
    await pg.query(`UPDATE capabilities SET created_at = now() - interval '171 days'`);
    expect(await fast()).toBe(false);
  });
});
