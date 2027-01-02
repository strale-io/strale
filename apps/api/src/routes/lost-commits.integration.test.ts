/**
 * The database commits the end of a call, and the connection breaks before we
 * hear so. To the code it looks like a write that failed. The caller has paid
 * all the same, so nothing may say "not charged" before the record is read.
 *
 * Every rail runs through its real route against a real database. Only the tool,
 * the payment facilitator and the broken connection (test-support/lossy-database.ts)
 * are ours.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray, or } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { lossyDatabase } from "../test-support/lossy-database.js";
import { getKeyPrefix, hashApiKey } from "../lib/auth.js";
import { batchOrders, capabilities, solutionSteps, solutions, sourceHealth, transactionQuality, transactions, users, walletReservations, wallets, walletTransactions, x402OrphanSettlements, x402SettlementIntents } from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "lost-commits-secret-at-least-32-chars-long-0";
  process.env.ADMIN_SECRET ??= "lost-commits-admin-secret-at-least-32-chars-0";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_lost_commits_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_lost_commits_placeholder";
}

const chain = vi.hoisted(() => ({ settlementId: "" }));
vi.mock("../lib/x402-gateway.js", async (original) => ({
  ...await original<typeof import("../lib/x402-gateway.js")>(),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: async () => ({ valid: true, settlementId: chain.settlementId }),
}));

const logged = vi.hoisted(() => ({ hook: (_label: string) => {} }));
vi.mock("../lib/log.js", async (original) => {
  const real = await original<typeof import("../lib/log.js")>();
  return { ...real, logError: (...args: Parameters<typeof real.logError>) => { logged.hook(args[0]); real.logError(...args); } };
});

const notKept = vi.hoisted(() => ({ slug: "" }));
vi.mock("../lib/not-kept-outputs.js", async (original) => {
  const real = await original<typeof import("../lib/not-kept-outputs.js")>();
  return { ...real, outputForPersistence: (slug: string, output: unknown) => (slug === notKept.slug ? { answer_not_kept: true } : real.outputForPersistence(slug, output)) };
});

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
const START = 1_000;
const PRICE = 5;
const BUNDLE_PRICE = 250;
const ANSWER = "the answer that was paid for";
/** The write that ends a call, on every rail. */
const THE_END = /^update "transactions" set .*"completed_at" = /s;

