/**
 * A call that ends after jobs/reservation-reconciler.ts has already closed it.
 * By then its receipt and integrity hash can be final, and its hold is back with
 * the buyer, so the record has to stay as it is: writing the late result over it
 * made GET /v1/verify call our own record tampered with.
 *
 * Every way an account can call is driven through its real route, with the real
 * reconciler, receipt sweep and hash worker. Only the tool and the clock are ours.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, inArray, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { getKeyPrefix, hashApiKey } from "../lib/auth.js";
import { batchOrders, capabilities, solutionSteps, solutions, transactions, users, walletReservations, wallets, walletTransactions } from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "late-calls-secret-at-least-32-chars-long-000";
  process.env.ADMIN_SECRET ??= "late-calls-admin-secret-at-least-32-chars-00";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_late_calls_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_late_calls_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
const START = 1_000;
const PRICE = 5;

describeMaybe("a call that ends after the reconciler closed it", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  const tag = randomUUID().slice(0, 8);
  const tools = { free: `late-free-${tag}`, paid: `late-paid-${tag}`, job: `late-job-${tag}` };
  const solution = { id: randomUUID(), slug: `late-solution-${tag}` };
  const userId = randomUUID();
  const walletId = randomUUID();
  const apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
  let caller = 0; // the verify route limits each address
  let started = () => {};
  let gate: Promise<void> = Promise.resolve();

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 8 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    for (const slug of Object.values(tools)) {
      registerCapability(slug, async (input: any) => {
        started();
        await gate;
        if (input.fail) throw new Error("the source refused, late");
        return { output: { ok: "late answer" }, provenance: { source: "late-calls-test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
    await db.insert(users).values({ id: userId, email: `late-${tag}@example.test`, apiKeyHash: hashApiKey(apiKey), keyPrefix: getKeyPrefix(apiKey) });
    await db.insert(wallets).values({ id: walletId, userId, balanceCents: START });
    await db.insert(capabilities).values(Object.entries(tools).map(([kind, slug]) => ({
      slug, name: `Late ${kind}`, description: "Seeded by the late call test.", category: "developer-tools",
      inputSchema: { type: "object" }, outputSchema: { type: "object" }, priceCents: PRICE, isActive: true, visible: true,
      isFreeTier: kind === "free", avgLatencyMs: kind === "job" ? 20_000 : 50, lifecycleState: "active",
    })));
    await db.insert(solutions).values({
      id: solution.id, slug: solution.slug, name: "Late solution", description: "Seeded by the late call test.", category: "compliance",
      priceCents: 250, componentSumCents: PRICE, valueTier: "standard", maintenanceLevel: "low", geography: "EU",
      inputSchema: { type: "object", properties: { fail: { type: "boolean" } } }, isActive: true,
    });
    await db.insert(solutionSteps).values({ solutionId: solution.id, capabilitySlug: tools.paid, stepOrder: 1, inputMap: { fail: "fail" } });
  }, 120_000);

  // Each case starts its own hash chain, so one broken record fails one case.
  afterEach(async () => {
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(batchOrders).where(eq(batchOrders.userId, userId));
    await db.delete(transactions).where(eq(transactions.userId, userId));
  });

  afterAll(async () => {
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solution.id));
    await db.delete(solutions).where(eq(solutions.id, solution.id));
    await db.delete(capabilities).where(inArray(capabilities.slug, Object.values(tools)));
    await client.end();
  });

  const post = (path: string, body: unknown) => app.request(`http://localhost/v1/${path}`, {
    method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body),
  });
  const single = (slug: string) => (fail: boolean) => post("do", { capability_slug: slug, inputs: { fail }, max_price_cents: PRICE });
  const WAYS = {
    "a free call": single(tools.free),
    "a paid call": single(tools.paid),
    "a job": single(tools.job),
    "a call in a batch": (fail: boolean) => post("do/batch", { capability_slug: tools.paid, inputs: [{ fail }], max_total_price_cents: PRICE }),
    "a solution": (fail: boolean) => post(`solutions/${solution.slug}/execute`, { inputs: { fail } }),
  };

  it.each(Object.entries(WAYS).flatMap(([way, call]) => [[way, "succeeds", call], [way, "fails", call]] as const))(
    "%s that %s late leaves the closed record as it was", async (way, ends, call) => {
      let finish = () => {};
      gate = new Promise<void>((resolve) => { finish = resolve; });
      const running = new Promise<void>((resolve) => { started = resolve; });
      const answer = call(ends === "fails");
      await running;

      // Sixteen minutes go by, and everything that runs on a timer runs.
      const [{ id }] = await db.update(transactions).set({ createdAt: new Date(Date.now() - 16 * 60_000) })
        .where(sql`${transactions.userId} = ${userId} AND ${transactions.status} = 'executing'`).returning({ id: transactions.id });
      await db.update(walletReservations).set({ deadlineAt: new Date(Date.now() - 60_000) }).where(eq(walletReservations.transactionId, id));
      const { runReservationReconcilerOnce } = await import("../jobs/reservation-reconciler.js");
      await runReservationReconcilerOnce();
      const { runIntegrityHashRetryOnce } = await import("../jobs/integrity-hash-retry.js");
      await runIntegrityHashRetryOnce();
      const record = async () => {
        // What a call cost us is outside the hash, and true however it ended.
        const [{ costCents: _c, costBreakdown: _b, ...row }] = await db.select().from(transactions).where(eq(transactions.id, id));
        return row;
      };
      const closed = await record();
      expect(closed).toMatchObject({ status: "failed", complianceHashState: "complete" });
      const verify = async () => (await app.request(`http://localhost/v1/verify/${id}`, { headers: { "X-Forwarded-For": `192.0.2.${++caller}` } })).json() as Promise<any>;
      expect(await verify()).toMatchObject({ verified: true, hash_valid: true, chain: { broken_links: 0 } });

      finish();
      const res = await answer;
      const told = await res.json() as any;
      const { getInflightTaskCount } = await import("../lib/shutdown.js");
      await vi.waitFor(() => expect(getInflightTaskCount()).toBe(0), 10_000); // the job's own end

      expect(await record()).toEqual(closed);
      expect(await verify()).toMatchObject({ verified: true, hash_valid: true, chain: { broken_links: 0 } });
      const [wallet] = await db.select().from(wallets).where(eq(wallets.id, walletId));
      expect(wallet!.balanceCents).toBe(START);

      // The caller hears what the record says: no answer, no charge.
      expect(JSON.stringify(told)).not.toContain("late answer");
      if (way === "a job") expect(res.status).toBe(202);
      else if (way === "a call in a batch") expect(told).toMatchObject({ charged_cents: 0, results: [{ status: "failed", price_cents: 0, transaction_id: id }] });
      else {
        expect(res.status).toBe(500);
        expect(told.message).toContain("You were not charged.");
        expect(told.details.transaction_id).toBe(id);
      }
    }, 60_000);
});
