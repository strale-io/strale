/**
 * What GET /v1/wallet/transactions says each entry paid for. The ledger's own
 * text is the same for every single call, so the tool is read through the
 * entry's reference to the call.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { capabilities, solutions, transactions, users, wallets, walletTransactions } from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "wallet-activity-secret-at-least-32-chars";
  process.env.ADMIN_SECRET ??= "wallet-activity-admin-at-least-32-chars";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_wallet_activity_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_wallet_activity_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("what a wallet entry paid for", () => {
  const userId = randomUUID();
  const otherUserId = randomUUID();
  const walletId = randomUUID();
  const capabilityId = randomUUID();
  const solutionId = randomUUID();
  const tag = randomUUID().slice(0, 8);
  const toolSlug = `hidden-tool-${tag}`;
  const bundleSlug = `off-sale-bundle-${tag}`;
  const apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    ({ app } = await import("../app.js"));
    await db.insert(users).values([
      { id: userId, email: `activity-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) },
      { id: otherUserId, email: `activity-${otherUserId}@example.test`, apiKeyHash: hashApiKey(`other-${otherUserId}`), keyPrefix: "sk_live_other" },
    ]);
    await db.insert(wallets).values({ id: walletId, userId, balanceCents: 0 });
    // Neither is on sale any more.
    await db.insert(capabilities).values({
      id: capabilityId, slug: toolSlug, name: "Hidden Tool", description: "test", category: "test", inputSchema: {}, outputSchema: {},
      priceCents: 5, isActive: false, visible: false,
    } as typeof capabilities.$inferInsert);
    await db.insert(solutions).values({
      id: solutionId, slug: bundleSlug, name: "Off Sale Bundle", description: "test", category: "data-research", priceCents: 30, componentSumCents: 20,
      valueTier: "data-lookup", maintenanceLevel: "low", geography: "global", inputSchema: {}, isActive: false,
    } as typeof solutions.$inferInsert);
  }, 120_000);

  afterAll(async () => {
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(inArray(transactions.userId, [userId, otherUserId]));
    await db.delete(solutions).where(eq(solutions.id, solutionId));
    await db.delete(capabilities).where(eq(capabilities.id, capabilityId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(inArray(users.id, [userId, otherUserId]));
    await client.end();
  });

  async function entry(call: Partial<typeof transactions.$inferInsert> | null, ledger: { type?: string; amountCents?: number } = {}) {
    let referenceId: string | null = null;
    if (call) {
      referenceId = randomUUID();
      await db.insert(transactions).values({
        id: referenceId, userId, status: "completed", paymentMethod: "wallet", priceCents: 5, latencyMs: 10, input: {},
        transparencyMarker: "algorithmic", dataJurisdiction: "EU", completedAt: new Date(), ...call,
      });
    }
    const [row] = await db.insert(walletTransactions)
      .values({ walletId, referenceId, type: "purchase", amountCents: -5, description: "Sync capability reservation captured", ...ledger })
      .returning({ id: walletTransactions.id });
    return { id: row.id, referenceId };
  }

  it("names the tool or the bundle, on sale or not, and nothing where there is no call to show", async () => {
    const none = { transaction_id: null, tool_slug: null, tool_name: null };
    const tool = await entry({ capabilityId });
    const refund = await entry({ capabilityId }, { type: "refund", amountCents: 5 });
    const bundle = await entry({ solutionSlug: bundleSlug });
    const goneBundle = await entry({ solutionSlug: `gone-${tag}` });
    const named = { tool_slug: toolSlug, tool_name: "Hidden Tool" };
    const expected = new Map<string, object>([
      [tool.id, { transaction_id: tool.referenceId, ...named }],
      [refund.id, { transaction_id: refund.referenceId, ...named }],
      [bundle.id, { transaction_id: bundle.referenceId, tool_slug: bundleSlug, tool_name: "Off Sale Bundle" }],
      [goneBundle.id, { transaction_id: goneBundle.referenceId, tool_slug: `gone-${tag}`, tool_name: `gone-${tag}` }],
      [(await entry(null, { type: "top_up", amountCents: 1000 })).id, none],
      [(await entry(null)).id, none], // an old debit without a reference
      [(await entry({ capabilityId, deletedAt: new Date() })).id, none],
      [(await entry({ capabilityId, userId: otherUserId })).id, none],
    ]);

    const res = await app.request("/v1/wallet/transactions", { headers: { authorization: `Bearer ${apiKey}` } });
    expect(res.status).toBe(200);
    const rows = (await res.json() as { transactions: any[] }).transactions;
    expect(rows).toHaveLength(expected.size);
    for (const row of rows) {
      expect(row).toMatchObject(expected.get(row.id)!);
      // The fields that were there before are untouched.
      expect(row).toMatchObject({ amount_cents: expect.any(Number), type: expect.any(String), description: "Sync capability reservation captured", created_at: expect.any(String) });
    }
  });
});
