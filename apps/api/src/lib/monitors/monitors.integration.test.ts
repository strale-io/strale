/**
 * Paid recurring monitors against a real Postgres (DEC-20261220-B layer 2).
 *
 * Every run goes through the real POST /v1/do wallet path, so these assert the
 * money invariants on the wallet itself, not on a mock:
 *
 *  - a successful run debits the tool price once; a failed run debits nothing;
 *  - a run that would pass the monthly cap is skipped, the monitor pauses, and
 *    nothing is debited;
 *  - two ticks racing the same due slot, or a restart that re-reads an old
 *    `next_run_at`, produce one run and one debit;
 *  - paused and deleted monitors never run;
 *  - a run a crash left `dispatching` is settled from the ledger, never re-sent;
 *  - no Date or Buffer reaches a sql`` bind on any write this feature makes
 *    (DEC-20260504-A, the PR #43 encoder incident).
 *
 * Runs in the integration-db CI lane (DATABASE_URL_TEST); skipped elsewhere.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ATTEMPTS } from "../jobs/callbacks.js";
import { and, eq, inArray, SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../auth.js";
import {
  apiKeys, capabilities, failedRequests, monitorRuns, monitors, transactions, users, walletReservations, walletTransactions, wallets,
} from "../../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "monitors-integration-secret-at-least-32-chars";
  process.env.ADMIN_SECRET ??= "monitors-integration-admin-secret-at-least-32";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_monitors_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_monitors_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

/** Makes the real /v1/do route throw after the charge is captured. */
const failAfterCapture = vi.hoisted(() => ({ on: false }));
vi.mock("../receipt/settle.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../receipt/settle.js")>();
  return {
    ...actual,
    settleExecutionReceipt: async (...args: Parameters<typeof actual.settleExecutionReceipt>) => {
      if (failAfterCapture.on) throw new Error("receipt store down after capture");
      return actual.settleExecutionReceipt(...args);
    },
  };
});

const PRICE = 7;

