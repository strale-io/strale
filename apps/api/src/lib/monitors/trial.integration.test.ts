/**
 * The one-week monitors trial against a real Postgres, the real /v1/do wallet
 * path, the real url-health-check executor and the real webhook route: every
 * request the trial makes to our own API is handed to the app in-process, so
 * only the network is replaced.
 *
 * Time is moved by shifting the trial's own rows into the past, because every
 * rule under test (slots, the 7 days, the calendar month) is read from the
 * database clock.
 *
 * The clock itself stands still, so on the 1st every row moved back lands in the
 * month before and no monthly cap ever fills. The app therefore runs on a
 * calendar where today is mid-month (MID_MONTH). That the real calendar month
 * is the one that counts is tested in monitors.integration.test.ts.
 *
 * Runs in the integration-db CI lane (DATABASE_URL_TEST); skipped elsewhere.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, SQL, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../auth.js";
import { MONITORS_TRIAL_ACCOUNT_EMAIL } from "../internal-accounts.js";
import {
  apiKeys, capabilities, failedRequests, monitorRuns, monitors, transactions, users, walletReservations, walletTransactions, wallets,
} from "../../db/schema.js";

const SECRET = "monitors-trial-run-secret-at-least-32-chars";
if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "monitors-integration-secret-at-least-32-chars";
  process.env.ADMIN_SECRET ??= "monitors-integration-admin-secret-at-least-32";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_monitors_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_monitors_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
/**
 * Found before pg_catalog on the app's own connections: date_trunc('month', …)
 * with every month start moved so that today is the 15th, whatever the date.
 */
const MID_MONTH = "trial_mid_month";
if (DATABASE_URL_TEST) {
  const url = new URL(DATABASE_URL_TEST);
  url.searchParams.set("search_path", `${MID_MONTH},pg_catalog,public`);
  process.env.DATABASE_URL = url.toString();
}
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

/** Our own API answers in-process; nothing else may be fetched. */
const network = vi.hoisted(() => ({
  app: null as null | { request: (url: string, init?: RequestInit) => Response | Promise<Response> },
  calls: [] as string[],
}));
vi.mock("../safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../safe-fetch.js")>()),
  safeFetch: async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    if (u.host !== "api.strale.io") throw new Error(`test: no fetch to ${u.host}`);
    network.calls.push(`${init.method ?? "GET"} ${u.pathname}`);
    return network.app!.request(`http://localhost${u.pathname}`, { method: init.method, headers: init.headers, body: init.body });
  },
}));
// The address check resolves names; the lane must not depend on DNS.
vi.mock("../url-validator.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../url-validator.js")>();
  return {
    ...actual,
    validateUrl: async (url: string) => (["api.strale.io", "strale.io"].includes(new URL(url).hostname) ? undefined : actual.validateUrl(url)),
  };
});

const PRICES: Record<string, number> = {
  "uptime-check": 2, "ssl-check": 3, "header-security-check": 5, "tech-stack-detect": 3, "whois-lookup": 5, "url-health-check": 3,
};
const TOOLS = Object.keys(PRICES);
const HOUR = 3_600;
const DAY = 24 * HOUR;

