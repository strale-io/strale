/**
 * A cap of 0 blocks paid spend on /v1/do, not free tools (review of audit
 * batch 0.4). The pre-check compared the capability's list price with the
 * cap even for free-tier tools, which debit nothing, so once 0 stopped
 * meaning "no cap" a capped account was refused email-validate and the rest.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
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
  transactions,
} from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "wp3-sol-secret-at-least-32-chars-long-0000";
  process.env.ADMIN_SECRET ??= "wp3-sol-admin-secret-at-least-32-chars-0000";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_wp3_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_wp3_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;



const STARTING_BALANCE = 5_000;

describeMaybe("/v1/do with an hourly cap of 0", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  const freeSlug = `cap-free-${randomUUID().slice(0, 8)}`;
  const paidSlug = `cap-paid-${randomUUID().slice(0, 8)}`;
  const capIds: string[] = [];
  let userId = "";
  let walletId = "";
  let apiKey = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 8 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    for (const slug of [freeSlug, paidSlug]) {
      registerCapability(slug, async () => ({
        output: { ok: true },
        provenance: { source: "free-tier-cap-test", fetched_at: new Date().toISOString() },
      }));
    }
    ({ app } = await import("../app.js"));
    for (const [slug, isFreeTier] of [[freeSlug, true], [paidSlug, false]] as const) {
      const id = randomUUID();
      capIds.push(id);
      await db.insert(capabilities).values({
        id,
        slug,
        name: `Cap-0 probe ${slug}`,
        description: "Seeded by the free-tier cap test.",
        category: "developer-tools",
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        priceCents: 5,
        isActive: true,
        isFreeTier,
        avgLatencyMs: 50,
        lifecycleState: "active",
        visible: true,
      });
    }
  }, 120_000);

  afterAll(async () => {
    for (const id of capIds) {
      await db.delete(transactions).where(eq(transactions.capabilityId, id));
      await db.delete(capabilities).where(eq(capabilities.id, id));
    }
    await client.end();
  });

  afterEach(async () => {
    if (userId) {
      await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
      await db.delete(transactions).where(eq(transactions.userId, userId));
    }
    if (walletId) {
      await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
      await db.delete(wallets).where(eq(wallets.id, walletId));
    }
    if (userId) await db.delete(users).where(eq(users.id, userId));
    userId = walletId = "";
  });

  async function seedUser() {
    userId = randomUUID();
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(users).values({
      id: userId,
      email: `cap-free-${userId}@example.test`,
      apiKeyHash: hashApiKey(apiKey),
      keyPrefix: getKeyPrefix(apiKey),
      maxSpendPerHourCents: 0,
    });
    const walletService = await import("../lib/wallet-service.js");
    const wallet = await db.transaction((tx) =>
      walletService.openWallet(tx, { userId, grantCents: STARTING_BALANCE, type: "trial_credit", description: "cap-0 grant" }),
    );
    walletId = wallet.id;
  }

  function call(slug: string) {
    return app.request("http://localhost/v1/do", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ capability_slug: slug, inputs: { probe: "x" }, max_price_cents: 100 }),
    });
  }

  async function balance(): Promise<number> {
    const [row] = await db.select({ balanceCents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)).limit(1);
    return row!.balanceCents;
  }

  it("still runs a free-tier tool, without a debit", async () => {
    await seedUser();
    const res = await call(freeSlug);
    expect(res.status).toBe(200);
    expect(await balance()).toBe(STARTING_BALANCE);
  });

  it("refuses a paid tool", async () => {
    await seedUser();
    const res = await call(paidSlug);
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error_code: string }).error_code).toBe("spend_cap_exceeded");
    expect(await balance()).toBe(STARTING_BALANCE);
  });
});
