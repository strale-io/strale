/**
 * The account's hourly spend cap (DEC-21) applies to solutions bought with the
 * primary key (audit 2026-12-20, finding money #1).
 *
 * Until then solution-execute checked the cap only for additional keys, so a
 * looping primary key could buy €1.50–€2.50 bundles with no hourly brake,
 * while every other rail enforced it. This drives the real route against a
 * real Postgres and asserts on the answer and the wallet.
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
  solutions,
  solutionSteps,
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


const SOLUTION_PRICE = 250;
const STARTING_BALANCE = 5_000;

describeMaybe("solutions honour the account hourly cap on the primary key", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];

  let userId = "";
  let walletId = "";
  let capabilityId = "";
  let solutionId = "";
  let capSlug = "";
  let solSlug = "";
  let apiKey = "";

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 8 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    capSlug = `cap-solstep-${randomUUID().slice(0, 8)}`;
    registerCapability(capSlug, async () => ({
      output: { ok: true },
      provenance: { source: "spend-cap-test", fetched_at: new Date().toISOString() },
    }));
    ({ app } = await import("../app.js"));
  }, 120_000);

  afterAll(async () => {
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
    if (solutionId) {
      await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solutionId));
      await db.delete(solutions).where(eq(solutions.id, solutionId));
    }
    if (capabilityId) await db.delete(capabilities).where(eq(capabilities.id, capabilityId));
    userId = walletId = capabilityId = solutionId = "";
  });

  async function seed(capCents: number, spentThisHourCents: number) {
    userId = randomUUID();
    capabilityId = randomUUID();
    solutionId = randomUUID();
    solSlug = `cap-sol-${randomUUID().slice(0, 8)}`;
    apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;

    await db.insert(users).values({
      id: userId,
      email: `cap-sol-${userId}@example.test`,
      apiKeyHash: hashApiKey(apiKey),
      keyPrefix: getKeyPrefix(apiKey),
      maxSpendPerHourCents: capCents,
    });
    const walletService = await import("../lib/wallet-service.js");
    const wallet = await db.transaction((tx) =>
      walletService.openWallet(tx, {
        userId,
        grantCents: STARTING_BALANCE,
        type: "trial_credit",
        description: "spend-cap solutions grant",
      }),
    );
    walletId = wallet.id;

    await db.insert(capabilities).values({
      id: capabilityId,
      slug: capSlug,
      name: "Spend-cap solution step",
      description: "Seeded by the solutions spend-cap test.",
      category: "developer-tools",
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
      priceCents: 10,
      isActive: true,
      avgLatencyMs: 50,
      lifecycleState: "active",
      visible: true,
    });
    await db.insert(solutions).values({
      id: solutionId,
      slug: solSlug,
      name: "Spend-cap probe solution",
      description: "Seeded by the solutions spend-cap test.",
      category: "compliance",
      priceCents: SOLUTION_PRICE,
      componentSumCents: 10,
      valueTier: "standard",
      maintenanceLevel: "low",
      geography: "EU",
      inputSchema: { type: "object", properties: { probe: { type: "string" } } },
      isActive: true,
    });
    await db.insert(solutionSteps).values({
      solutionId,
      capabilitySlug: capSlug,
      stepOrder: 1,
      inputMap: { probe: "probe" },
    });

    if (spentThisHourCents > 0) {
      await db.insert(transactions).values({
        userId,
        capabilityId,
        status: "completed",
        input: {},
        priceCents: spentThisHourCents,
        transparencyMarker: "algorithmic",
      });
    }
  }

  function runSolution() {
    return app.request(`http://localhost/v1/solutions/${solSlug}/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ inputs: { probe: "cap" } }),
    });
  }

  async function balance(): Promise<number> {
    const [row] = await db.select({ balanceCents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)).limit(1);
    return row!.balanceCents;
  }

  it("refuses a bundle that would take the primary key past the hourly cap, and charges nothing", async () => {
    await seed(300, 100);
    const res = await runSolution();
    expect(res.status).toBe(429);
    const body = (await res.json()) as { error_code: string; details: Record<string, number> };
    expect(body.error_code).toBe("spend_cap_exceeded");
    expect(body.details).toMatchObject({ spent_cents: 100, limit_cents: 300, requested_cents: SOLUTION_PRICE });
    expect(await balance()).toBe(STARTING_BALANCE);
  });

  it("treats a cap of 0 as no paid spend, not as no cap", async () => {
    await seed(0, 0);
    const res = await runSolution();
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error_code: string }).error_code).toBe("spend_cap_exceeded");
    expect(await balance()).toBe(STARTING_BALANCE);
  });

  it("runs the bundle when it fits under the cap", async () => {
    await seed(1_000, 100);
    const res = await runSolution();
    expect(res.status).toBe(200);
    expect(await balance()).toBe(STARTING_BALANCE - SOLUTION_PRICE);
  });
});
