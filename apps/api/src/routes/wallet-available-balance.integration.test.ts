/**
 * What a customer can actually spend (audit 2026-12-20, evidence #4).
 *
 * The ledger balance includes money that open holds have already promised to
 * calls still running. GET /v1/wallet/balance and the dry_run answers used to
 * report the raw figure, so a customer could be told "sufficient" and then be
 * refused. These tests drive the real routes against a real Postgres.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import {
  users,
  wallets,
  walletTransactions,
  walletReservations,
  capabilities,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "wp3-bal-secret-at-least-32-chars-long-0000";
  process.env.ADMIN_SECRET ??= "wp3-bal-admin-secret-at-least-32-chars-0000";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_wp3_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_wp3_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
// The monthly limit has started, whatever day this test runs.
vi.mock("../lib/free-calls-start.js", async (original) => ({
  ...(await original<typeof import("../lib/free-calls-start.js")>()),
  limitStartsAt: () => "2026-01-01T00:00:00.000Z",
}));

const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

const BALANCE = 1_000;
const HELD = 980;
const PRICE = 50;

describeMaybe("balance and dry_run show spendable money", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let userId = "";
  let walletId = "";
  let capabilityId = "";
  let capSlug = "";
  let apiKey = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    capSlug = `cap-bal-${randomUUID().slice(0, 8)}`;
    registerCapability(capSlug, async () => ({
      output: { ok: true },
      provenance: { source: "balance-test", fetched_at: new Date().toISOString() },
    }));
    ({ app } = await import("../app.js"));
  }, 120_000);

  afterAll(async () => {
    await client.end();
  });

  afterEach(async () => {
    if (userId) await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    if (walletId) {
      await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
      await db.delete(wallets).where(eq(wallets.id, walletId));
    }
    if (userId) await db.delete(users).where(eq(users.id, userId));
    if (capabilityId) await db.delete(capabilities).where(eq(capabilities.id, capabilityId));
    userId = walletId = capabilityId = "";
  });

  async function seed(holdCents: number, holdState = "executing", mode = "hold") {
    userId = randomUUID();
    capabilityId = randomUUID();
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(users).values({
      id: userId,
      email: `bal-${userId}@example.test`,
      apiKeyHash: hashApiKey(apiKey),
      keyPrefix: getKeyPrefix(apiKey),
    });
    const walletService = await import("../lib/wallet-service.js");
    const wallet = await db.transaction((tx) =>
      walletService.openWallet(tx, { userId, grantCents: BALANCE, type: "trial_credit", description: "balance grant" }),
    );
    walletId = wallet.id;
    await db.insert(capabilities).values({
      id: capabilityId,
      slug: capSlug,
      name: "Balance probe",
      description: "Seeded by the balance test.",
      category: "developer-tools",
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      priceCents: PRICE,
      isActive: true,
      avgLatencyMs: 50,
      lifecycleState: "active",
      visible: true,
    });
    if (holdCents > 0) {
      await db.insert(walletReservations).values({
        walletId,
        userId,
        amountCents: holdCents,
        state: holdState,
        mode,
        deadlineAt: new Date(Date.now() + 60_000),
      });
    }
  }

  const auth = () => ({ Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" });

  it("GET /v1/wallet/balance reports available and held next to the raw balance", async () => {
    await seed(HELD);
    const res = await app.request("http://localhost/v1/wallet/balance", { headers: auth() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      balance_cents: BALANCE,
      available_cents: BALANCE - HELD,
      held_cents: HELD,
      currency: "EUR",
      free_calls: expect.objectContaining({ used: 0 }),
    });
    expect(res.headers.get("X-Credits-Remaining")).toBe(String(BALANCE - HELD));
  });

  it("ignores terminal holds and debit-mode rows", async () => {
    await seed(HELD, "released");
    const res = await app.request("http://localhost/v1/wallet/balance", { headers: auth() });
    const body = (await res.json()) as { available_cents: number; held_cents: number };
    expect(body).toMatchObject({ available_cents: BALANCE, held_cents: 0 });
  });

  it("dry_run says not sufficient when the open holds leave less than the price", async () => {
    await seed(HELD);
    const res = await app.request("http://localhost/v1/do", {
      method: "POST",
      headers: auth(),
      body: JSON.stringify({ capability_slug: capSlug, task: "balance probe", max_price_cents: 100, inputs: {}, dry_run: true }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      dry_run: true,
      wallet_balance_cents: BALANCE,
      available_cents: BALANCE - HELD,
      held_cents: HELD,
      wallet_sufficient: false,
    });
  });

  it("dry_run says sufficient when nothing is held", async () => {
    await seed(0);
    const res = await app.request("http://localhost/v1/do", {
      method: "POST",
      headers: auth(),
      body: JSON.stringify({ capability_slug: capSlug, task: "balance probe", max_price_cents: 100, inputs: {}, dry_run: true }),
    });
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ available_cents: BALANCE, held_cents: 0, wallet_sufficient: true });
  });
});
