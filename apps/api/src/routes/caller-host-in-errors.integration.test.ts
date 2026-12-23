/**
 * What a failed call shows of the hosts in its error text, on every surface.
 *
 * The caller's own domain, sent in a field the tool declares, stays readable on
 * each answer that goes back to them. A host they put in a field the tool does
 * not declare stays masked there, and the stored audit bodies, which other
 * people can be shown, mask every host.
 *
 * Real routes and a real database; the tool is a stub that always fails, and
 * the facilitator is a spy.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import {
  batchOrders, capabilities, transactions, users, walletReservations, wallets, walletTransactions, x402SettlementIntents,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "caller-host-secret-at-least-32-chars-0000";
  process.env.ADMIN_SECRET ??= "caller-host-admin-secret-at-least-32-chars";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_caller_host_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_caller_host_placeholder";
  process.env.X402_RECEIVING_ADDRESS ??= "0x0000000000000000000000000000000000000001";
  process.env.X402_NETWORK ??= "base";
}

const settleSpy = vi.hoisted(() => vi.fn());
vi.mock("../lib/x402-gateway.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/x402-gateway.js")>()),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: settleSpy,
}));

const RAW = "example.com was not found by vendor.example.net";
const SHOWN = "example.com was not found by [service]";
const MASKED = "[service] was not found by [service]";
/** `url` is not a field of the tool: naming a host there must not reveal it. */
const INPUT = { domain: "example.com", url: "https://vendor.example.net" };

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("a failed call shows the caller's own domain and no other host", () => {
  const slug = `caller-host-${randomUUID().slice(0, 8)}`;
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let capabilityId = "", userId = "", walletId = "", apiKey = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    registerCapability(slug, async () => { throw new Error(RAW); });
    ({ app } = await import("../app.js"));
  }, 120_000);
  afterAll(async () => { await client.end(); });

  async function seed(isFreeTier = false) {
    [capabilityId, userId] = [randomUUID(), randomUUID()];
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(capabilities).values({
      id: capabilityId, slug, name: "Caller host probe", description: "Seeded by the caller host test.", category: "web-intelligence",
      priceCents: 5, isFreeTier, isActive: true, visible: true, lifecycleState: "active", avgLatencyMs: 50, x402Enabled: true, x402PriceUsd: 0.05,
      inputSchema: { type: "object", required: ["domain"], properties: { domain: { type: "string" } } }, outputSchema: { type: "object" },
    });
    await db.insert(users).values({ id: userId, email: `caller-host-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    const { openWallet } = await import("../lib/wallet-service.js");
    walletId = (await db.transaction((tx) => openWallet(tx, { userId, grantCents: 100, type: "trial_credit", description: "caller host test" }))).id;
    (await import("./x402-gateway-v2.js")).__resetX402CacheForTests();
  }
  afterEach(async () => {
    await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.slug, slug));
    await db.delete(batchOrders).where(eq(batchOrders.userId, userId));
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.capabilityId, capabilityId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(capabilities).where(eq(capabilities.id, capabilityId));
  });

  const post = async (path: string, body: object, headers: Record<string, string> = { Authorization: `Bearer ${apiKey}` }) => {
    const res = await app.request(`http://localhost${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
    return await res.json() as any;
  };
  const call = () => ({ capability_slug: slug, inputs: INPUT, max_price_cents: 100 });
  const rows = () => db.select({ id: transactions.id, error: transactions.error, audit: transactions.auditTrail })
    .from(transactions).where(eq(transactions.capabilityId, capabilityId));

  it("POST /v1/do, from the wallet", async () => {
    await seed();
    const body = await post("/v1/do", call());
    expect(body.details.error, JSON.stringify(body)).toBe(SHOWN);
  }, 60_000);

  it("POST /v1/do on a free tool, without an API key", async () => {
    await seed(true);
    const body = await post("/v1/do", call(), { "x-forwarded-for": `198.51.100.${1 + Math.floor(Math.random() * 250)}, 203.0.113.1` });
    expect(body.free_tier, JSON.stringify(body)).toBe(true);
    expect(body.details.error).toBe(SHOWN);
  }, 60_000);

  it("POST /v1/do on a free tool, with an API key", async () => {
    await seed(true);
    const body = await post("/v1/do", call());
    expect(body.details.error, JSON.stringify(body)).toBe(SHOWN);
  }, 60_000);

  it("POST /v1/do/batch, and its replay", async () => {
    await seed();
    const headers = { Authorization: `Bearer ${apiKey}`, "Idempotency-Key": randomUUID() };
    const batch = { capability_slug: slug, inputs: [INPUT], max_total_price_cents: 100 };
    const first = await post("/v1/do/batch", batch, headers);
    expect(first.results?.[0]?.error?.detail, JSON.stringify(first)).toBe(SHOWN);
    const replay = await post("/v1/do/batch", batch, headers);
    expect(replay.meta, JSON.stringify(replay)).toMatchObject({ idempotency_replay: true });
    expect(replay.results[0].error.detail).toBe(SHOWN);
  }, 60_000);

  it("POST /x402/:slug", async () => {
    await seed();
    const body = await post(`/x402/${slug}`, INPUT, { "X-PAYMENT": `caller-host-${randomUUID()}` });
    expect(JSON.stringify(body)).toContain(SHOWN);
    expect(JSON.stringify(body)).not.toContain("vendor.example.net");
    expect(settleSpy).not.toHaveBeenCalled();
  }, 60_000);

  it("GET /v1/transactions/:id and A2A tasks/get, read later", async () => {
    await seed();
    await post("/v1/do", call());
    const [{ id }] = await rows() as [{ id: string }];
    const stored = await (await app.request(`http://localhost/v1/transactions/${id}`, { headers: { Authorization: `Bearer ${apiKey}` } })).json() as any;
    expect(stored.error, JSON.stringify(stored)).toBe(SHOWN);
    expect(stored.details.error).toBe(SHOWN);
    expect(stored.audit_trail.error_message).toBe(MASKED);
    expect(stored).not.toHaveProperty("input_schema");
    const task = await post("/a2a", { jsonrpc: "2.0", id: 1, method: "tasks/get", params: { id } });
    expect(task.result?.status?.message?.parts?.[0]?.text, JSON.stringify(task)).toBe(SHOWN);
  }, 60_000);

  it("but the stored audit body masks both, for a wallet call and an x402 call", async () => {
    await seed();
    await post("/v1/do", call());
    await post(`/x402/${slug}`, INPUT, { "X-PAYMENT": `caller-host-${randomUUID()}` });
    const stored = await rows();
    expect(stored.map((r) => (r.audit as any).error_message ?? (r.audit as any).error)).toEqual([MASKED, MASKED]);
    expect(JSON.stringify(stored.map((r) => r.audit))).not.toMatch(/example\.(?:com|net)/);
  }, 60_000);

  it("and so does the short x402 audit body a bundle gets", async () => {
    await seed();
    const { __recordX402TransactionForTests: record } = await import("./x402-gateway-v2.js");
    const id = await record({
      capabilityId, solutionSlug: null, slug, inputs: INPUT, output: null, latencyMs: 1, priceCents: 5, priceUsd: 0.05,
      transparencyTag: "algorithmic", settlementId: undefined, payerAddress: null, error: RAW,
    } as Parameters<typeof record>[0]);
    const [row] = (await rows()).filter((r) => r.id === id);
    expect((row!.audit as any).error).toBe(MASKED);
    expect(JSON.stringify(row!.audit)).not.toMatch(/example\.(?:com|net)/);
  }, 60_000);
});
