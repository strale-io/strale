/**
 * Posts written by other people reach the caller and no table (DEC-20270101-D,
 * lib/not-kept-outputs.ts), on every way to call a tool.
 *
 * Real routes and a real database. The tool is a stub whose answer carries a
 * word that occurs nowhere else; after each call every table is searched for it,
 * so a new place that stores answers fails here without anybody naming it.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { ANSWER_NOT_KEPT_NOTE, NOT_KEPT_OUTPUTS, type NotKeptOutput } from "../lib/not-kept-outputs.js";
import {
  batchOrders, capabilities, solutions, solutionSteps, testResults, testSuites, transactions, users, walletReservations, wallets,
  walletTransactions, x402OrphanSettlements, x402SettlementIntents,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "not-kept-secret-at-least-32-chars-00000000";
  process.env.ADMIN_SECRET ??= "not-kept-admin-secret-at-least-32-chars-00";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_not_kept_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_not_kept_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

const settleSpy = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => ({ valid: true, settlementId: "not-kept-settlement" })));
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

// A listed tool never runs as an async job (shouldExecuteAsync). That job's own
// write is the second lock, so one case opens the first to reach it.
const routing = vi.hoisted(() => ({ forceAsync: false }));
vi.mock("../lib/execution-routing.js", async (importOriginal) => {
  const real = await importOriginal<typeof import("../lib/execution-routing.js")>();
  return { ...real, shouldExecuteAsync: (...args: Parameters<typeof real.shouldExecuteAsync>) => routing.forceAsync || real.shouldExecuteAsync(...args) };
});

const POST = "zqpostwordzq";
const AUTHOR = "zqauthorwordzq";
const START = 1000;
const PRICE = 5;
const ANSWER = { type: "story", total_results: 7, results: [{ text: POST, author: AUTHOR }, { text: POST, author: AUTHOR }] };

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("an answer that is not kept", () => {
  const slug = `not-kept-${randomUUID().slice(0, 8)}`;
  const other = `kept-${randomUUID().slice(0, 8)}`;
  const bundle = `not-kept-bundle-${randomUUID().slice(0, 8)}`;
  const listed = NOT_KEPT_OUTPUTS as Map<string, NotKeptOutput>;
  const ran = vi.fn();
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let capabilityId = "", userId = "", walletId = "", apiKey = "", solutionId = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    listed.set(slug, { items: "results", keep: ["type", "total_results"] });
    const { registerCapability } = await import("../capabilities/index.js");
    registerCapability(slug, async () => {
      ran();
      return { output: structuredClone(ANSWER), provenance: { source: "test", fetched_at: new Date().toISOString() } };
    });
    registerCapability(other, async () => ({ output: { ok: true }, provenance: { source: "test", fetched_at: new Date().toISOString() } }));
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { listed.delete(slug); await client.end(); });

  /** `avgLatencyMs` above the async limit: such a tool would otherwise answer later, from the record. */
  async function seed(o: { free?: boolean; avgLatencyMs?: number } = {}) {
    [capabilityId, userId, solutionId] = [randomUUID(), randomUUID(), randomUUID()];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    const tool = {
      description: "Seeded by the not-kept answers test.", category: "web-intelligence", priceCents: PRICE, isActive: true, visible: true,
      lifecycleState: "active", x402Enabled: true, costClass: "free_unlimited", inputSchema: { type: "object", properties: { query: { type: "string" } } }, outputSchema: { type: "object" },
    } as const;
    await db.insert(capabilities).values([
      { ...tool, id: capabilityId, slug, name: slug, isFreeTier: o.free ?? false, avgLatencyMs: o.avgLatencyMs ?? 50 },
      { ...tool, slug: other, name: other, avgLatencyMs: 50 },
    ]);
    // "piggyback" is where the copy of a served call goes; "known_answer" is our own run.
    await db.insert(testSuites).values(["piggyback", "known_answer"].map((testType) => (
      { capabilitySlug: slug, testName: testType, testType, input: { query: "q" }, validationRules: { checks: [] }, active: true })));
    await db.insert(solutions).values({
      id: solutionId, slug: bundle, name: bundle, description: "Seeded by the not-kept answers test.", category: "web", priceCents: 20, componentSumCents: 10,
      valueTier: "web", maintenanceLevel: "low", geography: "global", inputSchema: tool.inputSchema, isActive: true, x402Enabled: true,
    });
    await db.insert(solutionSteps).values([slug, other].map((capabilitySlug, i) => ({ solutionId, capabilitySlug, stepOrder: i + 1, inputMap: {} })));
    await db.insert(users).values({ id: userId, email: `not-kept-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: START, type: "trial_credit", description: "not-kept answers test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
  }
  beforeEach(() => { ran.mockClear(); settleSpy.mockClear(); });
  afterEach(async () => {
    routing.forceAsync = false;
    await db.delete(x402OrphanSettlements).where(inArray(x402OrphanSettlements.settlementId, [slug, bundle]));
    const slugs = [slug, other];
    await db.delete(x402SettlementIntents).where(inArray(x402SettlementIntents.slug, [...slugs, bundle]));
    await db.delete(batchOrders).where(eq(batchOrders.userId, userId));
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.solutionSlug, bundle));
    await db.delete(transactions).where(eq(transactions.capabilityId, capabilityId));
    await db.delete(testResults).where(inArray(testResults.capabilitySlug, slugs));
    await db.delete(testSuites).where(inArray(testSuites.capabilitySlug, slugs));
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solutionId));
    await db.delete(solutions).where(eq(solutions.id, solutionId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(capabilities).where(inArray(capabilities.slug, slugs));
  });

  const key = () => ({ Authorization: `Bearer ${apiKey}` });
  const post = async (path: string, body: object, headers: Record<string, string>) => {
    const res = await app.request(`http://localhost${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    return await res.json() as any;
  };
  const balance = async () => (await db.select({ cents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)))[0]!.cents;
  const rows = () => db.select().from(transactions).where(eq(transactions.capabilityId, capabilityId));
  /** Every table of the database that holds a word of the posts. Waits for the writes that follow the answer. */
  async function tablesHoldingPosts(): Promise<string[]> {
    await new Promise((resolve) => setTimeout(resolve, 700));
    const tables = await client<{ name: string }[]>`SELECT quote_ident(schemaname) || '.' || quote_ident(tablename) AS name FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema')`;
    expect(tables.length).toBeGreaterThan(20);
    const holding: string[] = [];
    for (const { name } of tables) {
      const [{ n }] = await client.unsafe(`SELECT count(*)::int AS n FROM ${name} t WHERE t::text LIKE '%${POST}%' OR t::text LIKE '%${AUTHOR}%'`) as unknown as [{ n: number }];
      if (n > 0) holding.push(name);
    }
    return holding;
  }
  const RECORD = { answer_not_kept: true, note: ANSWER_NOT_KEPT_NOTE, items_returned: 2, type: "story", total_results: 7 };
  const expectNoPosts = (answer: unknown) => {
    expect(JSON.stringify(answer)).not.toContain(POST);
    expect(JSON.stringify(answer)).not.toContain(AUTHOR);
  };

  it("from a wallet: sent once, charged once, and a repeat gets the record", async () => {
    await seed({ avgLatencyMs: 60_000 }); // slow enough to be an async job, if it were any other tool
    const headers = { ...key(), "Idempotency-Key": randomUUID() };
    const call = { capability_slug: slug, inputs: { query: "q" }, max_price_cents: 100 };
    const first = await post("/v1/do", call, headers);
    expect(first.result?.output, JSON.stringify(first)).toEqual(ANSWER);
    expect(await tablesHoldingPosts()).toEqual([]);
    const [row] = await rows();
    expect(row!.output).toMatchObject(RECORD);
    const [copy] = await db.select({ output: testResults.actualOutput }).from(testResults).where(eq(testResults.capabilitySlug, slug));
    expect(copy?.output).toMatchObject(RECORD);

    const repeat = await post("/v1/do", call, headers);
    expectNoPosts(repeat);
    expect(JSON.stringify(repeat)).toContain("is not kept");
    expect(ran).toHaveBeenCalledTimes(1);
    expect(await balance()).toBe(START - PRICE);

    const read = await (await app.request(`http://localhost/v1/transactions/${row!.id}`, { headers: key() })).json() as any;
    expect(read.output, JSON.stringify(read)).toMatchObject(RECORD);
    const task = await post("/a2a", { jsonrpc: "2.0", id: 1, method: "tasks/get", params: { id: row!.id } }, key());
    expectNoPosts(task);
  }, 60_000);

  it("as an async job, should one ever run as such", async () => {
    await seed({ avgLatencyMs: 60_000 });
    routing.forceAsync = true;
    const started = await post("/v1/do", { capability_slug: slug, inputs: { query: "q" }, max_price_cents: 100 }, key());
    expect(started.result?.status, JSON.stringify(started)).toBe("executing");
    await vi.waitFor(async () => expect((await rows())[0]!.status).toBe("completed"), { timeout: 10_000 });
    expect(ran).toHaveBeenCalledTimes(1);
    expect((await rows())[0]!.output).toMatchObject(RECORD);
    expect(await tablesHoldingPosts()).toEqual([]);
  }, 60_000);

  it("in the row for a paid x402 call whose record could not be written", async () => {
    await seed();
    const { captureX402RecordingFailure } = await import("../lib/x402-recording.js");
    const args = { payerAddress: null, priceUsd: 0.05, priceCents: PRICE, inputs: { query: "q" } };
    await captureX402RecordingFailure(db as never, { ...args, settlementId: slug, capabilityId, solutionSlug: null, slug, output: ANSWER }, new Error("no record"));
    await captureX402RecordingFailure(db as never, { ...args, settlementId: bundle, capabilityId: null, solutionSlug: bundle, slug: bundle, output: { [slug]: ANSWER, [other]: { ok: true } } }, new Error("no record"));
    const orphans = await db.select().from(x402OrphanSettlements).where(inArray(x402OrphanSettlements.settlementId, [slug, bundle]));
    const outputOf = (id: string) => (orphans.find((o) => o.settlementId === id)?.rawArgs as any)?.output;
    expect(outputOf(slug)).toMatchObject(RECORD);
    expect(outputOf(bundle)).toMatchObject({ [slug]: RECORD, [other]: { ok: true } });
    expect(await tablesHoldingPosts()).toEqual([]);
  }, 60_000);

  it("from the free allowance, with and without an API key", async () => {
    await seed({ free: true });
    const call = { capability_slug: slug, inputs: { query: "q" }, max_price_cents: 100 };
    const withKey = await post("/v1/do", call, key());
    expect(withKey.result?.output, JSON.stringify(withKey)).toEqual(ANSWER);
    const without = await post("/v1/do", call, { "x-forwarded-for": `198.51.100.${1 + Math.floor(Math.random() * 250)}, 203.0.113.1` });
    expect(without.result?.output ?? without.output, JSON.stringify(without)).toEqual(ANSWER);
    expect(await tablesHoldingPosts()).toEqual([]);
    const stored = await rows();
    expect(stored).toHaveLength(2);
    for (const row of stored) expect(row.output).toMatchObject(RECORD);
  }, 60_000);

  it("in a batch, and its repeat", async () => {
    await seed();
    const headers = { ...key(), "Idempotency-Key": randomUUID() };
    const batch = { capability_slug: slug, inputs: [{ query: "a" }, { query: "b" }], max_total_price_cents: 100 };
    const first = await post("/v1/do/batch", batch, headers);
    expect(first.results?.map((r: any) => r.output), JSON.stringify(first)).toEqual([ANSWER, ANSWER]);
    expect(await tablesHoldingPosts()).toEqual([]);
    const repeat = await post("/v1/do/batch", batch, headers);
    expect(repeat.meta, JSON.stringify(repeat)).toMatchObject({ idempotency_replay: true });
    expect(repeat.results[0].output).toMatchObject(RECORD);
    expectNoPosts(repeat);
    expect(ran).toHaveBeenCalledTimes(2);
    expect(await balance()).toBe(START - 2 * PRICE);
  }, 60_000);

  it("over x402, and the same payment sent again", async () => {
    await seed();
    const payment = { "X-PAYMENT": `not-kept-${randomUUID()}` };
    const first = await post(`/x402/${slug}`, { query: "q" }, payment);
    expect(first, JSON.stringify(first)).toMatchObject(ANSWER);
    expect(await tablesHoldingPosts()).toEqual([]);
    const repeat = await post(`/x402/${slug}`, { query: "q" }, payment);
    expect(repeat, JSON.stringify(repeat)).toMatchObject({ ...RECORD, _meta: { replayed: true } });
    expectNoPosts(repeat);
    expect(ran).toHaveBeenCalledTimes(1);
    expect(settleSpy).toHaveBeenCalledTimes(1);
  }, 60_000);

  it("while an x402 payment settles, when its answer is already on the claim", async () => {
    await seed();
    const held: { tables: string[]; output: unknown }[] = [];
    settleSpy.mockImplementation(async () => {
      const claims = await db.select({ output: transactions.output }).from(transactions).where(eq(transactions.status, "executing"));
      held.push({ tables: await tablesHoldingPosts(), output: claims[0]?.output });
      return { valid: true, settlementId: `not-kept-settlement-${held.length}` };
    });
    const payment = () => ({ "X-PAYMENT": `not-kept-${randomUUID()}` });
    try {
      for (const first of [
        await post(`/x402/${slug}`, { query: "q" }, payment()),
        await post("/v1/do", { capability_slug: slug, inputs: { query: "q" }, max_price_cents: 100 }, payment()),
        await post(`/x402/solutions/${bundle}`, { query: "q" }, payment()),
      ]) expect(JSON.stringify(first)).toContain(POST);
    } finally {
      settleSpy.mockImplementation(async () => ({ valid: true, settlementId: "not-kept-settlement" }));
    }
    expect(held.map((h) => h.tables)).toEqual([[], [], []]);
    expect(held[0]!.output).toMatchObject(RECORD);
    expect(held[1]!.output).toMatchObject(RECORD);
    expect(held[2]!.output).toMatchObject({ steps: { [slug]: RECORD, [other]: { ok: true } } });
  }, 60_000);

  it("as a step of a bundle, from a wallet and over x402; the other step is kept as before", async () => {
    await seed();
    const headers = { ...key(), "Idempotency-Key": randomUUID() };
    const first = await post(`/v1/solutions/${bundle}/execute`, { inputs: { query: "q" } }, headers);
    expect(JSON.stringify(first)).toContain(POST);
    const payment = { "X-PAYMENT": `not-kept-${randomUUID()}` };
    expect(JSON.stringify(await post(`/x402/solutions/${bundle}`, { query: "q" }, payment))).toContain(POST);
    expect(await tablesHoldingPosts()).toEqual([]);
    const stored = await db.select({ output: transactions.output }).from(transactions).where(eq(transactions.solutionSlug, bundle));
    expect(stored).toHaveLength(2);
    for (const { output } of stored) {
      const steps = ((output as any).steps ?? output) as Record<string, unknown>;
      expect(steps[slug]).toMatchObject(RECORD);
      expect(steps[other]).toMatchObject({ ok: true });
    }
    for (const repeat of [
      await post(`/v1/solutions/${bundle}/execute`, { inputs: { query: "q" } }, headers),
      await post(`/x402/solutions/${bundle}`, { query: "q" }, payment),
    ]) {
      expectNoPosts(repeat);
      expect(JSON.stringify(repeat)).toContain("is not kept");
    }
    expect(ran).toHaveBeenCalledTimes(2);
  }, 60_000);

  it("in our own test run of the tool", async () => {
    await seed();
    const { runTests } = await import("../lib/test-runner.js");
    const summary = await runTests(slug);
    expect(ran, JSON.stringify(summary)).toHaveBeenCalled();
    const results = await db.select({ output: testResults.actualOutput }).from(testResults).where(eq(testResults.capabilitySlug, slug));
    expect(results.map((r) => r.output)).toEqual([expect.objectContaining(RECORD)]);
    expect(await tablesHoldingPosts()).toEqual([]);
  }, 60_000);
});