describeMaybe("the monitors trial", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let trial: typeof import("./trial.js");
  let runner: typeof import("./runner.js");
  let tick: () => Promise<void>;
  let app: Awaited<typeof import("../../app.js")>["app"];
  const seeded: string[] = [];
  const lines: Array<Record<string, unknown>> = [];

  const setSwitch = (value: string | undefined) => {
    if (value === undefined) delete process.env.STRALE_MONITORS_ENABLED;
    else process.env.STRALE_MONITORS_ENABLED = value;
  };

  async function clear() {
    if (!seeded.length) return;
    const own = await db.select({ id: wallets.id }).from(wallets).where(inArray(wallets.userId, seeded));
    await db.delete(monitorRuns).where(inArray(monitorRuns.userId, seeded));
    await db.delete(monitors).where(inArray(monitors.userId, seeded));
    await db.delete(walletReservations).where(inArray(walletReservations.userId, seeded));
    await db.delete(transactions).where(inArray(transactions.userId, seeded));
    if (own.length) await db.delete(walletTransactions).where(inArray(walletTransactions.walletId, own.map((w) => w.id)));
    await db.delete(wallets).where(inArray(wallets.userId, seeded));
    await db.delete(failedRequests).where(inArray(failedRequests.userId, seeded));
    await db.delete(apiKeys).where(inArray(apiKeys.userId, seeded));
    await db.delete(users).where(inArray(users.id, seeded));
    seeded.length = 0;
  }

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 10 });
    db = drizzle(client);
    await client.unsafe(`DROP SCHEMA IF EXISTS ${MID_MONTH} CASCADE; CREATE SCHEMA ${MID_MONTH}`);
    const [{ moved }] = await client<[{ moved: string }]>`SELECT
      (date_trunc('day', now() AT TIME ZONE 'UTC') - date_trunc('month', now() AT TIME ZONE 'UTC') - interval '14 days')::text AS moved`;
    await client.unsafe(`CREATE FUNCTION ${MID_MONTH}.date_trunc(unit text, at timestamp) RETURNS timestamp LANGUAGE sql IMMUTABLE AS $$
      SELECT CASE WHEN unit = 'month' THEN pg_catalog.date_trunc('month', at - interval '${moved}') + interval '${moved}'
        ELSE pg_catalog.date_trunc(unit, at) END $$`);
    await db.delete(capabilities).where(inArray(capabilities.slug, TOOLS));
    for (const slug of TOOLS) {
      const field = ["ssl-check", "whois-lookup"].includes(slug) ? "domain" : "url";
      await db.insert(capabilities).values({
        slug, name: `Trial ${slug}`, description: "Seeded by the monitors trial integration test.", category: "monitoring",
        inputSchema: { type: "object", properties: { [field]: { type: "string" } }, required: [field] },
        outputSchema: { type: "object", properties: {} }, priceCents: PRICES[slug]!, isActive: true, isFreeTier: false,
        avgLatencyMs: 50, lifecycleState: "active", visible: true, marketplaceEligible: true,
      });
    }
    ({ app } = await import("../../app.js"));
    network.app = app;
    trial = await import("./trial.js");
    runner = await import("./runner.js");
    ({ paidMonitorsTick: tick } = await import("../../jobs/paid-monitors.js"));
    const { registerCapability } = await import("../../capabilities/index.js");
    await import("../../capabilities/url-health-check.js"); // the real one
    const steady: Record<string, Record<string, unknown>> = {
      "uptime-check": { status: "up", status_code: 200, final_url: "https://strale.io/" },
      "ssl-check": { valid: true, is_expired: false, issuer: "CA", valid_to: "2027-02-01" },
      "header-security-check": { grade: "D", missing: ["x-frame-options"] },
      "tech-stack-detect": { technologies: [{ name: "Cloudflare" }] },
      "whois-lookup": { registrar: "R", expires: "2027-03-01", name_servers: ["a.ns"] },
    };
    for (const [slug, output] of Object.entries(steady)) {
      registerCapability(slug, async () => ({ output, provenance: { source: "trial-test", fetched_at: new Date().toISOString() } }));
    }
    const { log } = await import("../log.js");
    vi.spyOn(log, "info").mockImplementation(((o: Record<string, unknown>) => { lines.push(o); }) as never);
  }, 120_000);

  beforeEach(async () => {
    skipped = 0;
    Date.now = () => realNow() + skipped;
    await clear();
    setSwitch(undefined);
    process.env.ONBOARDING_RUN_SECRET = SECRET;
    trial.resetTrialCache();
    lines.length = 0;
    network.calls.length = 0;
    await db.update(capabilities).set({ priceCents: sql`CASE slug
      WHEN 'uptime-check' THEN 2 WHEN 'ssl-check' THEN 3 WHEN 'header-security-check' THEN 5
      WHEN 'tech-stack-detect' THEN 3 WHEN 'whois-lookup' THEN 5 ELSE 3 END` as never }).where(inArray(capabilities.slug, TOOLS));
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    Date.now = realNow;
    setSwitch(undefined);
    delete process.env.ONBOARDING_RUN_SECRET;
    await clear();
    await db.delete(capabilities).where(inArray(capabilities.slug, TOOLS));
    await client.unsafe(`DROP SCHEMA IF EXISTS ${MID_MONTH} CASCADE`);
    await client.end();
  });

  async function seedAccount(balance: number, email = MONITORS_TRIAL_ACCOUNT_EMAIL) {
    const userId = randomUUID();
    seeded.push(userId);
    const apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(users).values({ id: userId, email, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    await db.insert(wallets).values({ userId, balanceCents: balance });
    return { userId, apiKey };
  }
  const balanceOf = async (userId: string) => (await db.select().from(wallets).where(eq(wallets.userId, userId)))[0]!.balanceCents;
  const keysOf = (userId: string) => db.select().from(apiKeys).where(eq(apiKeys.userId, userId));
  const monitorsOf = (userId: string) => db.select().from(monitors).where(eq(monitors.userId, userId));
  const runsOf = (userId: string) => db.select().from(monitorRuns).where(eq(monitorRuns.userId, userId));

  let nudge = 0;
  /**
   * Move the trial `seconds` into the past, less a millisecond that differs
   * each time: slots are told apart by their microsecond, as in real time.
   */
  const advance = (userId: string, seconds: number) => shift(userId, seconds - ++nudge / 1000);
  async function shift(userId: string, seconds: number) {
    const by = `${seconds} seconds`;
    await client`UPDATE monitors SET created_at = created_at - ${by}::interval, next_run_at = next_run_at - ${by}::interval,
      paused_at = paused_at - ${by}::interval, deleted_at = deleted_at - ${by}::interval WHERE user_id = ${userId}`;
    await client`UPDATE monitor_runs SET created_at = created_at - ${by}::interval, scheduled_for = scheduled_for - ${by}::interval,
      finished_at = finished_at - ${by}::interval WHERE user_id = ${userId}`;
    await client`UPDATE api_keys SET created_at = created_at - ${by}::interval, revoked_at = revoked_at - ${by}::interval WHERE user_id = ${userId}`;
    trial.resetTrialCache(); // it lives 30 s of real time
  }

  const realNow = Date.now;
  let skipped = 0;
  /**
   * The key's limit is 10 calls in a second; real runs are an hour apart, and creating a monitor makes a free dry run.
   * The limiter counts on Date.now and the trial on the database clock, so the time passes on both without waiting for it.
   */
  const breathe = async (userId: string, ms = 1_050) => { skipped += ms; await shift(userId, ms / 1000); };
  const startAndWait = async (userId: string) => { expect(await trial.startTrial()).toMatchObject({ not_created: [] }); await breathe(userId); };

  const post = (body: unknown, headers: Record<string, string> = { Authorization: `Bearer ${SECRET}` }) =>
    app.request("http://localhost/v1/internal/monitors-trial", {
      method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
    });

  describe("start", () => {
    it("refuses, without a number, when the account is missing, closed or short of the limit", async () => {
      const refused = async () => {
        const res = await post({ action: "start" });
        const text = await res.text();
        expect(text).not.toMatch(/\d/);
        return [res.status, JSON.parse(text).error.code];
      };
      expect(await refused()).toEqual([409, "account_missing"]);
      const { userId } = await seedAccount(499);
      expect(await refused()).toEqual([409, "balance_too_low"]);
      await client`UPDATE wallets SET balance_cents = 5000 WHERE user_id = ${userId}`;
      await client`UPDATE users SET deleted_at = now() WHERE id = ${userId}`;
      expect(await refused()).toEqual([409, "account_closed"]);
      expect(await keysOf(userId)).toHaveLength(0);
      expect(await monitorsOf(userId)).toHaveLength(0);
    }, 60_000);

    it("makes one key with a lifetime cap of 500 cents and the six monitors, once, however often it runs", async () => {
      const { userId, apiKey } = await seedAccount(500);
      const [a, b] = await Promise.all([trial.startTrial(), trial.startTrial()]);
      expect("refused" in a || "refused" in b).toBe(false);
      // Two at once share the key's 10 calls a second; what one missed, the next start creates.
      await breathe(userId);
      await trial.startTrial();
      await breathe(userId);
      const res = await post({ action: "start" });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(JSON.parse(text)).toMatchObject({ created: [], already_there: expect.arrayContaining(TOOLS), not_created: [], summary: { state: "waiting_for_first_run" } });

      const keys = await keysOf(userId);
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatchObject({ label: trial.TRIAL_KEY_LABEL, maxSpendTotalCents: 500, revokedAt: null });
      const made = await monitorsOf(userId);
      expect(made.map((m) => m.capabilitySlug).sort()).toEqual([...TOOLS].sort());
      for (const m of made) {
        expect(m).toMatchObject({ apiKeyId: keys[0]!.id, maxPriceCents: PRICES[m.capabilitySlug], webhookUrl: "https://api.strale.io/v1/internal/monitors-trial/webhook" });
        expect(JSON.stringify(m.inputs)).toContain("strale.io");
      }
      expect(await balanceOf(userId)).toBe(500);

      // The answer is public: no id, address, key or balance.
      for (const secret of [userId, keys[0]!.id, keys[0]!.keyPrefix, apiKey, MONITORS_TRIAL_ACCOUNT_EMAIL, ...made.map((m) => m.id)]) {
        expect(text).not.toContain(secret);
      }
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|@/);
      // The id is in the server log, ready to paste; the new key is in no line.
      const labelled = lines.filter((l) => l.label === "monitors-trial-account");
      expect(labelled).toHaveLength(4);
      expect(labelled[0]).toEqual({ label: "monitors-trial-account", account_id: userId, setting: `STRALE_MONITORS_ENABLED=internal:${userId}` });
      expect(JSON.stringify(lines)).not.toMatch(/sk_live_/);
    }, 60_000);

    it("creates only what is missing on a second start", async () => {
      const { userId } = await seedAccount(500);
      await client`UPDATE capabilities SET visible = false, is_active = false WHERE slug = 'whois-lookup'`;
      try {
        const first = (await (await post({ action: "start" })).json()) as { created: string[]; not_created: Array<{ tool: string; reason: string }> };
        expect(first.created).toHaveLength(5);
        expect(first.not_created).toEqual([{ tool: "whois-lookup", reason: expect.stringMatching(/^[a-z_]+$/) }]);
      } finally {
        await client`UPDATE capabilities SET visible = true, is_active = true WHERE slug = 'whois-lookup'`;
      }
      expect(await (await post({ action: "start" })).json()).toMatchObject({ created: ["whois-lookup"], not_created: [] });
      expect(await monitorsOf(userId)).toHaveLength(6);
    }, 60_000);
  });

  describe("the route", () => {
    it("needs the run secret, and says nothing else without it", async () => {
      await seedAccount(500);
      for (const headers of [{}, { Authorization: "Bearer wrong" }, { Authorization: `Bearer ${process.env.ADMIN_SECRET}` }] as Array<Record<string, string>>) {
        const res = await post({ action: "start" }, headers);
        expect(res.status).toBe(401);
        expect(Object.keys((await res.json()) as object)).toEqual(["error"]);
      }
      delete process.env.ONBOARDING_RUN_SECRET;
      expect((await post({ action: "start" })).status).toBe(503);
      process.env.ONBOARDING_RUN_SECRET = process.env.ADMIN_SECRET;
      expect((await post({ action: "start" }, { Authorization: `Bearer ${process.env.ADMIN_SECRET}` })).status).toBe(503);
      expect(await db.select().from(apiKeys).where(eq(apiKeys.label, trial.TRIAL_KEY_LABEL))).toHaveLength(0);
    }, 60_000);

    it("takes one of three actions and nothing else", async () => {
      await seedAccount(500);
      for (const body of [{}, null, [], { action: "resume" }, { action: "start", cap: 9_000 }, { action: ["start"] }]) {
        expect((await post(body)).status).toBe(400);
      }
      expect((await post({ action: "x".repeat(5_000) })).status).toBe(413);
      expect((await post({ action: "stop" })).status).toBe(409);
      expect(await (await post({ action: "status" })).json()).toMatchObject({ summary: { state: "not_started", runs: 0, ends_at: null } });
      expect(await db.select().from(apiKeys).where(eq(apiKeys.label, trial.TRIAL_KEY_LABEL))).toHaveLength(0);
    }, 60_000);
  });

  it("runs nothing until the switch lists the account, and never opens monitors to another account", async () => {
    const own = await seedAccount(1_000);
    const other = await seedAccount(1_000, `customer-${randomUUID()}@example.test`);
    await trial.startTrial();
    await tick();
    expect(await runsOf(own.userId)).toHaveLength(0);
    expect(await balanceOf(own.userId)).toBe(1_000);
    const list = (key: string) => app.request("http://localhost/v1/monitors", { headers: { Authorization: `Bearer ${key}` } });
    expect((await list(own.apiKey)).status).toBe(404);

    setSwitch(`internal:${own.userId}`);
    expect((await list(own.apiKey)).status).toBe(200);
    const denied = await list(other.apiKey);
    expect(denied.status).toBe(404);
    setSwitch(undefined);
    expect(await denied.text()).toBe(await (await list(other.apiKey)).text());
  }, 60_000);

  it("runs on a calendar where today is mid-month", async () => {
    const { getDb } = await import("../../db/index.js");
    const [row] = (await getDb().execute(sql`SELECT extract(epoch FROM now() AT TIME ZONE 'UTC'
      - date_trunc('month', now() AT TIME ZONE 'UTC')) / 86400 AS days`)) as unknown as Array<{ days: string }>;
    // A day more when midnight passed since the schema was made.
    expect([14, 15]).toContain(Math.floor(Number(row!.days)));
  }, 60_000);

  it("a whole week: every slot once, the cap and both alerts proven, the money adds up, and it ends by itself", async () => {
    const { userId } = await seedAccount(1_000);
    await startAndWait(userId);
    // The switch is set some hours after the setup run.
    await advance(userId, 9 * HOUR + 1_200);
    setSwitch(`internal:${userId}`);
    // Six monitors are due at once; a tick runs at most five of one account.
    await tick();
    await tick();
    expect(await runsOf(userId)).toHaveLength(6);
    await breathe(userId);

    let paused: Date | null = null;
    for (let hour = 1; hour < 7 * 24; hour++) {
      await advance(userId, HOUR);
      const daily = hour % 24 === 15; // 24 hours after creation, not after the switch
      if (daily) await breathe(userId);
      await tick();
      if (daily) await tick();
      await breathe(userId, daily ? undefined : 220);
      if (hour === 6) {
        const flip = (await monitorsOf(userId)).find((m) => m.capabilitySlug === "url-health-check")!;
        expect(flip).toMatchObject({ status: "paused", pauseReason: "monthly_cap_reached" });
        paused = flip.pausedAt;
      }
    }
    expect(paused).not.toBeNull();
    // The slot of the last hour runs before the week is over (the server ticks every minute).
    await advance(userId, 45 * 60);
    await tick();

    const during = await trial.trialSummary();
    expect(during).toMatchObject({
      state: "running", switch_on: true, slots_missing: 0, runs_in_progress: 0, charged_twice: 0, charges_without_run: 0,
      outcomes: { ok: 169 + 4 * 8 + 4, monthly_cap_reached: 1 },
      alerts: { changed_delivered: 3, paused_delivered: 1 },
      reconciles: true,
    });
    expect(during.slots_due).toBe(during.runs);
    // The most a week can plan: 169 hourly at 2, eight daily slots of 3 + 5 + 3 + 5, and the capped 12.
    expect(during.billed_cents).toBe(169 * 2 + 8 * 16 + 12);
    expect(during.billed_cents).toBe(478);
    expect(during.debited_cents).toBe(during.billed_cents);
    expect(await balanceOf(userId)).toBe(1_000 - during.billed_cents);
    const flip = during.monitors.find((m) => m.tool === "url-health-check")!;
    expect(flip).toMatchObject({ runs: 5, changes: 3, billed_cents: 12, status: "paused" });

    // What the log alone shows: a line per run, the alerts received, the daily line.
    const of = (label: string) => lines.filter((l) => l.label === label);
    expect(of("monitor-run")).toHaveLength(during.runs);
    expect(of("monitor-run").filter((l) => l.capability_slug === "url-health-check").map((l) => [l.outcome, l.billed_cents, l.changed_fields])).toEqual([
      ["ok", 3, []], ["ok", 3, ["is_up", "status_code"]], ["ok", 3, ["is_up", "status_code"]], ["ok", 3, ["is_up", "status_code"]],
      ["monthly_cap_reached", 0, []],
    ]);
    expect(of("monitors-trial-webhook").map((l) => l.event)).toEqual(["monitor.changed", "monitor.changed", "monitor.changed", "monitor.paused"]);
    expect(of("monitors-trial-summary").filter((l) => l.reason === "daily").length).toBeGreaterThanOrEqual(1);
    const text = JSON.stringify(during);
    expect(text).not.toContain(userId);
    expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|@/);

    // Seven days after the first run: over, before the due slot is claimed.
    await advance(userId, 16 * 60);
    const before = (await runsOf(userId)).length;
    await tick();
    expect(await runsOf(userId)).toHaveLength(before);
    expect((await keysOf(userId))[0]!.revokedAt).not.toBeNull();
    for (const m of await monitorsOf(userId)) expect(m).toMatchObject({ status: "deleted", inputs: null, webhookUrl: null });
    expect(of("monitors-trial-summary").at(-1)).toMatchObject({ reason: "ended", state: "ended", reconciles: true, billed_cents: during.billed_cents });
    await advance(userId, 3 * DAY);
    await tick();
    expect(await runsOf(userId)).toHaveLength(before);
    expect(await balanceOf(userId)).toBe(1_000 - during.billed_cents);
    expect(await trial.startTrial()).toEqual({ refused: "trial_ended" });
    // No call the trial made looks like unmet demand.
    expect(await db.select().from(failedRequests).where(eq(failedRequests.userId, userId))).toHaveLength(0);
  }, 300_000);

  /** Every trial monitor at a euro a run with a cap of its own that allows two runs a month. */
  async function makeDear(userId: string) {
    await client`UPDATE capabilities SET price_cents = 100 WHERE slug = ANY(${TOOLS})`;
    await client`UPDATE monitors SET max_price_cents = 100, monthly_cap_cents = 200 WHERE user_id = ${userId}`;
  }

  it("the key's lifetime cap stops everything at 500 cents, whatever the monitors' own caps allow", async () => {
    const { userId } = await seedAccount(5_000);
    await startAndWait(userId);
    await makeDear(userId);
    setSwitch(`internal:${userId}`);
    for (let hour = 0; hour < 4; hour++) {
      for (let i = 0; i < 2; i++) { await tick(); await breathe(userId, 600); }
      await advance(userId, HOUR);
    }
    expect(await balanceOf(userId)).toBe(5_000 - 500);
    const s = await trial.trialSummary();
    expect(s).toMatchObject({ billed_cents: 500, debited_cents: 500, cap_cents: 500, reconciles: true });
    expect(s.outcomes.key_total_cap_exceeded).toBeGreaterThanOrEqual(1);
  }, 120_000);

  it("a new calendar month resets the monitors' caps but not the 500 cents", async () => {
    const { userId } = await seedAccount(5_000);
    await startAndWait(userId);
    await makeDear(userId);
    await client`UPDATE monitors SET status = 'paused' WHERE user_id = ${userId} AND capability_slug <> 'uptime-check'`;
    setSwitch(`internal:${userId}`);
    // Two runs a month for four months would be 800 cents; the runner, not the
    // tick, because the tick would end the trial after a week.
    const billed: number[] = [];
    for (let month = 0; month < 4; month++) {
      for (let run = 0; run < 3; run++) {
        await runner.runMonitorTick();
        await advance(userId, HOUR);
      }
      billed.push(5_000 - (await balanceOf(userId)));
      await advance(userId, 32 * DAY);
      await client`UPDATE monitors SET status = 'active', pause_reason = NULL, paused_at = NULL, next_run_at = now() WHERE user_id = ${userId} AND capability_slug = 'uptime-check'`;
      await breathe(userId, 600);
    }
    expect(billed).toEqual([200, 400, 500, 500]);
  }, 120_000);

  it("ends unused after 14 days, so a late switch-on starts nothing", async () => {
    const { userId } = await seedAccount(1_000);
    await trial.startTrial();
    await advance(userId, 14 * DAY + 60);
    expect(await trial.startTrial()).toEqual({ refused: "trial_ended" });
    setSwitch(`internal:${userId}`);
    await tick();
    expect(await runsOf(userId)).toHaveLength(0);
    expect((await keysOf(userId))[0]!.revokedAt).not.toBeNull();
    expect((await monitorsOf(userId)).every((m) => m.status === "deleted")).toBe(true);
  }, 60_000);

  it("stop revokes the key and deletes the monitors, can be repeated, and is for good", async () => {
    const { userId } = await seedAccount(1_000);
    const mine = await seedAccount(1_000, `customer-${randomUUID()}@example.test`);
    const [theirs] = await db.insert(monitors).values({
      userId: mine.userId, capabilitySlug: "uptime-check", inputs: { url: "https://example.test" }, intervalSeconds: HOUR,
      maxPriceCents: 2, monthlyCapCents: 100, nextRunAt: new Date(),
    }).returning();
    await trial.startTrial();
    setSwitch(`internal:${userId}`);
    await tick();
    const spent = 1_000 - (await balanceOf(userId));
    for (let i = 0; i < 2; i++) {
      const res = await post({ action: "stop" });
      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-|@/);
      expect(JSON.parse(text)).toMatchObject({ summary: { state: "ended", billed_cents: spent, reconciles: true } });
    }
    expect((await keysOf(userId))[0]!.revokedAt).not.toBeNull();
    expect((await monitorsOf(userId)).every((m) => m.status === "deleted")).toBe(true);
    expect((await db.select().from(monitors).where(eq(monitors.id, theirs!.id)))[0]!.status).toBe("active");
    await advance(userId, HOUR);
    await tick();
    expect(1_000 - (await balanceOf(userId))).toBe(spent);
    expect(await (await post({ action: "start" })).json()).toMatchObject({ error: { code: "trial_ended" } });
    expect(await keysOf(userId)).toHaveLength(1);
  }, 60_000);

  it("a key revoked by hand ends the trial at the next tick", async () => {
    const { userId } = await seedAccount(1_000);
    await trial.startTrial();
    await client`UPDATE api_keys SET revoked_at = now() WHERE user_id = ${userId}`;
    setSwitch(`internal:${userId}`);
    await tick();
    expect(await runsOf(userId)).toHaveLength(0);
    expect((await monitorsOf(userId)).every((m) => m.status === "deleted")).toBe(true);
  }, 60_000);

  it("the helper addresses answer 404 unless a trial runs, and the receiver only takes a signed alert", async () => {
    const { signCallback, webhookSecretFor } = await import("../jobs/callbacks.js");
    const at = (path: string, init?: RequestInit) => app.request(`http://localhost/v1/internal/monitors-trial/${path}`, init);
    const alert = JSON.stringify({ event: "monitor.changed" });
    const signed = (userId: string, body = alert, t = Math.floor(Date.now() / 1000)) =>
      at("webhook", { method: "POST", body, headers: { "Strale-Signature": signCallback(webhookSecretFor(userId), t, alert), "Strale-Event-Id": randomUUID() } });
    const { userId } = await seedAccount(1_000);
    expect((await at("flip")).status).toBe(404);
    expect((await signed(userId)).status).toBe(404);

    await trial.startTrial();
    expect((await at("flip", { method: "HEAD" })).status).toBe(200);
    expect((await signed(userId)).status).toBe(204);
    expect((await signed(randomUUID())).status).toBe(401);
    expect((await signed(userId, JSON.stringify({ event: "monitor.paused" }))).status).toBe(401);
    expect((await signed(userId, alert, Math.floor(Date.now() / 1000) - 3_600)).status).toBe(401);
    expect((await at("webhook", { method: "POST", body: alert })).status).toBe(401);
    expect(lines.filter((l) => l.label === "monitors-trial-webhook")).toHaveLength(1);

    await trial.stopTrial();
    expect((await at("flip")).status).toBe(404);
    expect((await signed(userId)).status).toBe(404);
  }, 60_000);

  it("a tick whose end check fails runs nothing", async () => {
    const { userId } = await seedAccount(1_000);
    await trial.startTrial();
    await advance(userId, 14 * DAY + 60);
    setSwitch(`internal:${userId}`);
    await client`CREATE FUNCTION trial_test_refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'trial test'; END $$`;
    await client`CREATE TRIGGER trial_test_refuse BEFORE UPDATE OF revoked_at ON api_keys FOR EACH ROW EXECUTE FUNCTION trial_test_refuse()`;
    try {
      await expect(tick()).rejects.toThrow();
      expect(await runsOf(userId)).toHaveLength(0);
    } finally {
      await client`DROP TRIGGER trial_test_refuse ON api_keys`;
      await client`DROP FUNCTION trial_test_refuse()`;
    }
  }, 60_000);

  it("counts in no customer figure: revenue, ranking, the shared customer rule, the public last customer call", async () => {
    const own = await seedAccount(1_000);
    const customer = await seedAccount(1_000, `customer-${randomUUID()}@example.test`);
    await startAndWait(own.userId);
    setSwitch(`internal:${own.userId}`);
    const from = new Date(Date.now() - 60_000);
    await tick();
    const { externalCustomers } = await import("../metrics/populations.js");
    const { cashedCalls } = await import("../metrics/commercial.js");
    const { sellerRevenueBySlug, __resetSellerRankCache } = await import("../seller-rank.js");
    const read = async () => {
      __resetSellerRankCache();
      const mine = and(inArray(transactions.userId, [own.userId, customer.userId]));
      const counted = await db.execute(sql`SELECT t.user_id FROM transactions t WHERE ${externalCustomers("t")}
        AND t.user_id IN (${own.userId}::uuid, ${customer.userId}::uuid)`);
      const catalogue = (await (await app.request("http://localhost/v1/capabilities/uptime-check")).json()) as Record<string, unknown>;
      return {
        booked: (await db.select().from(transactions).where(mine)).length,
        counted: (counted as unknown as Array<{ user_id: string }>).map((r) => r.user_id),
        cash: (await cashedCalls(from, new Date(Date.now() + 60_000))).filter((c) => JSON.stringify(c).includes(own.userId) || JSON.stringify(c).includes(customer.userId)).length,
        ranked: (await sellerRevenueBySlug()).get("uptime-check") ?? 0,
        lastCustomerCall: ((catalogue.capability ?? catalogue) as Record<string, unknown>).last_customer_call_at,
      };
    };
    const trialOnly = await read();
    expect(trialOnly.booked).toBe(5);
    expect(trialOnly).toMatchObject({ counted: [], cash: 0, ranked: 0, lastCustomerCall: null });

    // The same call by a customer is seen by every one of them.
    const paid = await app.request("http://localhost/v1/do", {
      method: "POST", headers: { Authorization: `Bearer ${customer.apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ capability_slug: "uptime-check", inputs: { url: "https://example.test" }, max_price_cents: 2 }),
    });
    expect(paid.status).toBe(200);
    const both = await read();
    expect(both.counted).toEqual([customer.userId]);
    expect(both.cash).toBe(1);
    expect(both.ranked).toBe(2);
    expect(both.lastCustomerCall).not.toBeNull();
  }, 60_000);

  it("puts no Date or Buffer in a sql`` bind", async () => {
    const { userId } = await seedAccount(1_000);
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
    await trial.startTrial(wrapped);
    setSwitch(`internal:${userId}`);
    await runner.runMonitorTick({ db: wrapped });
    await trial.logTrialSummaryDaily(wrapped);
    await trial.activeTrial(wrapped);
    await advance(userId, 8 * DAY);
    expect(await trial.endTrialIfDue(wrapped)).toBe(true);
    await trial.stopTrial(wrapped);

    const params: unknown[] = [];
    const collect = (q: unknown) => {
      if (q instanceof SQL) q.queryChunks.forEach(collect);
      else if (!(q && typeof q === "object" && "value" in (q as object))) params.push(q);
    };
    executed.forEach(collect);
    expect(executed.length).toBeGreaterThan(20);
    expect(params.length).toBeGreaterThan(20);
    for (const p of params) expect(p instanceof Date || Buffer.isBuffer(p)).toBe(false);
  }, 60_000);
});