describeMaybe("a call whose last commit succeeds without us hearing it", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let line: Awaited<ReturnType<typeof lossyDatabase>>;
  const tag = randomUUID().slice(0, 8);
  const tools = { free: `lost-free-${tag}`, paid: `lost-paid-${tag}`, job: `lost-job-${tag}` };
  const solution = { id: randomUUID(), slug: `lost-solution-${tag}` };
  const userId = randomUUID();
  const walletId = randomUUID();
  const newKey = () => `sk_live_${randomUUID().replace(/-/g, "")}`;
  let apiKey = newKey();
  let whenToolEnds = () => {};
  let runs = 0;

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    line = await lossyDatabase(DATABASE_URL_TEST!);
    process.env.DATABASE_URL = line.url;
    const { registerCapability } = await import("../capabilities/index.js");
    for (const slug of Object.values(tools)) {
      registerCapability(slug, async (input: any) => {
        runs++;
        whenToolEnds();
        if (input.fail) throw new Error("the source refused");
        return { output: { ok: ANSWER }, provenance: { source: "lost-commits-test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
    await db.insert(users).values({ id: userId, email: `lost-${tag}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    await db.insert(wallets).values({ id: walletId, userId, balanceCents: START });
    await db.insert(capabilities).values(Object.entries(tools).map(([kind, slug]) => ({
      slug, name: `Lost ${kind}`, description: "Seeded by the lost commit test.", category: "developer-tools",
      inputSchema: { type: "object", properties: { fail: { type: "boolean" } } }, outputSchema: { type: "object" }, priceCents: PRICE,
      isActive: true, visible: true, isFreeTier: kind === "free", avgLatencyMs: kind === "job" ? 20_000 : 50, lifecycleState: "active",
      transparencyTag: "algorithmic", x402Enabled: kind === "paid", x402PriceUsd: 0.06,
    })));
    await db.insert(solutions).values({
      id: solution.id, slug: solution.slug, name: "Lost solution", description: "Seeded by the lost commit test.", category: "compliance",
      priceCents: BUNDLE_PRICE, componentSumCents: PRICE, valueTier: "standard", maintenanceLevel: "low", geography: "EU",
      inputSchema: { type: "object", properties: { fail: { type: "boolean" } } }, isActive: true, x402Enabled: true, x402PriceUsd: 2.75,
    });
    await db.insert(solutionSteps).values({ solutionId: solution.id, capabilitySlug: tools.paid, stepOrder: 1, inputMap: { fail: "$input.fail" } });
    const { __resetX402CacheForTests } = await import("./x402-gateway-v2.js");
    __resetX402CacheForTests();
  }, 120_000);

  let payment = "";
  let before = 0;
  beforeEach(async () => {
    // The routes limit reads per second, and these tests are quicker than that. A new key is not enough:
    // an account's first key shares the account's count.
    (await import("../lib/rate-limit.js")).__resetRateLimitsForTests();
    apiKey = newKey();
    await db.update(users).set({ apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) }).where(eq(users.id, userId));
    payment = `lost-payment-${randomUUID()}`;
    chain.settlementId = `lost-settlement-${randomUUID()}`;
    key = `lost-${randomUUID()}`;
    runs = 0;
    before = line.lost();
    whenToolEnds = () => line.loseNext(THE_END);
  });

  afterEach(async () => {
    line.heal();
    logged.hook = () => {};
    notKept.slug = "";
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.update(wallets).set({ balanceCents: START }).where(eq(wallets.id, walletId));
    await db.delete(batchOrders).where(eq(batchOrders.userId, userId));
    await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.settlementId, chain.settlementId));
    await db.delete(x402OrphanSettlements).where(eq(x402OrphanSettlements.settlementId, chain.settlementId));
    for (const row of await records()) await db.delete(transactions).where(eq(transactions.id, row.id));
    await db.delete(sourceHealth).where(inArray(sourceHealth.capabilitySlug, Object.values(tools)));
  });

  afterAll(async () => {
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solution.id));
    await db.delete(solutions).where(eq(solutions.id, solution.id));
    await db.delete(capabilities).where(inArray(capabilities.slug, Object.values(tools)));
    await client.end();
    await line.close();
  });

  const send = async (path: string, body: unknown, headers: Record<string, string>): Promise<Response> => {
    const res = await app.request(`http://localhost${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.1", ...headers }, body: JSON.stringify(body),
    });
    if (res.status !== 429) return res;
    await new Promise((resolve) => setTimeout(resolve, 1_000)); // ten calls a second for each key
    return send(path, body, headers);
  };
  let key = "";
  const asAccount = (path: string, body: unknown) => send(path, body, { Authorization: `Bearer ${apiKey}`, "Idempotency-Key": key });
  const paying = (path: string, body: unknown) => send(path, body, { "X-PAYMENT": payment });
  const single = (slug: string) => (fail: boolean) => asAccount("/v1/do", { capability_slug: slug, inputs: { fail }, max_price_cents: PRICE });

  const WALLET = {
    "a free call": [0, single(tools.free)],
    "a paid call": [PRICE, single(tools.paid)],
    "a job": [PRICE, single(tools.job)],
    "a call in a batch": [PRICE, (fail: boolean) => asAccount("/v1/do/batch", { capability_slug: tools.paid, inputs: [{ fail }], max_total_price_cents: PRICE })],
    "a bundle": [BUNDLE_PRICE, (fail: boolean) => asAccount(`/v1/solutions/${solution.slug}/execute`, { inputs: { fail } })],
  } as const;
  const X402 = {
    "x402 on /v1/do": [PRICE, (fail: boolean) => paying("/v1/do", { capability_slug: tools.paid, inputs: { fail }, max_price_cents: PRICE })],
    "x402 on a tool": [PRICE, (fail: boolean) => paying(`/x402/${tools.paid}`, { fail })],
    "x402 on a bundle": [BUNDLE_PRICE, (fail: boolean) => paying(`/x402/solutions/${solution.slug}`, { fail })],
  } as const;
  const wallet = Object.entries(WALLET).map(([way, [price, call]]) => [way, price, call] as const);
  const x402 = Object.entries(X402).map(([way, [price, call]]) => [way, price, call] as const);

  const records = async () => {
    const ours = await db.select({ id: capabilities.id }).from(capabilities).where(inArray(capabilities.slug, Object.values(tools)));
    return db.select().from(transactions)
      .where(or(inArray(transactions.capabilityId, ours.map((t) => t.id)), eq(transactions.solutionSlug, solution.slug)));
  };
  const balance = async () => (await db.select().from(wallets).where(eq(wallets.id, walletId)))[0]!.balanceCents;
  const ended = async () => {
    const { getInflightTaskCount } = await import("../lib/shutdown.js");
    await vi.waitFor(() => expect(getInflightTaskCount()).toBe(0), 15_000);
  };

  it.each(wallet)("%s is answered and charged as recorded", async (way, price, call) => {
    const res = await call(false);
    const told = await res.json() as any;
    await ended();
    expect(line.lost() - before).toBe(1);
    const [row, ...more] = await records();
    expect(more).toEqual([]);
    expect(row).toMatchObject({ status: "completed", output: way === "a bundle" ? { [tools.paid]: { ok: ANSWER } } : { ok: ANSWER } });
    expect(await balance()).toBe(START - price);
    if (way === "a job") {
      expect(res.status).toBe(202);
      // Nor is the lost commit put down to the tool.
      await vi.waitFor(async () => {
        const quality = await db.select().from(transactionQuality).where(eq(transactionQuality.transactionId, row!.id));
        expect(quality).toMatchObject([{ errorType: null }]);
      }, 5_000);
      const health = await db.select().from(sourceHealth).where(eq(sourceHealth.capabilitySlug, tools.job));
      expect(health.reduce((failures, h) => failures + h.totalFailures, 0)).toBe(0);
      return;
    }
    expect({ status: res.status, told }).toMatchObject({ status: 200 });
    expect(JSON.stringify(told)).toContain(ANSWER);
    expect(told).toMatchObject(way === "a call in a batch"
      ? { charged_cents: price, released_cents: 0, wallet_balance_cents: START - price, results: [{ status: "completed", transaction_id: row!.id }] }
      : { result: { transaction_id: row!.id, price_cents: price, wallet_balance_cents: START - price } });
  }, 60_000);

  it.each(wallet)("%s whose tool failed is not charged, and says so", async (way, _price, call) => {
    const res = await call(true);
    const told = await res.json() as any;
    await ended();
    expect(line.lost() - before).toBe(1);
    expect(await records()).toMatchObject([{ status: "failed" }]);
    expect(await balance()).toBe(START);
    if (way === "a job") {
      // What follows the write still happens.
      await vi.waitFor(async () => {
        const [job] = await records();
        expect(await db.select().from(transactionQuality).where(eq(transactionQuality.transactionId, job!.id))).toMatchObject([{ errorType: expect.any(String) }]);
      }, 5_000);
      return;
    }
    expect(JSON.stringify(told)).not.toContain(ANSWER);
    if (way === "a call in a batch") {
      expect(told).toMatchObject({ charged_cents: 0, wallet_balance_cents: START, results: [{ error: { error_code: "execution_failed" } }] });
      return;
    }
    // The code for "ran, failed, not charged", and not the one for "we do not know".
    expect(told.error_code ?? told.result?.status).toBe(way === "a bundle" ? "failed" : "execution_failed");
    expect(JSON.stringify(told)).toMatch(/not charged|refunded/);
  }, 60_000);

  it.each(x402)("%s is answered, and nobody is sent after a refund", async (_way, price, call) => {
    const res = await call(false);
    expect(line.lost() - before).toBe(1);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(ANSWER);
    expect(await records()).toMatchObject([{ status: "completed", priceCents: price, x402SettlementId: chain.settlementId }]);
    expect(await db.select().from(x402OrphanSettlements).where(eq(x402OrphanSettlements.settlementId, chain.settlementId))).toEqual([]);
    expect(runs).toBe(1);
  }, 60_000);

  it("a free call without an account is answered", async () => {
    const res = await send("/v1/do", { capability_slug: tools.free, inputs: {} }, {});
    expect(line.lost() - before).toBe(1);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(ANSWER);
    expect(await records()).toMatchObject([{ status: "completed" }]);

    whenToolEnds = () => line.loseNext(THE_END);
    const failed = await send("/v1/do", { capability_slug: tools.free, inputs: { fail: true } }, {});
    expect(await failed.text()).toContain("the source refused");
  }, 60_000);

  it.each(["for a moment", "until the call is over"])("a free call without an account whose record cannot be read %s is not called a failure of the tool", async (how) => {
    whenToolEnds = () => line.loseNext(THE_END, { thenDown: true });
    if (how === "for a moment") logged.hook = (label) => { if (label === "call-end-not-confirmed") line.heal(); };
    const res = await send("/v1/do", { capability_slug: tools.free, inputs: {} }, {});
    const told = await res.json() as any;
    line.heal();
    const [row] = await records();
    expect(row).toMatchObject({ status: "completed", priceCents: 0 });
    expect(res.status).toBe(500);
    expect(told).toMatchObject({
      error_code: "transaction_finalization_failed",
      message: "The answer to this call could not be sent. You were not charged.",
      details: { retryable: true, transaction_id: row!.id, fix: "Send the call again." },
    });
  }, 60_000);

  it.each(x402)("%s whose tool failed takes no payment", async (_way, _price, call) => {
    const res = await call(true);
    expect(line.lost() - before).toBe(1);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await res.text()).toContain("the source refused");
    expect(await records()).toMatchObject([{ status: "failed", x402SettlementId: null }]);
  }, 60_000);

  // The database took the money, and after that every connection breaks: neither the record nor the wallet can be read.
  it.each(wallet.filter(([way]) => way !== "a job"))("%s says that the charge is not known when the record cannot be read", async (way, price, call) => {
    whenToolEnds = () => line.loseNext(THE_END, { thenDown: true });
    const res = await call(false);
    const told = await res.json() as any;
    expect(line.lost() - before).toBe(1);
    line.heal();
    const [row] = await records();
    expect(row).toMatchObject({ status: "completed" });
    expect(await balance()).toBe(START - price);

    const batch = way === "a call in a batch";
    expect(res.status).toBe(500);
    expect(told).toMatchObject({
      error_code: "internal_error", // our clients keep the key and say that it may have been charged
      message: batch
        ? "We could not confirm how every item in this batch ended, so we do not know yet what you were charged."
        : "We could not confirm how this call ended, so we do not know yet whether you were charged.",
      details: { retryable: false, ...(batch ? { batch_id: expect.any(String) } : { transaction_id: row!.id }) },
    });
    expect(told.details.next_step).toBe(told.details.fix);
    expect(told.details.fix).toContain(batch ? "the same inputs and Idempotency-Key" : `GET /v1/transactions/${row!.id}`);
    expect(JSON.stringify(told)).not.toMatch(/were not charged|charged_cents|wallet_balance_cents/);

    // What it tells the caller to do works, and costs nothing more.
    whenToolEnds = () => {};
    const read = batch ? await call(false) : await app.request(`http://localhost/v1/transactions/${row!.id}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    expect(read.status).toBe(200);
    expect(await read.text()).toContain(ANSWER);
    expect(runs).toBe(1);
    expect(await balance()).toBe(START - price);
  }, 60_000);

  // The record cannot be read at first, and can when the answer is made: then it says what the call cost.
  it.each(wallet.filter(([way]) => way !== "a job" && way !== "a call in a batch"))("%s that is finished but not answered says whether it was charged", async (_way, price, call) => {
    whenToolEnds = () => line.loseNext(THE_END, { thenDown: true });
    logged.hook = (label) => { if (label === "call-end-not-confirmed") line.heal(); };
    const res = await call(false);
    const told = await res.json() as any;
    const [row] = await records();
    expect(row).toMatchObject({ status: "completed" });
    expect(await balance()).toBe(START - price);
    expect(res.status).toBe(500);
    expect(told).toMatchObject({
      error_code: "transaction_finalization_failed",
      message: `The call finished, but its answer could not be sent. You were ${price ? "" : "not "}charged for it.`,
      details: { retryable: false, transaction_id: row!.id, fix: `Read the answer with GET /v1/transactions/${row!.id}. That costs nothing.` },
    });
  }, 60_000);

  it("a batch without a key says where to look", async () => {
    whenToolEnds = () => line.loseNext(THE_END, { thenDown: true });
    const res = await send("/v1/do/batch", { capability_slug: tools.paid, inputs: [{}], max_total_price_cents: PRICE }, { Authorization: `Bearer ${apiKey}` });
    expect(await res.json()).toMatchObject({ error_code: "internal_error", details: { fix: "Check GET /v1/transactions before you send these inputs again." } });
    line.heal();
  }, 60_000);

  it("a batch item that cannot be settled at once is read when the others are done", async () => {
    whenToolEnds = () => line.loseNext(THE_END, { thenDown: true });
    logged.hook = (label) => { if (label === "batch-item-settle-failed") line.heal(); };
    const res = await WALLET["a call in a batch"][1](false);
    const [row] = await records();
    expect(await res.json()).toMatchObject({
      charged_cents: PRICE, released_cents: 0, wallet_balance_cents: START - PRICE,
      results: [{ status: "completed", transaction_id: row!.id, price_cents: PRICE, output: { ok: ANSWER } }],
    });
  }, 60_000);

  it("a batch item whose answer is not kept is still sent when its end is read afterwards", async () => {
    notKept.slug = tools.paid;
    whenToolEnds = () => line.loseNext(THE_END, { thenDown: true });
    logged.hook = (label) => { if (label === "batch-item-settle-failed") line.heal(); };
    const res = await WALLET["a call in a batch"][1](false);
    expect(await records()).toMatchObject([{ status: "completed", output: { answer_not_kept: true } }]);
    expect(await res.json()).toMatchObject({ charged_cents: PRICE, results: [{ status: "completed", price_cents: PRICE, output: { ok: ANSWER } }] });
  }, 60_000);

  it("takes only its own write for a recorded one", async () => {
    const { confirmedEnd } = await import("../lib/do/late-call.js");
    const { getDb } = await import("../db/index.js");
    const ours = new Date();
    const broken = async () => { throw new Error("the connection broke"); };
    const [row] = await db.insert(transactions)
      .values({ userId, solutionSlug: solution.slug, status: "failed", input: {}, priceCents: PRICE, completedAt: new Date(ours.getTime() - 1) })
      .returning({ id: transactions.id });
    await expect(confirmedEnd(getDb(), row!.id, ours, broken)).rejects.toThrow("the connection broke");
    await db.update(transactions).set({ completedAt: ours }).where(eq(transactions.id, row!.id));
    expect(await confirmedEnd(getDb(), row!.id, ours, broken)).toBeNull();
  });
});
