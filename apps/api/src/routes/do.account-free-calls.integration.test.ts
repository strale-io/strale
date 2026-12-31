/**
 * An account's monthly free calls against a real Postgres (DEC-20261224-A):
 * the count is atomic, a call that is not billable costs nothing, and past the
 * allowance the ordinary paid path charges the list price or refuses.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray, like } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { limitStartNote, type StartDates } from "../lib/free-calls-start.js";
import { STATIC_FACTS } from "../lib/platform-facts.js";
import {
  users,
  wallets,
  walletTransactions,
  walletReservations,
  capabilities,
  transactions,
  rateLimitCounters,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "free-calls-secret-at-least-32-chars-long-0000";
  process.env.ADMIN_SECRET ??= "free-calls-admin-secret-at-least-32-chars-000";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_free_calls_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_free_calls_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();

// Hooks into the counter: run something after a free call was asked for, or
// make reading the counter fail from a given moment.
const counter = vi.hoisted(() => ({ afterReserve: null as (() => void) | null, readFails: null as (() => Promise<boolean>) | null }));
vi.mock("../lib/account-free-calls.js", async (original) => {
  const real = await original<typeof import("../lib/account-free-calls.js")>();
  return {
    ...real,
    reserveAccountFreeCall: async (...args: Parameters<typeof real.reserveAccountFreeCall>) => {
      const slot = await real.reserveAccountFreeCall(...args);
      counter.afterReserve?.();
      return slot;
    },
    readAccountFreeCalls: async (...args: Parameters<typeof real.readAccountFreeCalls>) => {
      if (await counter.readFails?.()) throw new Error("connection terminated unexpectedly");
      return real.readAccountFreeCalls(...args);
    },
  };
});
// When the limit starts. Past in most tests, so they do not depend on the day
// they run. No test here reads the dates in the code (account-free-calls.pglite.test.ts
// names those), so moving one does not break this file.
const STARTED: StartDates = { live: "2026-01-01T00:00:00.000Z", earlierAccounts: "2026-01-01T00:00:00.000Z" };
const JANUARY = "2027-01-01T00:00:00.000Z";
const ONE_DATE: StartDates = { live: JANUARY, earlierAccounts: JANUARY };
const start = vi.hoisted(() => ({ dates: undefined as StartDates | undefined }));
vi.mock("../lib/free-calls-start.js", async (original) => {
  const real = await original<typeof import("../lib/free-calls-start.js")>();
  return { ...real, limitStartsAt: (createdMs: number) => real.limitStartsAt(createdMs, start.dates) };
});
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

const LIMIT = STATIC_FACTS.free_tier_monthly_limit;
const PRICE = 5;
const START = 1_000;

const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
const nextMonth = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));

describeMaybe("an account's monthly free calls", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  const tag = randomUUID().slice(0, 8);
  const free = `fc-free-${tag}`;
  const other = `fc-other-${tag}`;
  const slow = `fc-slow-${tag}`;
  const paid = `fc-paid-${tag}`;
  const capIds: Record<string, string> = {};
  let runs = 0;
  let gate: Promise<void> | null = null;
  let userId = "";
  let walletId = "";
  let apiKey = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 20 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    for (const slug of [free, other, slow, paid]) {
      registerCapability(slug, async (input: any) => {
        runs++;
        if (gate) await gate;
        if (input.fail) throw new Error("'probe' is required.");
        if (input.empty) return { output: null, provenance: { source: "free-calls-test", fetched_at: new Date().toISOString() } } as any;
        return {
          output: { echo: input.probe ?? null, run: runs },
          provenance: { source: "free-calls-test", fetched_at: new Date().toISOString() },
        };
      });
    }
    ({ app } = await import("../app.js"));
    for (const slug of [free, other, slow, paid]) {
      capIds[slug] = randomUUID();
      await db.insert(capabilities).values({
        id: capIds[slug],
        slug,
        name: `Free call probe ${slug}`,
        description: `Seeded by the free call test ${slug}.`,
        category: "developer-tools",
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        priceCents: PRICE,
        isActive: true,
        isFreeTier: slug !== paid,
        avgLatencyMs: slug === slow ? 60_000 : 50,
        lifecycleState: "active",
        visible: true,
      });
    }
  }, 120_000);

  afterAll(async () => {
    const ids = Object.values(capIds);
    await db.delete(transactions).where(inArray(transactions.capabilityId, ids));
    await db.delete(capabilities).where(inArray(capabilities.id, ids));
    await client.end();
  });

  beforeEach(async () => {
    start.dates = STARTED;
    runs = 0;
    gate = null;
    userId = randomUUID();
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(users).values({
      id: userId,
      email: `free-calls-${userId}@example.test`,
      apiKeyHash: hashApiKey(apiKey),
      keyPrefix: getKeyPrefix(apiKey),
      maxSpendPerHourCents: 500,
    });
    const walletService = await import("../lib/wallet-service.js");
    const wallet = await db.transaction((tx) =>
      walletService.openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "free call test grant" }),
    );
    walletId = wallet.id;
  });

  afterEach(async () => {
    vi.useRealTimers();
    counter.afterReserve = counter.readFails = null;
    vi.unstubAllEnvs();
    await db.delete(rateLimitCounters).where(like(rateLimitCounters.bucketKey, `%${userId}%`));
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.userId, userId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
  });

  async function call(body: Record<string, unknown>, headers: Record<string, string> = {}) {
    const res = await app.request("http://localhost/v1/do", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, ...headers },
      body: JSON.stringify({ capability_slug: free, inputs: { probe: "x" }, max_price_cents: 100, ...body }),
    });
    return { status: res.status, headers: res.headers, body: (await res.json()) as any };
  }
  const key = (k: string) => ({ "Idempotency-Key": k });
  const counterKey = () => `free-tier:month:acct:${userId}`;

  async function setUsed(count: number, month = monthStart()) {
    await db
      .insert(rateLimitCounters)
      .values({ bucketKey: counterKey(), windowStart: month, count })
      .onConflictDoUpdate({ target: [rateLimitCounters.bucketKey, rateLimitCounters.windowStart], set: { count } });
  }
  async function used(month = monthStart()) {
    const [row] = await db.select({ count: rateLimitCounters.count }).from(rateLimitCounters)
      .where(and(eq(rateLimitCounters.bucketKey, counterKey()), eq(rateLimitCounters.windowStart, month)));
    return row?.count ?? 0;
  }
  async function balance() {
    const [row] = await db.select({ b: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId));
    return row!.b;
  }
  /** Fix the clock the code reads (Date only), so a test does not depend on the day it runs. */
  const setClock = (at: Date) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(at);
  };
  const midMonth = () => new Date(monthStart().getTime() + 14 * 86_400_000);
  const rows = () => db.select().from(transactions).where(eq(transactions.userId, userId));

  it("runs free and shows what is left, one allowance for all free tools", async () => {
    const a = await call({});
    expect(a.status).toBe(200);
    expect(a.body.result.price_cents).toBe(0);
    expect(a.body.free_calls).toEqual({
      monthly_limit: LIMIT, used: 1, remaining: LIMIT - 1, resets_at: nextMonth().toISOString(),
    });
    const b = await call({ capability_slug: other });
    expect(b.body.free_calls).toMatchObject({ used: 2, remaining: LIMIT - 2 });
    expect(await balance()).toBe(START);
  });

  describe("when the limit starts", () => {
    const FEBRUARY = "2027-02-01T00:00:00.000Z";
    const at = (iso: string, ms = 0) => new Date(Date.parse(iso) + ms);
    const created = (when: Date) => db.update(users).set({ createdAt: when }).where(eq(users.id, userId));
    const beforeStart = (iso: string) => ({ monthly_limit: LIMIT, limit_starts_at: iso, note: limitStartNote(iso) });
    const readBalance = async () => (await (await app.request("http://localhost/v1/wallet/balance", {
      headers: { Authorization: `Bearer ${apiKey}` },
    })).json()) as any;

    async function neitherCountedNorCharged(startsAt: string) {
      await setUsed(LIMIT);
      const ok = await call({ max_price_cents: PRICE });
      expect(ok.status).toBe(200);
      expect(ok.body.result.price_cents).toBe(0);
      expect(ok.body.free_calls).toEqual(beforeStart(startsAt));
      const failed = await call({ inputs: { fail: true } });
      expect(failed.body.details.free_calls).toEqual(beforeStart(startsAt));
      const dry = await call({ dry_run: true });
      expect(dry.body).toMatchObject({ price_cents: 0, would_be_charged: false, free_calls: beforeStart(startsAt) });
      expect((await readBalance()).free_calls).toEqual(beforeStart(startsAt));
      expect([await used(), await balance()]).toEqual([LIMIT, START]);
      expect((await rows()).map((r) => r.priceCents)).toEqual([0, 0]);
    }
    async function limitedFromZero() {
      const first = await call({});
      expect(first.body.free_calls).toMatchObject({ used: 1, remaining: LIMIT - 1 });
      expect((await readBalance()).free_calls).toMatchObject({ used: 1 });
      await setUsed(LIMIT);
      expect((await call({ max_price_cents: 1 })).status).toBe(402);
      expect(await balance()).toBe(START);
      expect((await call({})).body.result.price_cents).toBe(PRICE);
      expect(await balance()).toBe(START - PRICE);
    }

    describe.each([
      ["one date for every account", ONE_DATE],
      ["existing accounts moved to a later date", { live: JANUARY, earlierAccounts: FEBRUARY }],
    ])("%s", (_name, dates) => {
      const earlier = dates.earlierAccounts;
      beforeEach(async () => {
        start.dates = dates;
        await created(at(JANUARY, -86_400_000));
      });

      it("an existing account is neither counted nor charged before its start, and is told when that is", async () => {
        setClock(at(earlier, -1000));
        await neitherCountedNorCharged(earlier);
      });

      it("an existing account has the limit from its start, counted from zero", async () => {
        setClock(at(earlier, -1000));
        await call({});
        vi.setSystemTime(at(earlier));
        await limitedFromZero();
      });

      it("an account created at the start has the limit at once", async () => {
        await created(at(JANUARY));
        setClock(at(JANUARY));
        await limitedFromZero();
      });
    });

    it("no account is limited before the start, whatever its creation date says", async () => {
      start.dates = ONE_DATE;
      await created(at(JANUARY));
      setClock(at(JANUARY, -1000));
      await neitherCountedNorCharged(JANUARY);
    });

    it("a paid tool costs its price before the start", async () => {
      start.dates = ONE_DATE;
      setClock(at(JANUARY, -1000));
      expect((await call({ capability_slug: paid })).body).toMatchObject({ result: { price_cents: PRICE } });
    });
  });

  it("a paid tool neither uses nor shows free calls", async () => {
    const res = await call({ capability_slug: paid });
    expect(res.status).toBe(200);
    expect(res.body.free_calls).toBeUndefined();
    expect(await used()).toBe(0);
    expect(await balance()).toBe(START - PRICE);
  });

  it("calls made before the counter existed do not count", async () => {
    await db.insert(transactions).values(Array.from({ length: 5 }, () => ({
      userId, capabilityId: capIds[free], status: "completed", input: {}, priceCents: 0,
    })));
    expect((await call({})).body.free_calls.used).toBe(1);
  });

  it("the call after the last free one costs the list price, through the wallet", async () => {
    await setUsed(LIMIT - 1);
    const last = await call({});
    expect(last.body.result.price_cents).toBe(0);
    expect(last.body.free_calls).toMatchObject({ used: LIMIT, remaining: 0 });
    expect(await balance()).toBe(START);

    const charged = await call({ inputs: { probe: "y" } });
    expect(charged.status).toBe(200);
    expect(charged.body.result.price_cents).toBe(PRICE);
    expect(charged.body.result.wallet_balance_cents).toBe(START - PRICE);
    expect(charged.headers.get("X-Cost-Cents")).toBe(String(PRICE));
    expect(charged.body.free_calls).toMatchObject({ used: LIMIT, remaining: 0 });
    expect(await balance()).toBe(START - PRICE);

    const all = await rows();
    const byId = (id: string) => all.find((r) => r.id === id)!;
    expect(byId(last.body.result.transaction_id)).toMatchObject({ priceCents: 0, status: "completed", isFreeTier: false });
    expect(byId(charged.body.result.transaction_id)).toMatchObject({ priceCents: PRICE, status: "completed", isFreeTier: false });
    const debits = await db.select().from(walletTransactions).where(eq(walletTransactions.referenceId, charged.body.result.transaction_id));
    expect(debits.map((d) => d.amountCents)).toEqual([-PRICE]);

    // Neither row can be read by someone who only knows its id.
    for (const id of [last, charged].map((r) => r.body.result.transaction_id)) {
      const anonymous = await app.request(`http://localhost/v1/transactions/${id}`);
      expect([401, 404]).toContain(anonymous.status);
      expect(await anonymous.text()).not.toContain('"echo"');
    }
  });

  it("10 calls at once with 3 free calls left: 3 are free, 7 are charged, none lost", async () => {
    await setUsed(LIMIT - 3);
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => call({ inputs: { probe: `p${i}` } })));
    expect(res.map((r) => r.status)).toEqual(Array(10).fill(200));
    expect(res.filter((r) => r.body.result.price_cents === 0)).toHaveLength(3);
    expect(await used()).toBe(LIMIT);
    expect(await balance()).toBe(START - 7 * PRICE);
  });

  it("10 calls at once with a maximum below the price: 3 run, 7 are refused uncharged", async () => {
    await setUsed(LIMIT - 3);
    const res = await Promise.all(Array.from({ length: 10 }, (_, i) => call({ inputs: { probe: `p${i}` }, max_price_cents: 1 })));
    expect(res.filter((r) => r.status === 200)).toHaveLength(3);
    expect(res.filter((r) => r.status === 402)).toHaveLength(7);
    expect(await used()).toBe(LIMIT);
    expect(await balance()).toBe(START);
    expect(await rows()).toHaveLength(3);
    expect(runs).toBe(3);
  });

  it("a failed call gives its free call back", async () => {
    await setUsed(10);
    const res = await call({ inputs: { fail: true } });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.details.free_calls).toMatchObject({ used: 10, remaining: LIMIT - 10 });
    expect(await used()).toBe(10);
    expect((await rows()).map((r) => r.status)).toEqual(["failed"]);
  });

  it("an answer that is not billable gives its free call back, and costs nothing past the allowance", async () => {
    expect((await call({ inputs: { empty: true } })).status).toBeGreaterThanOrEqual(400);
    expect(await used()).toBe(0);
    await setUsed(LIMIT);
    for (const inputs of [{ empty: true }, { fail: true }]) {
      const res = await call({ inputs });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.body.details.free_calls.remaining).toBe(0);
    }
    expect([await used(), await balance()]).toEqual([LIMIT, START]);
    expect((await rows()).every((r) => r.status === "failed")).toBe(true);
  });

  it("concurrent failures at the end of the allowance lose no free calls", async () => {
    await setUsed(LIMIT - 3);
    await Promise.all(Array.from({ length: 3 }, () => call({ inputs: { fail: true } })));
    expect(await used()).toBe(LIMIT - 3);
  });

  it("gives a free call back to the month it was taken from", async () => {
    const lastMonth = monthStart(new Date(monthStart().getTime() - 1));
    await setUsed(7, lastMonth);
    await setUsed(3);
    const { returnAccountFreeCalls } = await import("../lib/account-free-calls.js");
    await db.transaction((tx) => returnAccountFreeCalls(tx, userId, lastMonth));
    expect([await used(lastMonth), await used()]).toEqual([6, 3]);
  });

  it("a call that fails after the month turned gives its free call back to the month it began in", async () => {
    const began = monthStart();
    const next = nextMonth();
    setClock(new Date(next.getTime() - 1000));
    await setUsed(7, began);
    await setUsed(3, next);
    let open!: () => void;
    gate = new Promise((r) => { open = r; });
    const failing = call({ inputs: { fail: true } });
    await expect.poll(() => runs, { timeout: 10_000 }).toBe(1);
    expect([await used(began), await used(next)]).toEqual([8, 3]);
    vi.setSystemTime(new Date(next.getTime() + 1000));
    open();
    const res = await failing;
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.body.details.free_calls).toMatchObject({ used: 7, resets_at: next.toISOString() });
    expect([await used(began), await used(next)]).toEqual([7, 3]);
  });

  it("a call refused its free call as the month turns is told about that month, not the next", async () => {
    const next = nextMonth();
    const lastSecond = new Date(next.getTime() - 1000);
    const turn = () => { vi.setSystemTime(new Date(next.getTime() + 1000)); };
    setClock(lastSecond);
    await setUsed(LIMIT);
    counter.afterReserve = turn;
    const refused = await call({ max_price_cents: 1 });
    expect(refused.status).toBe(402);
    expect(refused.body.details.free_calls).toMatchObject({ used: LIMIT, remaining: 0, resets_at: next.toISOString() });
    vi.setSystemTime(lastSecond);
    const charged = await call({});
    expect(charged.body.result.price_cents).toBe(PRICE);
    expect(charged.body.free_calls).toMatchObject({ used: LIMIT, remaining: 0, resets_at: next.toISOString() });
  });

  it("once the money is taken, a failing counter read cannot turn the answer into an error", async () => {
    await setUsed(LIMIT);
    counter.readFails = async () => (await balance()) < START;
    for (const [n, slug] of [[1, free], [2, slow]] as const) {
      const res = await call({ capability_slug: slug });
      expect(res.status).toBe(slug === slow ? 202 : 200);
      expect(res.body.free_calls).toMatchObject({ used: LIMIT, remaining: 0 });
      expect(await balance()).toBe(START - n * PRICE);
    }
    expect(await rows()).toHaveLength(2);
  });

  it("last month's use does not count this month", async () => {
    await setUsed(LIMIT, monthStart(new Date(monthStart().getTime() - 1)));
    expect((await call({})).body.free_calls.used).toBe(1);
  });

  it("free calls held by a process that died come back before anyone is charged", async () => {
    setClock(midMonth());
    await setUsed(LIMIT);
    const old = new Date(Date.now() - 20 * 60_000);
    const stuck = [randomUUID(), randomUUID()];
    await db.insert(transactions).values(stuck.map((id) => ({
      id, userId, capabilityId: capIds[free], status: "executing", input: {}, priceCents: 0, createdAt: old,
    })));
    const res = await call({ max_price_cents: 1 });
    expect(res.status).toBe(200);
    expect(res.body.result.price_cents).toBe(0);
    expect(await used()).toBe(LIMIT - 1);
    const closed = await db.select({ status: transactions.status }).from(transactions).where(inArray(transactions.id, stuck));
    expect(closed.map((r) => r.status)).toEqual(["failed", "failed"]);
  });

  it("a call that fails after its free call was reclaimed does not give back a second one", async () => {
    setClock(midMonth());
    const old = new Date(Date.now() - 20 * 60_000);
    await setUsed(LIMIT - 1);
    let open!: () => void;
    gate = new Promise((r) => { open = r; });
    const late = call({ inputs: { fail: true } });
    await expect.poll(() => runs, { timeout: 10_000 }).toBe(1);
    await db.update(transactions).set({ createdAt: old }).where(eq(transactions.userId, userId));
    gate = null;
    expect((await call({ max_price_cents: 1 })).body.result.price_cents).toBe(0);
    expect(await used()).toBe(LIMIT);
    open();
    expect((await late).status).toBeGreaterThanOrEqual(400);
    expect(await used()).toBe(LIMIT);
  });

  it("does not reclaim a call that is still running", async () => {
    await setUsed(LIMIT);
    await db.insert(transactions).values({ userId, capabilityId: capIds[free], status: "executing", input: {}, priceCents: 0 });
    expect((await call({ max_price_cents: 1 })).status).toBe(402);
    expect(await used()).toBe(LIMIT);
  });

  describe("refusals charge nothing and say what to do", () => {
    beforeEach(() => setUsed(LIMIT));
    afterEach(async () => {
      expect(await balance()).toBeGreaterThanOrEqual(0);
      expect(runs).toBe(0);
    });

    it("the maximum is below the price", async () => {
      const res = await call({ max_price_cents: PRICE - 1 });
      expect(res.status).toBe(402);
      expect(res.body.error_code).toBe("budget_exceeded");
      expect(res.body.message).toContain(`${LIMIT} free calls`);
      expect(res.body.message).toContain(nextMonth().toISOString());
      expect(res.body.message).toContain("€0.05");
      expect(res.body.details).toMatchObject({
        actual_price_cents: PRICE,
        max_price_cents: PRICE - 1,
        free_calls: { monthly_limit: LIMIT, used: LIMIT, remaining: 0, resets_at: nextMonth().toISOString() },
      });
      expect(res.body.details.fix).toContain(`'max_price_cents' of ${PRICE} or more`);
      expect(await balance()).toBe(START);
      expect(await rows()).toHaveLength(0);
    });

    it("no maximum at all is refused, as for every tool", async () => {
      const res = await call({ max_price_cents: undefined });
      expect(res.status).toBe(400);
      expect(await balance()).toBe(START);
    });

    it("the wallet is empty", async () => {
      await db.update(wallets).set({ balanceCents: 0 }).where(eq(wallets.id, walletId));
      const res = await call({});
      expect(res.status).toBe(402);
      expect(res.body.error_code).toBe("insufficient_balance");
      expect(res.body.message).toContain("free calls this month are used up");
      expect(res.body.details.free_calls.remaining).toBe(0);
      expect(await balance()).toBe(0);
    });

    it("the account's hourly cap is 0", async () => {
      await db.update(users).set({ maxSpendPerHourCents: 0 }).where(eq(users.id, userId));
      const res = await call({});
      expect([402, 403, 429]).toContain(res.status);
      expect(res.body.details.free_calls.remaining).toBe(0);
      expect(await balance()).toBe(START);
    });
  });

  it("an hourly cap of 0 does not stop the free calls", async () => {
    await db.update(users).set({ maxSpendPerHourCents: 0 }).where(eq(users.id, userId));
    expect((await call({})).status).toBe(200);
  });

  // A replay is the recorded transaction, flat, without `free_calls`.
  describe("retry with the same Idempotency-Key", () => {
    it("of a free call: same answer, no free call used, also after the allowance is gone", async () => {
      const first = await call({}, key("k1"));
      await setUsed(LIMIT);
      const again = await call({}, key("k1"));
      expect(again.status).toBe(200);
      expect(again.body.transaction_id).toBe(first.body.result.transaction_id);
      expect(again.body.output).toEqual(first.body.result.output);
      expect(again.body.price_cents).toBe(0);
      expect(again.body.meta.idempotency_replay).toBeTruthy();
      expect([runs, await used(), await balance()]).toEqual([1, LIMIT, START]);
    });

    it("of a charged call: not charged again, and uses no free call after a month change", async () => {
      await setUsed(LIMIT);
      const first = await call({}, key("k2"));
      expect(first.body.result.price_cents).toBe(PRICE);
      await setUsed(0); // the next month: nothing used yet
      const again = await call({}, key("k2"));
      expect(again.body.transaction_id).toBe(first.body.result.transaction_id);
      expect(again.body.price_cents).toBe(PRICE);
      expect([runs, await used(), await balance()]).toEqual([1, 0, START - PRICE]);
    });

    it("is answered from the record even with a lower maximum", async () => {
      await setUsed(LIMIT);
      const first = await call({}, key("k3"));
      const again = await call({ max_price_cents: PRICE }, key("k3"));
      expect(again.body.transaction_id).toBe(first.body.result.transaction_id);
      expect(await balance()).toBe(START - PRICE);
    });

    it("sent many times at once around the last free call: one run, one slot, no charge", async () => {
      await setUsed(LIMIT - 1);
      let open!: () => void;
      gate = new Promise((r) => { open = r; });
      const all = Array.from({ length: 8 }, () => call({}, key("k4")));
      await new Promise((r) => setTimeout(r, 1_500));
      open();
      const res = await Promise.all(all);
      expect(res.filter((r) => r.status === 200 && !r.body.meta?.idempotency_replay)).toHaveLength(1);
      expect([runs, await used(), await balance()]).toEqual([1, LIMIT, START]);
      expect(await rows()).toHaveLength(1);
    });

    it("that waited for the last free call is answered from the record, not refused for its price", async () => {
      await setUsed(LIMIT - 1);
      // Hold the counter so both calls are past the first look for the key.
      let release!: () => void;
      const held = new Promise<void>((r) => { release = r; });
      let locked!: () => void;
      const isLocked = new Promise<void>((r) => { locked = r; });
      const holding = db.transaction(async (tx) => {
        await tx.select().from(rateLimitCounters).where(eq(rateLimitCounters.bucketKey, counterKey())).for("update");
        locked();
        await held;
      });
      await isLocked;
      const both = [1, 2].map(() => call({ max_price_cents: 1 }, key("k5")));
      await expect.poll(async () => {
        const [row] = await client`SELECT count(*)::int AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%rate_limit_counters%'`;
        return row!.n;
      }, { timeout: 10_000 }).toBe(2);
      release();
      await holding;
      const statuses = (await Promise.all(both)).map((r) => r.status);
      expect(statuses).toContain(200);
      // The other is the recorded answer, or "still running" if it came first.
      expect(statuses.filter((s) => s !== 200 && s !== 409)).toEqual([]);
      expect([runs, await used(), await balance()]).toEqual([1, LIMIT, START]);
    });
  });

  describe("dry_run", () => {
    it("says a call would be free, and takes nothing", async () => {
      const res = await call({ dry_run: true, max_price_cents: 1 });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        dry_run: true, price_cents: 0, would_be_charged: false, list_price_cents: PRICE, free_calls: { used: 0, remaining: LIMIT },
      });
      expect(await used()).toBe(0);
    });

    it("says a call would be charged, and refuses a maximum below the price", async () => {
      await setUsed(LIMIT);
      const res = await call({ dry_run: true });
      expect(res.body).toMatchObject({ price_cents: PRICE, would_be_charged: true, free_calls: { remaining: 0 } });
      expect((await call({ dry_run: true, max_price_cents: 1 })).status).toBe(402);
      expect([await balance(), runs]).toEqual([START, 0]);
    });
  });

  it("a slow tool is free on the spot, then charged with a 202", async () => {
    const a = await call({ capability_slug: slow });
    expect([a.status, a.body.result.price_cents]).toEqual([200, 0]);
    await setUsed(LIMIT);
    const b = await call({ capability_slug: slow });
    expect(b.status).toBe(202);
    expect(b.body.free_calls.remaining).toBe(0);
    expect(await balance()).toBe(START - PRICE);
    // Let the background run finish before the rows are removed.
    await vi.waitFor(async () => expect((await rows()).every((r) => r.status === "completed")).toBe(true), { timeout: 10_000 });
  });

  it("by task: the same allowance, and the same refusal after it", async () => {
    const byTask = { capability_slug: undefined, task: free, category: "developer-tools" };
    const first = await call(byTask);
    expect(first.body.result.capability_used).toBe(free);
    expect(first.body.free_calls.used).toBe(1);
    await setUsed(LIMIT);
    expect((await call({ ...byTask, max_price_cents: 1 })).body.error_code).toBe("budget_exceeded");
    expect((await call(byTask)).body.result.price_cents).toBe(PRICE);
  });

  describe("other ways in, without a maximum from the caller", () => {
    beforeEach(() => {
      vi.stubGlobal("fetch", (url: string | URL | Request, init?: RequestInit) => app.request(url as string, init));
    });
    afterEach(() => vi.unstubAllGlobals());

    const a2a = async (params: Record<string, unknown> = {}) => {
      const res = await app.request("http://localhost/a2a", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "message/send",
          params: { skillId: free, message: { role: "user", parts: [{ kind: "data", data: { probe: "x" } }] }, ...params },
        }),
      });
      return JSON.stringify(await res.json());
    };
    const mcp = async (path: string, args: Record<string, unknown> = {}) => {
      const res = await app.request(`http://localhost${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          jsonrpc: "2.0", id: 1, method: "tools/call",
          params: { name: "strale_execute", arguments: { slug: free, inputs: { probe: "x" }, ...args } },
        }),
      });
      return res.text();
    };

    it("A2A: free, then refused uncharged, then charged when a maximum is sent", async () => {
      expect(await a2a()).toContain(`"used":1`);
      await setUsed(LIMIT);
      const refused = await a2a();
      expect(refused).toContain("params.max_price_cents");
      expect(refused).toContain("€0.05");
      expect(await balance()).toBe(START);
      expect(await a2a({ max_price_cents: PRICE })).toContain(`"price_cents":${PRICE}`);
      expect(await balance()).toBe(START - PRICE);
    });

    it("hosted MCP: free, then refused uncharged, then charged when a maximum is sent", async () => {
      expect(await mcp("/mcp")).toContain("free_calls");
      expect(await used()).toBe(1);
      await setUsed(LIMIT);
      const refused = await mcp("/mcp");
      expect(refused).toContain("max_price_cents");
      expect(refused).toContain("€0.05");
      expect(await balance()).toBe(START);
      await mcp("/mcp", { max_price_cents: PRICE });
      expect(await balance()).toBe(START - PRICE);
    });
  });

  it("GET /v1/wallet/balance shows the free calls left", async () => {
    await setUsed(12);
    const res = await app.request("http://localhost/v1/wallet/balance", { headers: { Authorization: `Bearer ${apiKey}` } });
    expect(((await res.json()) as any).free_calls).toEqual({
      monthly_limit: LIMIT, used: 12, remaining: LIMIT - 12, resets_at: nextMonth().toISOString(),
    });
  });

  it("the batch route still refuses free tools", async () => {
    const res = await app.request("http://localhost/v1/do/batch", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}`, ...key("batch-1") },
      body: JSON.stringify({ capability_slug: free, items: [{ probe: "x" }], inputs: [{ probe: "x" }], max_price_cents: 100, max_total_price_cents: 100 }),
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect([await used(), await balance(), runs]).toEqual([0, START, 0]);
  });

  it.each([
    ["an account created before the start", "2026-05-01T00:00:00.000Z"],
    ["an account created after it", "2027-01-15T00:00:00.000Z"],
  ])("switched off: %s has free calls again and is told of no limit", async (_name, createdAt) => {
    start.dates = ONE_DATE;
    setClock(new Date("2027-01-20T12:00:00.000Z"));
    await db.update(users).set({ createdAt: new Date(createdAt) }).where(eq(users.id, userId));
    await setUsed(LIMIT);
    expect((await call({ max_price_cents: 1 })).status).toBe(402);
    vi.stubEnv("STRALE_ACCOUNT_FREE_CALL_LIMIT", "off");
    const res = await call({ max_price_cents: 1 });
    expect(res.status).toBe(200);
    expect(res.body.result.price_cents).toBe(0);
    const failed = await call({ inputs: { fail: true } });
    const dry = await call({ dry_run: true });
    expect(dry.body).toMatchObject({ price_cents: 0, would_be_charged: false });
    const wallet = await app.request("http://localhost/v1/wallet/balance", { headers: { Authorization: `Bearer ${apiKey}` } });
    for (const body of [res.body, failed.body, dry.body, await wallet.json()]) {
      expect(JSON.stringify(body)).not.toMatch(/free_calls|free calls|monthly.limit/i);
    }
    expect([await used(), await balance()]).toEqual([LIMIT, START]);
  });
});
