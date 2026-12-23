/**
 * Idempotency-Key on POST /v1/solutions/:slug/execute (audit 2026-12-20,
 * recovery gap 1.6 / evidence #3). A retry, a concurrent duplicate, an
 * over-long key, or a key spent elsewhere must each get a clear 4xx or the
 * original result, never a 500 and never a second charge.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import {
  users,
  wallets,
  walletTransactions,
  walletReservations,
  capabilities,
  solutions,
  solutionSteps,
  transactions,
  batchOrders,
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

describeMaybe("solution execute: Idempotency-Key", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let behaviour: "ok" | "slow" | "fail" = "ok";
  let runs = 0;

  let userId = "";
  let walletId = "";
  let capabilityId = "";
  let solutionId = "";
  let capSlug = "";
  let secondSlug = "";
  let secondAnswer: Record<string, unknown> | Error | null = {};
  let solSlug = "";
  let apiKey = "";
  let other: Awaited<ReturnType<typeof addCustomer>> | undefined;

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 8 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    capSlug = `cap-solidem-${randomUUID().slice(0, 8)}`;
    registerCapability(capSlug, async () => {
      runs++;
      if (behaviour === "slow") await new Promise((r) => setTimeout(r, 600));
      if (behaviour === "fail") throw new Error("No such record.");
      return {
        output: { ok: true },
        provenance: { source: "solution-idem-test", fetched_at: new Date().toISOString() },
      };
    });
    secondSlug = `${capSlug}-2`;
    registerCapability(secondSlug, async () => {
      if (!secondAnswer) throw new Error("No such record.");
      if (secondAnswer instanceof Error) throw secondAnswer;
      return { output: secondAnswer, provenance: { source: "solution-idem-test", fetched_at: new Date().toISOString() } };
    });
    ({ app } = await import("../app.js"));
  }, 120_000);

  afterAll(async () => {
    await client.end();
  });

  beforeEach(() => {
    behaviour = "ok";
    runs = 0;
    secondAnswer = { checked: true };
  });

  async function removeCustomer(id: string, wallet: string) {
    await db.delete(batchOrders).where(eq(batchOrders.userId, id));
    await db.delete(walletReservations).where(eq(walletReservations.userId, id));
    await db.delete(transactions).where(eq(transactions.userId, id));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, wallet));
    await db.delete(wallets).where(eq(wallets.id, wallet));
    await db.delete(users).where(eq(users.id, id));
  }

  afterEach(async () => {
    if (other) await removeCustomer(other.userId, other.walletId);
    other = undefined;
    if (userId) await removeCustomer(userId, walletId);
    if (solutionId) {
      await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solutionId));
      await db.delete(solutions).where(eq(solutions.id, solutionId));
    }
    if (capabilityId) await db.delete(capabilities).where(inArray(capabilities.slug, [capSlug, secondSlug]));
    userId = walletId = capabilityId = solutionId = "";
  });

  async function addCustomer() {
    const id = randomUUID();
    const key = `sk_live_${randomUUID().replace(/-/g, "")}`;
    await db.insert(users).values({
      id,
      email: `idem-sol-${id}@example.test`,
      apiKeyHash: hashApiKey(key),
      keyPrefix: getKeyPrefix(key),
    });
    const walletService = await import("../lib/wallet-service.js");
    const wallet = await db.transaction((tx) =>
      walletService.openWallet(tx, {
        userId: id,
        grantCents: STARTING_BALANCE,
        type: "trial_credit",
        description: "solution idempotency grant",
      }),
    );
    return { userId: id, walletId: wallet.id, apiKey: key };
  }

  /** `second` adds a step after the seeded one, on a tool of its own. */
  async function seed(second?: Partial<typeof capabilities.$inferInsert>) {
    capabilityId = randomUUID();
    solutionId = randomUUID();
    solSlug = `idem-sol-${randomUUID().slice(0, 8)}`;
    ({ userId, walletId, apiKey } = await addCustomer());

    await db.insert(capabilities).values({
      id: capabilityId,
      slug: capSlug,
      name: "Idempotency solution step",
      description: "Seeded by the solution idempotency test.",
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
      name: "Idempotency probe solution",
      description: "Seeded by the solution idempotency test.",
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
      inputMap: { probe: "$input.probe" },
    });
    if (!second) return;
    await db.insert(capabilities).values({
      slug: secondSlug, name: "Second step", description: "Seeded by the solution idempotency test.", category: "developer-tools",
      inputSchema: { type: "object" }, outputSchema: { type: "object" }, priceCents: 10, isActive: true, avgLatencyMs: 50,
      lifecycleState: "active", visible: true, ...second,
    });
    await db.insert(solutionSteps).values({ solutionId, capabilitySlug: secondSlug, stepOrder: 2, inputMap: { probe: "$input.probe" } });
  }

  /** Runs once, repeats the key, and checks that the repeat says the same. */
  async function sameTwice() {
    const key = `k-${randomUUID()}`;
    const first = (await (await run(key)).json()) as { result: any };
    // Today's definition must not change what the repeat says.
    await db.update(solutionSteps)
      .set({ gateCondition: { field: "ok", equals: true, reason: "a gate that was added later" } })
      .where(eq(solutionSteps.solutionId, solutionId));
    const again = (await (await run(key)).json()) as { result: any; meta: any };
    expect(again.meta.idempotency_replay).toBe(true);
    // Left out of the repeat on purpose: they are about the first moment, or
    // advise a retry that this key cannot make.
    const { step_count: _steps, wallet_balance_cents: _balance, details, ...said } = first.result;
    const { details: detailsAgain, ...saidAgain } = again.result;
    expect(saidAgain).toEqual(said);
    if (details) {
      const { retryable: _retryable, next_step: _next, ...why } = details;
      expect(detailsAgain).toEqual({ ...why, next_step: expect.any(String) });
    } else expect(detailsAgain).toBeUndefined();
    expect(await balance()).toBe(STARTING_BALANCE - first.result.price_cents);
    return first.result;
  }

  function run(key: string | null, probe = "a", as = apiKey) {
    const headers: Record<string, string> = { "Content-Type": "application/json", Authorization: `Bearer ${as}` };
    if (key) headers["Idempotency-Key"] = key;
    return app.request(`http://localhost/v1/solutions/${solSlug}/execute`, {
      method: "POST",
      headers,
      body: JSON.stringify({ inputs: { probe } }),
    });
  }

  async function balance(wallet = walletId): Promise<number> {
    const [row] = await db.select({ balanceCents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, wallet)).limit(1);
    return row!.balanceCents;
  }

  it("a repeat of a finished run returns the original and charges once", async () => {
    await seed();
    const key = `k-${randomUUID()}`;
    const first = await run(key);
    expect(first.status).toBe(200);
    const second = await run(key);
    expect(second.status).toBe(200);
    const body = (await second.json()) as { meta: { idempotency_replay?: boolean } };
    expect(body.meta.idempotency_replay).toBe(true);
    expect(runs).toBe(1);
    expect(await balance()).toBe(STARTING_BALANCE - SOLUTION_PRICE);
  });

  it("a retry after a failed run gets the original failure, never a 500, and is not charged", async () => {
    await seed();
    behaviour = "fail";
    const key = `k-${randomUUID()}`;
    const first = await run(key);
    expect(first.status).toBeLessThan(500);
    const balanceAfterFailure = await balance();
    expect(balanceAfterFailure).toBe(STARTING_BALANCE);
    behaviour = "ok";
    const retry = await run(key);
    expect(retry.status).toBeLessThan(500);
    expect(runs).toBe(1);
    expect(await balance()).toBe(STARTING_BALANCE);
    const [said, repeated] = [await first.json(), await retry.json()] as Array<{ result: any }>;
    expect(repeated!.result).toMatchObject({ status: "failed", price_cents: 0, details: { charged: false, reason: said!.result.details.reason } });
    expect(repeated!.result.errors).toHaveLength(said!.result.errors.length);
  });

  it("a repeat of a run that a gate stopped says so, as the first answer did, and is not charged", async () => {
    await seed();
    // The seeded step answers { ok: true }, which trips this gate.
    await db.update(solutionSteps)
      .set({ gateCondition: { field: "ok", equals: true, reason: "there is nothing to check" } })
      .where(eq(solutionSteps.solutionId, solutionId));
    const key = `k-${randomUUID()}`;
    const first = (await (await run(key)).json()) as { result: any };
    const again = (await (await run(key)).json()) as { result: any; meta: any };
    expect(again.meta.idempotency_replay).toBe(true);
    expect(first.result.gated).toMatchObject({ field: "ok", charged: false });
    expect(again.result.gated).toEqual(first.result.gated);
    expect(again.result.price_cents).toBe(0);
    expect(again.result.status).toBe(first.result.status);
    expect(runs).toBe(1);
    expect(await balance()).toBe(STARTING_BALANCE);
  });

  it("two customers with the same key each get and pay for their own run", async () => {
    await seed();
    other = await addCustomer();
    const key = `k-${randomUUID()}`;
    const mine = (await (await run(key)).json()) as { result: any; meta: any };
    const theirs = (await (await run(key, "a", other.apiKey)).json()) as { result: any; meta: any };
    expect(theirs.result).toMatchObject({ status: "completed", price_cents: SOLUTION_PRICE });
    expect(theirs.result.transaction_id).not.toBe(mine.result.transaction_id);
    expect(theirs.meta.idempotency_replay).toBeUndefined();
    expect(runs).toBe(2);
    expect([await balance(), await balance(other.walletId)]).toEqual([STARTING_BALANCE - SOLUTION_PRICE, STARTING_BALANCE - SOLUTION_PRICE]);
    // Each one's repeat returns their own run.
    const again = (await (await run(key, "a", other.apiKey)).json()) as { result: any; meta: any };
    expect(again.meta.idempotency_replay).toBe(true);
    expect(again.result.transaction_id).toBe(theirs.result.transaction_id);
  });

  it("a refusal whose details hold text that the database cannot store still gives the partial answer", async () => {
    await seed({});
    secondAnswer = new CapabilityRefusalError("Ambiguous name.", {
      fix: "Send the number.",
      candidates: [{ name: "ACME\u0000 A\ud800B", id: "1", id_field: "company_number", match: "close" }],
    });
    const key = `k-${randomUUID()}`;
    const first = await run(key);
    expect(first.status).toBe(200);
    const said = (await first.json()) as { result: any };
    expect(said.result).toMatchObject({ status: "partial", price_cents: SOLUTION_PRICE });
    const again = (await (await run(key)).json()) as { result: any };
    expect(again.result).toMatchObject({ status: "partial", price_cents: SOLUTION_PRICE, transaction_id: said.result.transaction_id });
    expect(JSON.stringify(again.result)).toContain("ACME AB");
    expect(await balance()).toBe(STARTING_BALANCE - SOLUTION_PRICE);
  });

  describe("a repeat says what the first answer said", () => {
    it("completed", async () => {
      await seed({});
      expect(await sameTwice()).toMatchObject({ status: "completed", price_cents: SOLUTION_PRICE });
    });

    it("partial, and charged", async () => {
      await seed({});
      secondAnswer = null;
      expect(await sameTwice()).toMatchObject({ status: "partial", price_cents: SOLUTION_PRICE, errors: [`${secondSlug}: No such record.`] });
    });

    it("stopped by a gate", async () => {
      await seed({});
      await db.update(solutionSteps)
        .set({ gateCondition: { field: "ok", equals: true, reason: "there is nothing to check" } })
        .where(eq(solutionSteps.capabilitySlug, capSlug));
      expect(await sameTwice()).toMatchObject({ status: "completed", price_cents: 0, gated: { stopped_at: capSlug, reason: "there is nothing to check" } });
    });

    it("refunded because Strale withheld a step", async () => {
      await seed({ isActive: false });
      expect(await sameTwice()).toMatchObject({ status: "partial", price_cents: 0, details: { charged: false, reason: expect.stringMatching(/withheld by Strale/) } });
    });

    it("failed", async () => {
      await seed();
      behaviour = "fail";
      expect(await sameTwice()).toMatchObject({ status: "failed", price_cents: 0, details: { charged: false } });
    });
  });

  it("two concurrent requests with one key run once; the other is a 409 or a replay, never a 500", async () => {
    await seed();
    behaviour = "slow";
    const key = `k-${randomUUID()}`;
    const [a, b] = await Promise.all([run(key), run(key)]);
    const statuses = [a.status, b.status].sort();
    expect(statuses.every((s) => s < 500)).toBe(true);
    expect(runs).toBe(1);
    expect(await balance()).toBe(STARTING_BALANCE - SOLUTION_PRICE);
    if (statuses.includes(409)) {
      const loser = a.status === 409 ? a : b;
      expect(((await loser.json()) as { error_code: string }).error_code).toBe("request_in_progress");
    }
  });

  it("a key over 255 characters is a 400, not a 500", async () => {
    await seed();
    const res = await run("x".repeat(256));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error_code: string }).error_code).toBe("invalid_request");
    expect(runs).toBe(0);
    expect(await balance()).toBe(STARTING_BALANCE);
  });

  it("the same key with different inputs is a 409 idempotency_key_reused", async () => {
    await seed();
    const key = `k-${randomUUID()}`;
    expect((await run(key, "a")).status).toBe(200);
    const res = await run(key, "different");
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error_code: string }).error_code).toBe("idempotency_key_reused");
    expect(runs).toBe(1);
  });

  it("a key already used by a capability call (any row) is a 409, not a 500", async () => {
    await seed();
    const key = `k-${randomUUID()}`;
    await db.insert(transactions).values({
      userId,
      capabilityId,
      status: "completed",
      input: {},
      priceCents: 10,
      transparencyMarker: "algorithmic",
      idempotencyKey: key,
    });
    const res = await run(key);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error_code: string }).error_code).toBe("idempotency_key_reused");
    expect(runs).toBe(0);
    expect(await balance()).toBe(STARTING_BALANCE);
  });

  it("a key already used by a batch order is a 409, not a charge", async () => {
    await seed();
    const key = `k-${randomUUID()}`;
    await db.insert(batchOrders).values({
      userId,
      capabilityId,
      idempotencyKey: key,
      idempotencyFingerprint: "x".repeat(64),
      itemCount: 1,
      unitPriceCents: 10,
      quotedTotalCents: 10,
      maxTotalPriceCents: 10,
      itemReservationIds: [],
    });
    const res = await run(key);
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error_code: string }).error_code).toBe("idempotency_key_reused");
    expect(runs).toBe(0);
    expect(await balance()).toBe(STARTING_BALANCE);
  });
});