describeMaybe("paid monitors — real wallet path", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let runner: typeof import("./runner.js");
  let app: Awaited<typeof import("../../app.js")>["app"];
  const slug = `mon-probe-${randomUUID().slice(0, 8)}`;
  const failSlug = `mon-fail-${randomUUID().slice(0, 8)}`;
  const batchSlug = `mon-batch-${randomUUID().slice(0, 8)}`;
  let batchResults: Array<{ keyword: string; found: boolean; position: number | null; url: string | null }> = [];
  /** What the probe tool reports; tests flip it to make a watched field change. */
  let probeStatus = "up";
  let probeCalls = 0;

  // Launched unless a test says otherwise: the seeded accounts are customers.
  const setSwitch = (value: string | undefined) => {
    if (value === undefined) delete process.env.STRALE_MONITORS_ENABLED;
    else process.env.STRALE_MONITORS_ENABLED = value;
  };
  beforeEach(() => setSwitch("true"));

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 10 });
    db = drizzle(client);
    const { registerCapability } = await import("../../capabilities/index.js");
    registerCapability(slug, async () => {
      probeCalls++;
      return {
        output: { status: probeStatus, status_code: probeStatus === "up" ? 200 : 503 },
        provenance: { source: "monitor-test", fetched_at: new Date().toISOString() },
      };
    });
    registerCapability(failSlug, async () => {
      throw new Error("upstream unavailable");
    });
    registerCapability(batchSlug, async () => ({
      output: { results: batchResults },
      provenance: { source: "monitor-test", fetched_at: new Date().toISOString() },
    }));
    const config = await import("./config.js");
    config._registerMonitorableForTests(batchSlug, config.monitorableTool("keyword-rank-batch")!);
    const watch = { minIntervalSeconds: 3600, watch: (o: Record<string, unknown>) => ({ status: o.status ?? null }) };
    config._registerMonitorableForTests(slug, watch);
    config._registerMonitorableForTests(failSlug, watch);
    for (const s of [slug, failSlug, batchSlug]) {
      await db.insert(capabilities).values({
        slug: s,
        name: `Monitor probe ${s}`,
        description: "Seeded by the paid monitors integration test.",
        category: "monitoring",
        inputSchema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
        outputSchema: { type: "object", properties: { status: { type: "string" } } },
        priceCents: PRICE,
        isActive: true,
        isFreeTier: false,
        avgLatencyMs: 50,
        lifecycleState: "active",
        visible: true,
      });
    }
    runner = await import("./runner.js");
    ({ app } = await import("../../app.js"));
  }, 120_000);

  const seededUsers: string[] = [];

  /**
   * The lane's suites share one database, and some check whole tables (the
   * receipt suite: no other account's transaction carries a receipt), so this
   * one removes the accounts it made and everything booked on them. The
   * append-only capability_invocations rows stay, as every suite's do.
   */
  afterAll(async () => {
    setSwitch(undefined);
    const own = await db.select({ id: wallets.id }).from(wallets).where(inArray(wallets.userId, seededUsers));
    await db.delete(monitorRuns).where(inArray(monitorRuns.userId, seededUsers));
    await db.delete(monitors).where(inArray(monitors.userId, seededUsers));
    await db.delete(walletReservations).where(inArray(walletReservations.userId, seededUsers));
    await db.delete(transactions).where(inArray(transactions.userId, seededUsers));
    await db.delete(walletTransactions).where(inArray(walletTransactions.walletId, own.map((w) => w.id)));
    await db.delete(wallets).where(inArray(wallets.userId, seededUsers));
    await db.delete(failedRequests).where(inArray(failedRequests.userId, seededUsers));
    await db.delete(apiKeys).where(inArray(apiKeys.userId, seededUsers));
    await db.delete(users).where(inArray(users.id, seededUsers));
    await db.delete(capabilities).where(inArray(capabilities.slug, [slug, failSlug, batchSlug]));
    await client.end();
  });

  async function seedUser(balance: number, domain = "example.test") {
    const userId = randomUUID();
    seededUsers.push(userId);
    const apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(users).values({
      id: userId,
      email: `monitors-${userId}@${domain}`,
      apiKeyHash: hashApiKey(apiKey),
      keyPrefix: getKeyPrefix(apiKey),
    });
    await db.insert(wallets).values({ userId, balanceCents: balance });
    return { userId, apiKey };
  }

  async function seedMonitor(userId: string, opts: { cap?: number; status?: string; tool?: string; interval?: number } = {}) {
    const [m] = await db
      .insert(monitors)
      .values({
        userId,
        capabilitySlug: opts.tool ?? slug,
        inputs: { url: "https://example.test" },
        intervalSeconds: opts.interval ?? 3600,
        maxPriceCents: PRICE,
        monthlyCapCents: opts.cap ?? 1000,
        status: opts.status ?? "active",
        nextRunAt: new Date(Date.now() - 1000),
      })
      .returning();
    return m!;
  }

  async function balance(userId: string) {
    const [w] = await db.select({ b: wallets.balanceCents }).from(wallets).where(eq(wallets.userId, userId));
    return w!.b;
  }
  async function runsOf(monitorId: string) {
    return db.select().from(monitorRuns).where(eq(monitorRuns.monitorId, monitorId));
  }
  async function monitorRow(id: string) {
    const [m] = await db.select().from(monitors).where(eq(monitors.id, id));
    return m!;
  }
  async function makeDue(id: string) {
    await client`UPDATE monitors SET next_run_at = now() - interval '1 second' WHERE id = ${id}`;
  }
  /** Only this test's monitors are due, so a tick touches nothing else. */
  async function tick() {
    return runner.runMonitorTick({ alertFetch: async () => new Response(null, { status: 204 }) });
  }

  it("bills a successful run once, at the tool price, through the normal call path", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    await tick();

    const runs = await runsOf(m.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.state).toBe("completed");
    expect(runs[0]!.billedCents).toBe(PRICE);
    expect(await balance(userId)).toBe(100 - PRICE);

    const txns = await db.select().from(transactions).where(eq(transactions.userId, userId));
    expect(txns).toHaveLength(1);
    expect(txns[0]!.status).toBe("completed");
    expect(txns[0]!.idempotencyKey).toBe(runs[0]!.idempotencyKey);
    expect(runs[0]!.transactionId).toBe(txns[0]!.id);

    const after = await monitorRow(m.id);
    expect(after.status).toBe("active");
    expect(after.nextRunAt.getTime()).toBeGreaterThan(Date.now());
    expect(after.lastSnapshot).toEqual({ status: "up" });
  }, 60_000);

  it("does not bill a failed run and keeps the monitor running", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId, { tool: failSlug });
    await tick();

    const runs = await runsOf(m.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]!.state).toBe("failed");
    expect(runs[0]!.billedCents).toBe(0);
    expect(await balance(userId)).toBe(100);
    expect((await monitorRow(m.id)).status).toBe("active");
  }, 60_000);

  it("skips the run and pauses the monitor when the run would pass the monthly cap, with no debit", async () => {
    const { userId } = await seedUser(100);
    // Room for exactly one run this month.
    const m = await seedMonitor(userId, { cap: PRICE + 3 });
    await tick();
    expect(await balance(userId)).toBe(100 - PRICE);

    await makeDue(m.id);
    const callsBefore = probeCalls;
    await tick();

    const runs = (await runsOf(m.id)).sort((a, b) => a.scheduledFor.getTime() - b.scheduledFor.getTime());
    expect(runs).toHaveLength(2);
    expect(runs[1]!.state).toBe("skipped");
    expect(runs[1]!.outcome).toBe("monthly_cap_reached");
    expect(runs[1]!.billedCents).toBe(0);
    expect(probeCalls).toBe(callsBefore); // the tool was never called
    expect(await balance(userId)).toBe(100 - PRICE);
    const after = await monitorRow(m.id);
    expect(after.status).toBe("paused");
    expect(after.pauseReason).toBe("monthly_cap_reached");
  }, 60_000);

  it("charges once when two ticks race for the same due slot", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    await Promise.all([tick(), tick(), tick()]);

    expect(await runsOf(m.id)).toHaveLength(1);
    expect(await balance(userId)).toBe(100 - PRICE);
    const txns = await db.select().from(transactions).where(eq(transactions.userId, userId));
    expect(txns).toHaveLength(1);
  }, 60_000);

  it("does not charge again when a restart re-reads a slot that already ran", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    await tick();
    const [first] = await runsOf(m.id);

    // A stale replica or a restore puts next_run_at back on the slot that ran.
    await client`UPDATE monitors SET next_run_at = ${first!.scheduledFor.toISOString()}::timestamptz WHERE id = ${m.id}`;
    const summary = await tick();

    expect(summary.duplicates).toBeGreaterThanOrEqual(1);
    expect(await runsOf(m.id)).toHaveLength(1);
    expect(await balance(userId)).toBe(100 - PRICE);
  }, 60_000);

  it("spreads one account's due monitors over ticks instead of tripping its rate limit", async () => {
    const { userId } = await seedUser(1000);
    const ms = [];
    for (let i = 0; i < runner.MAX_RUNS_PER_USER_PER_TICK + 2; i++) ms.push(await seedMonitor(userId));
    const first = await tick();
    expect(first.claimed).toBe(runner.MAX_RUNS_PER_USER_PER_TICK);
    await tick();
    const runs = (await Promise.all(ms.map((m) => runsOf(m.id)))).flat();
    expect(runs).toHaveLength(ms.length);
    expect(runs.every((r) => r.state === "completed")).toBe(true);
    expect(await balance(userId)).toBe(1000 - ms.length * PRICE);
  }, 60_000);

  it("never runs a paused or deleted monitor", async () => {
    const { userId } = await seedUser(100);
    const paused = await seedMonitor(userId, { status: "paused" });
    const deleted = await seedMonitor(userId, { status: "deleted" });
    await tick();

    expect(await runsOf(paused.id)).toHaveLength(0);
    expect(await runsOf(deleted.id)).toHaveLength(0);
    expect(await balance(userId)).toBe(100);
  }, 60_000);

  it("drops a claimed run, uncharged, when the monitor is paused before it is sent", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    const claim = await runner.claimNextDueRun();
    expect(claim.kind).toBe("claimed");
    await client`UPDATE monitors SET status = 'paused' WHERE id = ${m.id}`;
    if (claim.kind === "claimed") await runner.executeClaimedRun(claim.run);

    const [run] = await runsOf(m.id);
    expect(run!.state).toBe("skipped");
    expect(run!.outcome).toBe("monitor_not_active");
    expect(await balance(userId)).toBe(100);
  }, 60_000);

  it("pauses on insufficient balance without charging", async () => {
    const { userId } = await seedUser(PRICE - 1);
    const m = await seedMonitor(userId);
    await tick();

    const [run] = await runsOf(m.id);
    expect(run!.state).toBe("skipped");
    expect(run!.outcome).toBe("insufficient_balance");
    expect(await balance(userId)).toBe(PRICE - 1);
    const after = await monitorRow(m.id);
    expect(after.status).toBe("paused");
    expect(after.pauseReason).toBe("insufficient_balance");
  }, 60_000);

  it("records which watched field changed and queues one signed alert", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    await client`UPDATE monitors SET webhook_url = 'https://hooks.example.test/strale' WHERE id = ${m.id}`;
    probeStatus = "up";
    await tick();
    await makeDue(m.id);
    probeStatus = "down";
    const sent: Array<{ url: string; body: string; headers: Record<string, string> }> = [];
    try {
      await runner.runMonitorTick({
        alertFetch: async (url, init) => {
          sent.push({ url, body: String(init.body), headers: init.headers as Record<string, string> });
          return new Response(null, { status: 204 });
        },
      });
    } finally {
      probeStatus = "up";
    }

    const runs = (await runsOf(m.id)).sort((a, b) => a.scheduledFor.getTime() - b.scheduledFor.getTime());
    expect(runs[0]!.changedFields).toEqual([]); // first run is the baseline
    // Two slots inside one second are still two calls with two keys (a key
    // in whole seconds replayed the first run's result here).
    expect(runs[1]!.idempotencyKey).not.toBe(runs[0]!.idempotencyKey);
    expect(runs[1]!.transactionId).not.toBe(runs[0]!.transactionId);
    expect(await balance(userId)).toBe(100 - 2 * PRICE);
    expect(runs[1]!.changedFields).toEqual(["status"]);
    expect(runs[1]!.alertState).toBe("delivered");
    expect(sent).toHaveLength(1);
    const body = JSON.parse(sent[0]!.body);
    expect(body).toMatchObject({ event: "monitor.changed", monitor_id: m.id, changed_fields: ["status"] });
    expect(sent[0]!.body).not.toContain("down"); // no watched value or output in the alert
    expect(sent[0]!.headers["Strale-Signature"]).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
  }, 60_000);

  it("settles a crashed run from the ledger and never re-sends it", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    // A crash after the claim: the run is dispatching and no call was made.
    await client`
      INSERT INTO monitor_runs (monitor_id, user_id, scheduled_for, idempotency_key, state, reserved_cents, created_at)
      VALUES (${m.id}, ${userId}, now() - interval '2 hours', ${"monitor:" + m.id + ":1"}, 'dispatching', ${PRICE},
              now() - interval '1 hour')
    `;
    await client`UPDATE monitors SET next_run_at = now() + interval '1 hour' WHERE id = ${m.id}`;
    const callsBefore = probeCalls;
    await runner.recoverStaleRuns();

    const [run] = await runsOf(m.id);
    expect(run!.state).toBe("skipped");
    expect(run!.outcome).toBe("abandoned");
    expect(run!.reservedCents).toBe(0);
    expect(probeCalls).toBe(callsBefore);
    expect(await balance(userId)).toBe(100);
  }, 60_000);

  it("counts a run still in flight against the monthly cap", async () => {
    const { userId } = await seedUser(100);
    // Room for one run, and one is already dispatching this month.
    const m = await seedMonitor(userId, { cap: PRICE });
    await client`
      INSERT INTO monitor_runs (monitor_id, user_id, scheduled_for, idempotency_key, state, reserved_cents)
      VALUES (${m.id}, ${userId}, (date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') + interval '1 second', ${"monitor:" + m.id + ":inflight"},
              'dispatching', ${PRICE})
    `;
    const callsBefore = probeCalls;
    await tick();

    const runs = (await runsOf(m.id)).filter((r) => r.state !== "dispatching");
    expect(runs).toHaveLength(1);
    expect(runs[0]!.outcome).toBe("monthly_cap_reached");
    expect(probeCalls).toBe(callsBefore);
    expect(await balance(userId)).toBe(100);
    expect((await monitorRow(m.id)).status).toBe("paused");
  }, 60_000);

  it("does not count a run from the last second of the month before against the monthly cap", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId, { cap: PRICE });
    // The month of the due slot, not of now: they differ in the first second of a month.
    await client`
      INSERT INTO monitor_runs (monitor_id, user_id, scheduled_for, idempotency_key, state, outcome, billed_cents, finished_at)
      SELECT id, user_id, (date_trunc('month', next_run_at AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - interval '1 second', ${"monitor:" + m.id + ":before"},
             'completed', 'ok', ${PRICE}, now()
      FROM monitors WHERE id = ${m.id}
    `;
    await tick();

    const runs = (await runsOf(m.id)).filter((r) => !r.idempotencyKey.endsWith(":before"));
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ outcome: "ok", billedCents: PRICE });
    expect(await balance(userId)).toBe(100 - PRICE);
    expect((await monitorRow(m.id)).status).toBe("active");
  }, 60_000);

  it("records the run's cost on its transaction, as a customer's call does", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    await tick();
    const [run] = await runsOf(m.id);
    expect(run!.state).toBe("completed");
    const [txn] = await db
      .select({ costCents: transactions.costCents, costBreakdown: transactions.costBreakdown })
      .from(transactions)
      .where(eq(transactions.id, run!.transactionId!));
    expect(JSON.stringify(txn!.costBreakdown ?? {})).not.toContain("cost_context_missing");
    // The scope was open: the breakdown is the scope's own (the test tool has
    // no vendor price on record, so cost_cents itself may stay unknown).
    expect(txn!.costBreakdown).toMatchObject({ currency: "EUR" });
  }, 60_000);

  it("hands a route that throws back to the runner instead of answering 500", async () => {
    const { Hono } = await import("hono");
    const { dispatchApp } = await import("./dispatch.js");
    const throwing = new Hono<import("../../types.js").AppEnv>();
    throwing.post("/do", () => {
      throw new Error("failed after capture");
    });
    const { userId } = await seedUser(0);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    const app = dispatchApp(user as never, null, throwing);
    await expect(app.request("http://localhost/v1/do", { method: "POST", body: "{}" })).rejects.toThrow("failed after capture");
  });

  it("reads the call's answer bounded, and throws on one it cannot read instead of reading it as unbilled", async () => {
    const { readDispatchBody } = await import("./dispatch.js");
    const { MAX_FETCHED_API_RESPONSE_BYTES } = await import("../resource-limits.js");
    expect(await readDispatchBody(new Response(JSON.stringify({ result: { status: "completed" } })))).toEqual({ result: { status: "completed" } });
    const huge = JSON.stringify({ pad: "x".repeat(MAX_FETCHED_API_RESPONSE_BYTES + 1) });
    await expect(readDispatchBody(new Response(huge, { status: 200 }))).rejects.toThrow(/unreadable \/v1\/do answer \(HTTP 200\)/);
    await expect(readDispatchBody(new Response("not json", { status: 200 }))).rejects.toThrow(/unreadable/);
  });

  it("settles a run whose call threw after capture from the ledger, billed once", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    failAfterCapture.on = true;
    try {
      await tick();
    } finally {
      failAfterCapture.on = false;
    }
    let [run] = await runsOf(m.id);
    // The charge was captured, so the run is not recorded as failed and unbilled.
    expect(run!.state).toBe("dispatching");
    expect(run!.reservedCents).toBe(PRICE);
    expect(await balance(userId)).toBe(100 - PRICE);

    await client`UPDATE monitor_runs SET created_at = now() - interval '1 hour' WHERE id = ${run!.id}`;
    await runner.recoverStaleRuns();
    [run] = await runsOf(m.id);
    expect(run!.state).toBe("completed");
    expect(run!.outcome).toBe("ok_recovered");
    expect(run!.billedCents).toBe(PRICE);
    expect(run!.reservedCents).toBe(0);
    expect(await balance(userId)).toBe(100 - PRICE);
    const txns = await db.select().from(transactions).where(eq(transactions.userId, userId));
    expect(txns).toHaveLength(1);
    expect(run!.transactionId).toBe(txns[0]!.id);
  }, 60_000);

  it("compares a keyword batch per keyword after a round trip through the database", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId, { tool: batchSlug });
    const row = (keyword: string, position: number) => ({ keyword, found: true, position, url: `https://a.test/${keyword}` });
    const changes: unknown[] = [];
    for (const results of [
      [row("zebra", 1), row("b", 2), row("aa", 3)],
      [row("aa", 3), row("zebra", 1), row("b", 2)], // the same answer in another order
      [row("aa", 3), row("zebra", 2), row("b", 1)], // two keywords trade places
    ]) {
      batchResults = results;
      await makeDue(m.id);
      await tick();
      const runs = (await runsOf(m.id)).sort((a, b) => a.scheduledFor.getTime() - b.scheduledFor.getTime());
      changes.push(runs.at(-1)!.changedFields);
    }
    expect(changes).toEqual([[], [], ["position"]]);
  }, 60_000);

  describe("internal mode", () => {
    it("runs, bills and alerts only the listed accounts, whatever address the others have", async () => {
      const own = await seedUser(100);
      const customer = await seedUser(100, "example.com"); // an address the internal-account rule matches
      const ownMonitor = await seedMonitor(own.userId);
      const customerMonitor = await seedMonitor(customer.userId);
      const hook = `https://hooks.example.test/${randomUUID()}`;
      await client`UPDATE monitors SET webhook_url = ${hook} WHERE id = ${customerMonitor.id}`;
      await client`
        INSERT INTO monitor_runs (monitor_id, user_id, scheduled_for, idempotency_key, state, alert_event, alert_state, alert_next_attempt_at)
        VALUES (${customerMonitor.id}, ${customer.userId}, now() - interval '1 day', ${"monitor:" + customerMonitor.id + ":old"},
                'completed', 'monitor.changed', 'pending', now() - interval '1 day')`;
      setSwitch(`internal:${own.userId}`);
      const called: string[] = [];
      await runner.runMonitorTick({ alertFetch: async (u) => { called.push(u); return new Response(null, { status: 204 }); } });

      expect(await balance(own.userId)).toBe(100 - PRICE);
      expect(await runsOf(ownMonitor.id)).toHaveLength(1);
      expect(await balance(customer.userId)).toBe(100);
      const left = await runsOf(customerMonitor.id);
      expect(left).toHaveLength(1); // the alert row above, and no run
      expect(left[0]!.alertState).toBe("pending");
      expect(called).not.toContain(hook);
      expect((await monitorRow(customerMonitor.id)).status).toBe("active");

      // Rolled back, or a list that does not parse: nobody's.
      for (const value of [undefined, "internal", `internal:${own.userId},x`]) {
        await makeDue(ownMonitor.id);
        setSwitch(value);
        await runner.runMonitorTick({ alertFetch: async (u) => { called.push(u); return new Response(null, { status: 204 }); } });
      }
      expect(await balance(own.userId)).toBe(100 - PRICE);
      expect(await runsOf(ownMonitor.id)).toHaveLength(1);
      expect(called).toEqual([]);
      await client`UPDATE monitors SET status = 'paused' WHERE id IN (${ownMonitor.id}, ${customerMonitor.id})`;
    }, 60_000);
  });

  describe("alert delivery", () => {
    async function pendingAlert(monitorId: string, userId: string, ageDays: number) {
      const [r] = await db
        .insert(monitorRuns)
        .values({
          monitorId,
          userId,
          scheduledFor: new Date(Date.now() - ageDays * 86_400_000),
          idempotencyKey: `monitor:${monitorId}:alert-${ageDays}`,
          state: "completed",
          alertEvent: "monitor.changed",
          alertState: "pending",
          alertNextAttemptAt: new Date(Date.now() - ageDays * 86_400_000),
        })
        .returning();
      return r!;
    }
    async function withWebhook(userId: string, url: string) {
      const m = await seedMonitor(userId);
      await client`UPDATE monitors SET webhook_url = ${url}, next_run_at = now() + interval '1 day' WHERE id = ${m.id}`;
      return m;
    }
    async function runRow(id: string) {
      const [r] = await db.select().from(monitorRuns).where(eq(monitorRuns.id, id));
      return r!;
    }

    it("keeps an alert cancelled when the monitor is deleted while it is being sent", async () => {
      const alerts = await import("./alerts.js");
      const { userId } = await seedUser(0);
      const url = `https://hooks.example.test/${randomUUID()}`;
      const m = await withWebhook(userId, url);
      const r = await pendingAlert(m.id, userId, 30);
      await alerts.deliverDueAlerts(undefined, {
        limit: 1,
        fetchImpl: async (u) => {
          if (u === url) await client`UPDATE monitor_runs SET alert_state = 'cancelled' WHERE id = ${r.id}`;
          return new Response(null, { status: 204 });
        },
      });
      expect((await runRow(r.id)).alertState).toBe("cancelled");
    }, 60_000);

    it("does not let a stalled send overwrite a newer claim of the same alert", async () => {
      const alerts = await import("./alerts.js");
      const { userId } = await seedUser(0);
      const url = `https://hooks.example.test/${randomUUID()}`;
      const m = await withWebhook(userId, url);
      const r = await pendingAlert(m.id, userId, 31);
      await alerts.deliverDueAlerts(undefined, {
        limit: 1,
        fetchImpl: async (u) => {
          if (u === url) {
            // This send stalls past its lease; another replica claims the alert again.
            await client`UPDATE monitor_runs SET alert_attempts = alert_attempts + 1,
                           alert_next_attempt_at = now() + interval '1 hour' WHERE id = ${r.id}`;
          }
          return new Response(null, { status: 500 });
        },
      });
      const after = await runRow(r.id);
      expect(after.alertState).toBe("pending");
      expect(after.alertAttempts).toBe(2);
      expect(after.alertLastError).toBeNull();
      expect(after.alertLastStatusCode).toBeNull();
      expect(after.alertNextAttemptAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 60_000);
    }, 60_000);

    it("does not call a closed account's webhook after the closure commits", async () => {
      const alerts = await import("./alerts.js");
      const { userId } = await seedUser(0);
      const urlA = `https://hooks.example.test/${randomUUID()}`;
      const urlB = `https://hooks.example.test/${randomUUID()}`;
      const a = await withWebhook(userId, urlA);
      const b = await withWebhook(userId, urlB);
      const ra = await pendingAlert(a.id, userId, 29);
      const rb = await pendingAlert(b.id, userId, 28);
      const called: string[] = [];
      await alerts.deliverDueAlerts(undefined, {
        limit: 2,
        fetchImpl: async (u) => {
          called.push(u);
          if (u === urlA) {
            // The account closes while the first alert is being sent.
            await client`UPDATE monitors SET status = 'deleted', webhook_url = NULL WHERE user_id = ${userId}`;
            await client`UPDATE monitor_runs SET alert_state = 'cancelled' WHERE user_id = ${userId} AND alert_state = 'pending'`;
          }
          return new Response(null, { status: 204 });
        },
      });
      expect(called).toContain(urlA);
      expect(called).not.toContain(urlB);
      expect((await runRow(ra.id)).alertState).toBe("cancelled");
      expect((await runRow(rb.id)).alertState).toBe("cancelled");
    }, 60_000);

    it("expires, unsent, an alert older than a day, and still sends one whose slot is old but whose run is new", async () => {
      const alerts = await import("./alerts.js");
      const { userId } = await seedUser(0);
      const urls = [0, 1, 2].map(() => `https://hooks.example.test/${randomUUID()}`);
      const [old, leased, recent] = await Promise.all(urls.map(async (u, i) => pendingAlert((await withWebhook(userId, u)).id, userId, 60 - i)));
      await client`UPDATE monitor_runs SET finished_at = now() - interval '25 hours' WHERE id IN (${old!.id}, ${leased!.id})`;
      // Being sent right now by another replica: its result is not overwritten.
      await client`UPDATE monitor_runs SET alert_attempts = 1, alert_next_attempt_at = now() + interval '4 minutes' WHERE id = ${leased!.id}`;
      await client`UPDATE monitor_runs SET finished_at = now() - interval '23 hours' WHERE id = ${recent!.id}`;
      const called: string[] = [];
      await alerts.deliverDueAlerts(undefined, { limit: 5, fetchImpl: async (u) => { called.push(u); return new Response(null, { status: 204 }); } });
      expect(called).not.toContain(urls[0]);
      expect(called).toContain(urls[2]);
      expect(await runRow(old!.id)).toMatchObject({ alertState: "expired", alertAttempts: 0, alertNextAttemptAt: null });
      expect((await runRow(leased!.id)).alertState).toBe("pending");
      expect((await runRow(recent!.id)).alertState).toBe("delivered");
      await client`UPDATE monitor_runs SET alert_state = 'cancelled' WHERE id = ${leased!.id}`;
    }, 60_000);

    describe("a pause alert more than a day old", () => {
      /** Paused by the runner itself, on either path that pauses, `days` ago; the alert is unsent. */
      async function pausedDaysAgo(path: "cap" | "wallet", days = 3) {
        const { userId } = await seedUser(0);
        const url = `https://hooks.example.test/${randomUUID()}`;
        const m = await seedMonitor(userId, { cap: path === "cap" ? 1 : 1000 });
        await client`UPDATE monitors SET webhook_url = ${url} WHERE id = ${m.id}`;
        const claim = await runner.claimNextDueRun();
        if (claim.kind === "claimed") await runner.executeClaimedRun(claim.run);
        const [run] = await runsOf(m.id);
        expect(run).toMatchObject({ alertEvent: "monitor.paused", alertState: "pending", alertAttempts: 0 });
        expect((await monitorRow(m.id)).pauseReason).toBe(path === "cap" ? "monthly_cap_reached" : "insufficient_balance");
        await client`UPDATE monitors SET paused_at = paused_at - make_interval(days => ${days}) WHERE id = ${m.id}`;
        await client`UPDATE monitor_runs SET finished_at = finished_at - make_interval(days => ${days}),
                       alert_next_attempt_at = now() - make_interval(days => ${days}) WHERE id = ${run!.id}`;
        return { userId, url, monitorId: m.id, runId: run!.id };
      }
      /** One delivery pass; returns the bodies sent to `url`. */
      async function deliver(url: string, status = 204) {
        const alerts = await import("./alerts.js");
        const sent: Array<Record<string, unknown>> = [];
        await alerts.deliverDueAlerts(undefined, {
          fetchImpl: async (u, init) => {
            if (u === url) sent.push(JSON.parse(String(init.body)));
            return new Response(null, { status: u === url ? status : 204 });
          },
        });
        return sent;
      }

      it.each([["cap", "monthly_cap_reached"], ["wallet", "insufficient_balance"]] as const)(
        "is still sent, once, while that pause lasts (%s)", async (path, reason) => {
          const a = await pausedDaysAgo(path);
          expect(await deliver(a.url)).toMatchObject([{ event: "monitor.paused", pause_reason: reason, run_id: a.runId }]);
          expect((await runRow(a.runId)).alertState).toBe("delivered");
          expect(await deliver(a.url)).toEqual([]);
        }, 60_000);

      it("ends as failed after the normal number of attempts", async () => {
        const a = await pausedDaysAgo("cap");
        let calls = 0;
        for (let i = 0; i < MAX_ATTEMPTS + 2; i++) {
          calls += (await deliver(a.url, 500)).length;
          await client`UPDATE monitor_runs SET alert_next_attempt_at = now() WHERE id = ${a.runId} AND alert_state = 'pending'`;
        }
        expect(calls).toBe(MAX_ATTEMPTS);
        expect(await runRow(a.runId)).toMatchObject({ alertState: "failed", alertAttempts: MAX_ATTEMPTS, alertNextAttemptAt: null });
      }, 60_000);

      it("ends when every attempt was claimed but the sender died before recording the last", async () => {
        const a = await pausedDaysAgo("cap");
        await client`UPDATE monitor_runs SET alert_attempts = ${MAX_ATTEMPTS} WHERE id = ${a.runId}`;
        expect(await deliver(a.url)).toEqual([]);
        expect((await runRow(a.runId)).alertState).toBe("expired");
      }, 60_000);

      it("is dropped once that pause is over: resumed, paused again since, or deleted", async () => {
        const resumed = await pausedDaysAgo("cap");
        await client`UPDATE monitors SET status = 'active', pause_reason = NULL, paused_at = NULL, next_run_at = now() + interval '1 day' WHERE id = ${resumed.monitorId}`;
        const again = await pausedDaysAgo("cap");
        await client`UPDATE monitors SET paused_at = now() WHERE id = ${again.monitorId}`; // same reason, a later pause
        const deleted = await pausedDaysAgo("cap");
        await client`UPDATE monitors SET status = 'deleted' WHERE id = ${deleted.monitorId}`;
        // A change alert says nothing about the pause, even from the same run.
        const change = await pausedDaysAgo("cap");
        await client`UPDATE monitor_runs SET alert_event = 'monitor.changed' WHERE id = ${change.runId}`;
        for (const a of [resumed, again, deleted, change]) {
          expect(await deliver(a.url)).toEqual([]);
          expect((await runRow(a.runId)).alertState).toBe("expired");
        }
      }, 60_000);
    });

    it("stops sending when its time budget is spent and leaves the rest pending", async () => {
      const alerts = await import("./alerts.js");
      const { userId } = await seedUser(0);
      const urls = [0, 1, 2].map(() => `https://hooks.example.test/${randomUUID()}`);
      const runs = [];
      for (const [i, u] of urls.entries()) runs.push(await pendingAlert((await withWebhook(userId, u)).id, userId, 40 - i));
      let clock = 0;
      const sent = await alerts.deliverDueAlerts(undefined, {
        limit: 20,
        budgetMs: 20_000,
        now: () => clock,
        fetchImpl: async () => {
          clock += 15_000; // each send takes 15 s
          return new Response(null, { status: 204 });
        },
      });
      expect(sent).toBe(2);
      expect((await runRow(runs[0]!.id)).alertState).toBe("delivered");
      expect((await runRow(runs[1]!.id)).alertState).toBe("delivered");
      const left = await runRow(runs[2]!.id);
      expect(left.alertState).toBe("pending");
      expect(left.alertAttempts).toBe(0);
    }, 60_000);

    it("claims one alert at a time, also when the database expects a nearly empty table", async () => {
      const alerts = await import("./alerts.js");
      const { userId } = await seedUser(0);
      const ids: string[] = [];
      for (const i of [0, 1, 2]) ids.push((await pendingAlert((await withWebhook(userId, `https://hooks.example.test/${randomUUID()}`)).id, userId, 40 - i)).id);
      // Copies on one connection, found before the real tables. Counted while they hold
      // one alert, so the database plans for one and then meets three.
      const own = postgres(DATABASE_URL_TEST!, { max: 1 });
      try {
        await own`CREATE TEMP TABLE monitors (LIKE public.monitors INCLUDING DEFAULTS)`;
        await own`CREATE TEMP TABLE monitor_runs (LIKE public.monitor_runs INCLUDING DEFAULTS)`;
        const copy = async (some: string[]) => {
          await own`INSERT INTO monitors SELECT * FROM public.monitors WHERE id IN (SELECT monitor_id FROM public.monitor_runs WHERE id IN ${own(some)})`;
          await own`INSERT INTO monitor_runs SELECT * FROM public.monitor_runs WHERE id IN ${own(some)}`;
        };
        await copy(ids.slice(0, 1));
        await own`ANALYZE monitors`;
        await own`ANALYZE monitor_runs`;
        await copy(ids.slice(1));

        const sent = await alerts.deliverDueAlerts(drizzle(own) as never, { limit: 1, fetchImpl: async () => new Response(null, { status: 204 }) });
        expect(sent).toBe(1);
        const after = await own`SELECT id, alert_state, alert_attempts FROM monitor_runs`;
        expect(ids.map((id) => after.find((r) => r.id === id)).map((r) => [r!.alert_state, r!.alert_attempts]))
          .toEqual([["delivered", 1], ["pending", 0], ["pending", 0]]);
      } finally {
        await own.end();
      }
    }, 60_000);
  });

  it("puts no Date or Buffer in a sql`` bind on any write it makes", async () => {
    const { userId } = await seedUser(100);
    const m = await seedMonitor(userId);
    await client`UPDATE monitors SET webhook_url = 'https://hooks.example.test/strale' WHERE id = ${m.id}`;
    const executed: unknown[] = [];
    const wrap = <T extends object>(target: T): T =>
      new Proxy(target, {
        get(t, prop, recv) {
          const v = Reflect.get(t, prop, recv);
          if (prop === "execute") return (q: unknown) => { executed.push(q); return (v as (q: unknown) => unknown).call(t, q); };
          if (prop === "transaction") return (cb: (tx: unknown) => unknown) => (v as (cb: unknown) => unknown).call(t, (tx: object) => cb(wrap(tx)));
          return typeof v === "function" ? v.bind(t) : v;
        },
      });
    const { getDb } = await import("../../db/index.js");
    const wrapped = wrap(getDb());
    probeStatus = "down";
    try {
      await runner.runMonitorTick({ db: wrapped, alertFetch: async () => new Response(null, { status: 500 }) });
    } finally {
      probeStatus = "up";
    }
    await runner.recoverStaleRuns(wrapped);

    const params: unknown[] = [];
    const collect = (q: unknown) => {
      if (q instanceof SQL) q.queryChunks.forEach(collect);
      else if (!(q && typeof q === "object" && "value" in (q as object))) params.push(q);
    };
    executed.forEach(collect);
    expect(executed.length).toBeGreaterThan(3);
    expect(params.length).toBeGreaterThan(0);
    for (const p of params) {
      expect(p instanceof Date).toBe(false);
      expect(Buffer.isBuffer(p)).toBe(false);
    }
  }, 60_000);

  describe("routes", () => {
    async function call(apiKey: string, method: string, path: string, body?: unknown) {
      // The per-key limiter is shared by every route; pace below it.
      await new Promise((r) => setTimeout(r, 400));
      return app.request(`http://localhost${path}`, {
        method,
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    }

    it("answers 404 when the launch switch is off", async () => {
      const { apiKey } = await seedUser(100);
      setSwitch(undefined);
      expect((await call(apiKey, "GET", "/v1/monitors")).status).toBe(404);
    });

    it("in internal mode serves a listed account and answers everyone else 404", async () => {
      const own = await seedUser(100);
      const customer = await seedUser(100, "example.com");
      const theirs = await seedMonitor(customer.userId, { status: "paused" });
      setSwitch(`internal:${own.userId}`);
      const create = { capability_slug: slug, inputs: { url: "https://example.test" }, interval_seconds: 3600, monthly_cap_cents: 100 };
      expect((await call(own.apiKey, "POST", "/v1/monitors", create)).status).toBe(201);
      expect((await call(customer.apiKey, "POST", "/v1/monitors", create)).status).toBe(404);
      expect((await call(customer.apiKey, "GET", `/v1/monitors/${theirs.id}`)).status).toBe(404);
      expect((await call(customer.apiKey, "PATCH", `/v1/monitors/${theirs.id}`, { monthly_cap_cents: 50 })).status).toBe(404);
      expect((await monitorRow(theirs.id)).monthlyCapCents).toBe(1000);
      expect(await db.select().from(monitors).where(eq(monitors.userId, customer.userId))).toHaveLength(1);
      await client`UPDATE monitors SET status = 'paused' WHERE user_id = ${own.userId}`;
    }, 60_000);

    it("refuses a monitor on keyword-rank-batch until the catalogue serves it", async () => {
      const { userId, apiKey } = await seedUser(100);
      const create = {
        capability_slug: "keyword-rank-batch", inputs: { domain: "example.com", keywords: ["shoes"] },
        interval_seconds: 3600, monthly_cap_cents: 100,
      };
      // Not in the catalogue at all.
      expect(await db.select().from(capabilities).where(eq(capabilities.slug, "keyword-rank-batch"))).toHaveLength(0);
      const absent = await call(apiKey, "POST", "/v1/monitors", create);
      expect(absent.status).toBe(404);
      expect(await absent.json()).toMatchObject({ error_code: "not_found", message: "Tool 'keyword-rank-batch' is not available." });
      // Onboarded, not listed yet.
      await db.insert(capabilities).values({
        slug: "keyword-rank-batch", name: "Keyword Rank Batch", description: "Seeded unlisted by the paid monitors test.",
        category: "data-extraction", inputSchema: { type: "object", properties: {}, required: ["domain", "keywords"] },
        outputSchema: { type: "object", properties: {} }, priceCents: 20, isActive: true, isFreeTier: false,
        avgLatencyMs: 50, lifecycleState: "active", visible: false,
      });
      try {
        const unlisted = await call(apiKey, "POST", "/v1/monitors", create);
        expect(unlisted.status).toBe(400);
        expect(((await unlisted.json()) as { message: string }).message).toContain("not created");
      } finally {
        await db.delete(capabilities).where(eq(capabilities.slug, "keyword-rank-batch"));
      }
      expect(await db.select().from(monitors).where(eq(monitors.userId, userId))).toHaveLength(0);
      expect(await balance(userId)).toBe(100);
    }, 60_000);

    it("refuses control characters with a 400 on create and change, never a 500", async () => {
      const { userId, apiKey } = await seedUser(100);
      const m = await seedMonitor(userId, { status: "paused" });
      const create = { capability_slug: slug, inputs: { url: "https://example.test" }, interval_seconds: 3600, monthly_cap_cents: 100 };
      const got: unknown[] = [];
      for (const [method, path, body] of [
        ["POST", "/v1/monitors", { ...create, name: "a\u0000b" }],
        ["POST", "/v1/monitors", { ...create, webhook_url: "https://example.com/a\u0000b" }],
        ["POST", "/v1/monitors", { ...create, inputs: { url: "https://example.test/\u0000" } }],
        ["PATCH", `/v1/monitors/${m.id}`, { name: "a\u0000b" }],
        ["PATCH", `/v1/monitors/${m.id}`, { name: "a\nb" }],
        ["PATCH", `/v1/monitors/${m.id}`, { webhook_url: "https://example.com/a\u0000b" }],
        ["PATCH", `/v1/monitors/${m.id}`, { name: "a\ud83d" }],
      ] as const) got.push([method, Object.keys(body).at(-1), (await call(apiKey, method, path, body)).status]);
      expect(got).toEqual([
        ["POST", "name", 400], ["POST", "webhook_url", 400], ["POST", "monthly_cap_cents", 400],
        ["PATCH", "name", 400], ["PATCH", "name", 400], ["PATCH", "webhook_url", 400], ["PATCH", "name", 400],
      ]);
      // Nested too deep to serialise: too large, not a 500. Written by hand, as
      // JSON.stringify cannot produce it.
      const deep = JSON.stringify({ ...create, inputs: "DEEP" }).replace('"DEEP"', `${'{"a":'.repeat(20_000)}1${"}".repeat(20_000)}`);
      const tooDeep = await app.request("http://localhost/v1/monitors", {
        method: "POST", headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" }, body: deep,
      });
      expect(tooDeep.status).toBe(400);
      expect(await tooDeep.text()).toContain("too large");
      expect(await monitorRow(m.id)).toMatchObject({ name: null, webhookUrl: null });
      expect(await db.select().from(monitors).where(eq(monitors.userId, userId))).toHaveLength(1);
      // A backslash the caller typed is not a control character.
      const typed = await call(apiKey, "POST", "/v1/monitors", { ...create, inputs: { url: "https://example.test/\\u0000" } });
      expect(typed.status).toBe(201);
      await client`UPDATE monitors SET status = 'paused' WHERE user_id = ${userId}`;
    }, 60_000);

    describe("PATCH", () => {
      const patch = (apiKey: string, id: string, body: unknown) => call(apiKey, "PATCH", `/v1/monitors/${id}`, body);

      it("changes cap, interval, webhook and name, and nothing else", async () => {
        const { userId, apiKey } = await seedUser(100);
        const m = await seedMonitor(userId, { status: "paused" });
        const res = await patch(apiKey, m.id, { monthly_cap_cents: 50, interval_seconds: 7200, webhook_url: "https://example.com/hook", name: "shop" });
        expect(res.status).toBe(200);
        expect(((await res.json()) as { monitor: unknown }).monitor).toMatchObject({
          monthly_cap_cents: 50, interval_seconds: 7200, webhook_url: "https://example.com/hook", name: "shop",
          price_cents: PRICE, status: "paused", billed_this_month_cents: 0,
        });
        const row = await monitorRow(m.id);
        expect(row).toMatchObject({ maxPriceCents: PRICE, capabilitySlug: slug, inputs: m.inputs, status: "paused" });
        expect(row.nextRunAt.getTime()).toBe(m.nextRunAt.getTime()); // it has not run yet
        expect((await patch(apiKey, m.id, { name: null, webhook_url: null })).status).toBe(200);
        expect(await monitorRow(m.id)).toMatchObject({ name: null, webhookUrl: null, monthlyCapCents: 50 });
      }, 60_000);

      it("validates as create does, and refuses every other field", async () => {
        const { userId, apiKey } = await seedUser(100);
        const m = await seedMonitor(userId, { status: "paused" });
        for (const body of [
          {}, [], { interval_seconds: 60 }, { interval_seconds: "3600" }, { monthly_cap_cents: PRICE - 1 }, { monthly_cap_cents: 10_001 },
          { name: "x".repeat(121) }, { webhook_url: "http://example.com/plain" }, { webhook_url: "https://127.0.0.1/x" },
          { price_cents: 99 }, { max_price_cents: 99 }, { status: "active" }, { inputs: {} }, { capability_slug: failSlug },
          { name: "ok", monthly_cap_cents: 0 },
        ]) {
          expect([body, (await patch(apiKey, m.id, body)).status]).toEqual([body, 400]);
        }
        const row = await monitorRow(m.id);
        expect(row).toMatchObject({ name: null, monthlyCapCents: 1000, intervalSeconds: 3600, maxPriceCents: PRICE, status: "paused" });
      }, 60_000);

      it("never raises the agreed price: a dearer tool still pauses the monitor, uncharged", async () => {
        const { userId, apiKey } = await seedUser(100);
        const m = await seedMonitor(userId);
        await db.update(capabilities).set({ priceCents: PRICE * 3 }).where(eq(capabilities.slug, slug));
        try {
          const res = await patch(apiKey, m.id, { monthly_cap_cents: 5000, interval_seconds: 3600 });
          expect(((await res.json()) as { monitor: { price_cents: number } }).monitor.price_cents).toBe(PRICE);
          await tick();
        } finally {
          await db.update(capabilities).set({ priceCents: PRICE }).where(eq(capabilities.slug, slug));
        }
        expect(await balance(userId)).toBe(100);
        expect(await monitorRow(m.id)).toMatchObject({ maxPriceCents: PRICE, status: "paused", pauseReason: "price_changed" });
      }, 60_000);

      it("accepts a cap below what is already billed, refunds nothing and starts no further run", async () => {
        const { userId, apiKey } = await seedUser(100);
        const m = await seedMonitor(userId);
        await tick();
        await makeDue(m.id);
        await tick();
        expect(await balance(userId)).toBe(100 - 2 * PRICE);

        const res = await patch(apiKey, m.id, { monthly_cap_cents: PRICE });
        expect(res.status).toBe(200);
        expect(((await res.json()) as { monitor: unknown }).monitor).toMatchObject({
          monthly_cap_cents: PRICE, billed_this_month_cents: 2 * PRICE, status: "active",
        });
        await makeDue(m.id);
        const callsBefore = probeCalls;
        await tick();
        expect(probeCalls).toBe(callsBefore);
        expect(await balance(userId)).toBe(100 - 2 * PRICE);
        expect(await monitorRow(m.id)).toMatchObject({ status: "paused", pauseReason: "monthly_cap_reached" });
        // Raising it again does not resume the monitor by itself.
        await patch(apiKey, m.id, { monthly_cap_cents: 500 });
        expect((await monitorRow(m.id)).status).toBe("paused");
      }, 60_000);

      it("changes the interval beside a run in flight without a second run or charge", async () => {
        const { userId, apiKey } = await seedUser(100);
        const m = await seedMonitor(userId, { interval: 86_400 });
        const claim = await runner.claimNextDueRun();
        expect(claim.kind).toBe("claimed");
        expect((await patch(apiKey, m.id, { interval_seconds: 3600 })).status).toBe(200);
        await tick(); // nothing of this monitor's is due
        expect(await runsOf(m.id)).toHaveLength(1);
        if (claim.kind === "claimed") await runner.executeClaimedRun(claim.run);

        const runs = await runsOf(m.id);
        expect(runs.map((r) => [r.state, r.billedCents])).toEqual([["completed", PRICE]]);
        expect(await balance(userId)).toBe(100 - PRICE);
        const row = await monitorRow(m.id);
        expect(row.nextRunAt.getTime() - row.lastRunAt!.getTime()).toBe(3_600_000);

        // The last run is longer ago than the new interval: due now, once.
        await client`UPDATE monitors SET interval_seconds = 86400, last_run_at = now() - interval '5 hours', next_run_at = now() + interval '19 hours' WHERE id = ${m.id}`;
        await patch(apiKey, m.id, { interval_seconds: 7200 });
        await tick();
        await tick();
        expect(await runsOf(m.id)).toHaveLength(2);
        expect(await balance(userId)).toBe(100 - 2 * PRICE);
      }, 60_000);

      it("answers 404 for a deleted monitor and writes nothing back to it", async () => {
        const { updateMonitor } = await import("./update.js");
        const { userId, apiKey } = await seedUser(100);
        const m = await seedMonitor(userId, { status: "paused" });
        expect((await call(apiKey, "DELETE", `/v1/monitors/${m.id}`)).status).toBe(200);
        const before = await monitorRow(m.id);
        expect((await patch(apiKey, m.id, { webhook_url: "https://example.com/hook", name: "back" })).status).toBe(404);
        // The delete landing between the route's read and its write.
        expect(await updateMonitor(m.id, undefined, { webhookUrl: "https://example.com/hook", name: "back" })).toBeNull();
        expect(await monitorRow(m.id)).toEqual(before);
        expect(before).toMatchObject({ status: "deleted", webhookUrl: null });
      }, 60_000);

      it("lets a scoped key change only its own monitors, and no other account's", async () => {
        const { userId, apiKey } = await seedUser(100);
        const m = await seedMonitor(userId, { status: "paused" });
        const scoped = `sk_live_${randomUUID().replace(/-/g, "")}`;
        const [key] = await db.insert(apiKeys).values({ userId, label: "scoped", apiKeyHash: hashApiKey(scoped), keyPrefix: getKeyPrefix(scoped) }).returning();
        const other = await seedUser(100);
        expect((await patch(scoped, m.id, { name: "x" })).status).toBe(404);
        expect((await patch(other.apiKey, m.id, { name: "x" })).status).toBe(404);
        expect((await monitorRow(m.id)).name).toBeNull();
        await client`UPDATE monitors SET api_key_id = ${key!.id} WHERE id = ${m.id}`;
        expect((await patch(scoped, m.id, { name: "mine" })).status).toBe(200);
        expect((await patch(apiKey, m.id, { name: "primary" })).status).toBe(200);
      }, 60_000);

      it("cancels alerts not yet sent when the webhook is cleared", async () => {
        const { userId, apiKey } = await seedUser(100);
        const m = await seedMonitor(userId, { status: "paused" });
        await client`UPDATE monitors SET webhook_url = 'https://example.com/hook' WHERE id = ${m.id}`;
        await client`
          INSERT INTO monitor_runs (monitor_id, user_id, scheduled_for, idempotency_key, state, alert_event, alert_state, alert_next_attempt_at)
          VALUES (${m.id}, ${userId}, now(), ${"monitor:" + m.id + ":p"}, 'completed', 'monitor.changed', 'pending', now() + interval '1 day')`;
        await patch(apiKey, m.id, { webhook_url: "https://example.com/other" });
        expect((await runsOf(m.id))[0]!.alertState).toBe("pending");
        await patch(apiKey, m.id, { webhook_url: null });
        expect((await runsOf(m.id))[0]!.alertState).toBe("cancelled");
      }, 60_000);
    });

    it("creates, lists, pauses and deletes a monitor without charging for the check run", async () => {
      const { userId, apiKey } = await seedUser(100);
      const created = await call(apiKey, "POST", "/v1/monitors", {
        capability_slug: slug, inputs: { url: "https://example.test" }, interval_seconds: 3600, monthly_cap_cents: 100, name: "shop",
      });
      expect(created.status).toBe(201);
      const { monitor } = (await created.json()) as { monitor: { id: string; price_cents: number; status: string } };
      expect(monitor.price_cents).toBe(PRICE);
      expect(monitor.status).toBe("active");
      expect(await balance(userId)).toBe(100); // dry run only

      const tooFast = await call(apiKey, "POST", "/v1/monitors", {
        capability_slug: slug, inputs: { url: "https://example.test" }, interval_seconds: 60, monthly_cap_cents: 100,
      });
      expect(tooFast.status).toBe(400);
      const badInput = await call(apiKey, "POST", "/v1/monitors", {
        capability_slug: slug, inputs: {}, interval_seconds: 3600, monthly_cap_cents: 100,
      });
      expect(badInput.status).toBe(400);
      const notMonitorable = await call(apiKey, "POST", "/v1/monitors", {
        capability_slug: "json-repair", inputs: {}, interval_seconds: 3600, monthly_cap_cents: 100,
      });
      expect(notMonitorable.status).toBe(400);

      const list = (await (await call(apiKey, "GET", "/v1/monitors")).json()) as { monitors: unknown[] };
      expect(list.monitors).toHaveLength(1);

      const paused = (await (await call(apiKey, "POST", `/v1/monitors/${monitor.id}/pause`)).json()) as { monitor: { status: string } };
      expect(paused.monitor.status).toBe("paused");

      const other = await seedUser(100);
      expect((await call(other.apiKey, "GET", `/v1/monitors/${monitor.id}`)).status).toBe(404);

      expect((await call(apiKey, "DELETE", `/v1/monitors/${monitor.id}`)).status).toBe(200);
      expect((await call(apiKey, "GET", `/v1/monitors/${monitor.id}`)).status).toBe(404);
      const row = await monitorRow(monitor.id);
      expect(row.status).toBe("deleted");
      expect(row.inputs).toBeNull();
      expect(row.name).toBeNull();
      expect(await db.select().from(monitorRuns).where(and(eq(monitorRuns.monitorId, monitor.id)))).toHaveLength(0);
    }, 60_000);
  });
});
