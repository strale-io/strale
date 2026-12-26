/**
 * A failed call keeps its list price in price_cents. charged_cents, read from
 * the wallet ledger, says what it cost.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { transactions, users, wallets, walletTransactions } from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "transactions-charged-secret-at-least-32-c";
  process.env.ADMIN_SECRET ??= "transactions-charged-admin-at-least-32-ch";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_transactions_charged_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_transactions_charged_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("what a failed call cost, on the transaction endpoints", () => {
  const userId = randomUUID();
  const walletId = randomUUID();
  const apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    ({ app } = await import("../app.js"));
    await db.insert(users).values({ id: userId, email: `charged-${userId}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    await db.insert(wallets).values({ id: walletId, userId, balanceCents: 0 });
  }, 120_000);

  afterAll(async () => {
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(transactions).where(eq(transactions.userId, userId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await client.end();
  });

  async function call(status: string, ledger: { type: string; amountCents: number }[], paymentMethod = "wallet"): Promise<string> {
    const id = randomUUID();
    await db.insert(transactions).values({
      id, userId, status, paymentMethod, priceCents: 15, latencyMs: 10, input: {}, solutionSlug: "example-bundle",
      transparencyMarker: "algorithmic", dataJurisdiction: "EU", completedAt: new Date(),
    });
    for (const row of ledger) await db.insert(walletTransactions).values({ walletId, referenceId: id, ...row });
    return id;
  }

  const get = async (path: string) => (await app.request(`/v1/transactions${path}`, { headers: { authorization: `Bearer ${apiKey}` } })).json() as Promise<any>;

  it("says so on a failed call only, in the list and in the detail", async () => {
    const debit = { type: "purchase", amountCents: -15 };
    const refund = { type: "refund", amountCents: 15 };
    const expected: [string, number | undefined][] = [
      [await call("failed", []), 0],
      [await call("failed", [debit, refund]), 0],
      [await call("failed", [debit]), 15],
      [await call("failed", [refund]), 0],
      [await call("failed", [], "x402"), undefined],
      [await call("completed", [debit]), undefined],
    ];
    const list = (await get("")).transactions as any[];
    for (const [id, charged] of expected) {
      const listed = list.find((t) => t.id === id);
      const detail = await get(`/${id}`);
      for (const row of [listed, detail]) {
        expect(row.price_cents).toBe(15);
        expect(row.charged_cents).toBe(charged);
        expect("charged_cents" in row).toBe(charged !== undefined);
      }
    }
  });
});
