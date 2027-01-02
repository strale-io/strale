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
import { NOT_KEPT_OUTPUTS, type NotKeptOutput } from "../lib/not-kept-outputs.js";
import { batchOrders, capabilities, solutionSteps, solutions, sourceHealth, transactionQuality, transactions, users, walletReservations, wallets, walletTransactions } from "../db/schema.js";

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
    await db.insert(solutionSteps).values({ solutionId: solution.id, capabilitySlug: tools.paid, stepOrder: 1, inputMap: { fail: "$input.fail" } });
  }, 120_000);

  // Each case starts its own hash chain, so one broken record fails one case.
  afterEach(async () => {
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(batchOrders).where(eq(batchOrders.userId, userId));
    await db.delete(transactions).where(eq(transactions.userId, userId));
    // The tool fails on purpose in some cases. Its breaker would then refuse the next one.
    await db.delete(sourceHealth).where(inArray(sourceHealth.capabilitySlug, Object.values(tools)));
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

  const post = async (path: string, body: unknown): Promise<Response> => {
    const res = await app.request(`http://localhost/v1/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(body),
    });
    if (res.status !== 429) return res;
    // Ten calls a second for each key, and these cases are quicker than that.
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    return post(path, body);
  };
  const single = (slug: string) => (fail: boolean) => post("do", { capability_slug: slug, inputs: { fail }, max_price_cents: PRICE });
  const WAYS = {
    "a free call": single(tools.free),
    "a paid call": single(tools.paid),
    "a job": single(tools.job),
    "a call in a batch": (fail: boolean) => post("do/batch", { capability_slug: tools.paid, inputs: [{ fail }], max_total_price_cents: PRICE }),
    "a solution": (fail: boolean) => post(`solutions/${solution.slug}/execute`, { inputs: { fail } }),
  };

  const ways = Object.entries(WAYS);
  /** With a hold: a free call has none. */
  const heldWays = ways.filter(([way]) => way !== "a free call");

  /** A call whose tool is running and waits for `finish`. */
  const begin = async (call: (fail: boolean) => ReturnType<typeof post>, fail: boolean) => {
    let finish = () => {};
    gate = new Promise<void>((resolve) => { finish = resolve; });
    const running = new Promise<void>((resolve) => { started = resolve; });
    const answer = call(fail);
    await Promise.race([running, answer.then(async (res) => {
      if (res.status !== 202) throw new Error(`the tool never ran: ${await res.clone().text()}`);
      await running;
    })]);
    // Sixteen minutes go by.
    const [{ id }] = await db.update(transactions).set({ createdAt: new Date(Date.now() - 16 * 60_000) })
      .where(sql`${transactions.userId} = ${userId} AND ${transactions.status} = 'executing'`).returning({ id: transactions.id });
    return {
      id,
      end: async () => {
        finish();
        const res = await answer;
        const told = await res.json() as any;
        const { getInflightTaskCount } = await import("../lib/shutdown.js");
        await vi.waitFor(() => expect(getInflightTaskCount()).toBe(0), 10_000); // the job's own end
        return { status: res.status, told };
      },
    };
  };
  const closeHolds = async (id: string) => {
    await db.update(walletReservations).set({ deadlineAt: new Date(Date.now() - 60_000) }).where(eq(walletReservations.transactionId, id));
    const { runReservationReconcilerOnce } = await import("../jobs/reservation-reconciler.js");
    await runReservationReconcilerOnce();
  };
  const hash = async () => {
    const { runIntegrityHashRetryOnce } = await import("../jobs/integrity-hash-retry.js");
    await runIntegrityHashRetryOnce();
  };
  const record = async (id: string) => {
    // What a call cost us is outside the hash, and true however it ended.
    const [{ costCents: _c, costBreakdown: _b, ...row }] = await db.select().from(transactions).where(eq(transactions.id, id));
    return row;
  };
  const verify = async (id: string) =>
    (await app.request(`http://localhost/v1/verify/${id}`, { headers: { "X-Forwarded-For": `192.0.2.${++caller}` } })).json() as Promise<any>;
  const balance = async () => (await db.select().from(wallets).where(eq(wallets.id, walletId)))[0]!.balanceCents;

  /** The caller hears what the record says: no answer, no charge. */
  const expectNoAnswer = (way: string, id: string, { status, told }: { status: number; told: any }) => {
    expect(JSON.stringify(told)).not.toContain("late answer");
    if (way === "a job") expect(status).toBe(202);
    else if (way === "a call in a batch") expect(told).toMatchObject({ charged_cents: 0, results: [{ status: "failed", price_cents: 0, transaction_id: id }] });
    else {
      expect(status).toBe(500);
      expect(told.message).toContain("You were not charged.");
      expect(told.details.transaction_id).toBe(id);
    }
  };

  it.each(ways.flatMap(([way, call]) => [[way, "succeeds", call], [way, "fails", call]] as const))(
    "%s that %s late leaves the closed record as it was", async (way, ends, call) => {
      const { id, end } = await begin(call, ends === "fails");
      await closeHolds(id);
      await hash();
      const closed = await record(id);
      expect(closed).toMatchObject({ status: "failed", complianceHashState: "complete" });
      expect(await verify(id)).toMatchObject({ verified: true, hash_valid: true, chain: { broken_links: 0 } });

      const answer = await end();
      expectNoAnswer(way, id, answer);
      // Closed for taking too long, which is not the tool failing.
      if (way !== "a job" && way !== "a call in a batch") expect(answer.told.error_code).toBe("transaction_finalization_failed");
      expect(await record(id)).toEqual(closed);
      expect(await verify(id)).toMatchObject({ verified: true, hash_valid: true, chain: { broken_links: 0 } });
      expect(await balance()).toBe(START);
      if (ends === "fails") return;
      // Nor is it a sample of how good the tool is.
      await new Promise((resolve) => setTimeout(resolve, 100)); // written after the answer
      expect(await db.select().from(transactionQuality).where(eq(transactionQuality.transactionId, id))).toEqual([]);
    }, 60_000);

  // The reconciler ends the record and the hold together. These two take each
  // one away alone, because either must be enough to stop a late answer: when
  // both are gone, one check covers for the other.
  it.each(heldWays)("%s that succeeds after only its record was closed is not charged", async (way, call) => {
    const { id, end } = await begin(call, false);
    await db.update(transactions).set({ status: "failed", error: "Closed by the test.", completedAt: new Date(), complianceHashState: "pending" }).where(eq(transactions.id, id));
    await hash();
    const closed = await record(id);
    expect(closed).toMatchObject({ status: "failed", complianceHashState: "complete" });

    expectNoAnswer(way, id, await end());
    await closeHolds(id);
    expect(await balance()).toBe(START);
    expect(await record(id)).toEqual(closed);
  }, 60_000);

  it.each(heldWays)("%s that succeeds after only its hold was returned is not given away", async (way, call) => {
    const { id, end } = await begin(call, false);
    const { release } = await import("../lib/wallet-reservations.js");
    const { getDb } = await import("../db/index.js");
    const [hold] = await db.select().from(walletReservations).where(eq(walletReservations.transactionId, id));
    expect(await getDb().transaction((tx) => release(tx, { reservationId: hold!.id, reason: "returned by the test" }))).toBe(true);

    expectNoAnswer(way, id, await end());
    const ended = await record(id);
    expect(ended).toMatchObject({ status: "failed", completedAt: expect.any(Date) });
    expect(JSON.stringify(ended)).not.toContain("late answer");
    expect(await balance()).toBe(START);
  }, 60_000);

  // The record says the call finished, but this request has no answer to give.
  it.each([
    ["a paid call", true, "The call finished, but its answer could not be sent. You were charged for it.", "Read the answer with GET /v1/transactions/ID. That costs nothing."],
    ["a free call", true, "The call finished, but its answer could not be sent. You were not charged for it.", "Read the answer with GET /v1/transactions/ID. That costs nothing."],
    ["a paid call", false, "The call finished, but its answer could not be sent and was not kept. You were charged for it.",
      "Send a new call with a new Idempotency-Key. It costs the normal price.",
      "Do not retry automatically: a new call is charged again. Send one only if you still want the answer."],
    ["a free call", false, "The call finished, but its answer could not be sent and was not kept. You were not charged.",
      "Send a new call with a new Idempotency-Key."],
  ] as const)("%s already on record as finished (the answer is kept: %s)", async (way, kept, message, fix, nextStep: string = fix) => {
    const listed = NOT_KEPT_OUTPUTS as Map<string, NotKeptOutput>;
    const slug = way === "a paid call" ? tools.paid : tools.free;
    if (!kept) listed.set(slug, { items: "results", keep: [] });
    try {
      const { id, end } = await begin(WAYS[way], false);
      await db.update(transactions).set({ status: "completed", output: { some: "record" }, completedAt: new Date() }).where(eq(transactions.id, id));
      const { status, told } = await end();
      expect(status).toBe(500);
      expect(told).toMatchObject({ error_code: "transaction_finalization_failed", message, details: { transaction_id: id, retryable: false, fix: fix.replace("ID", id), next_step: nextStep.replace("ID", id) } });
      expect(await record(id)).toMatchObject({ status: "completed", output: { some: "record" } });
    } finally {
      listed.delete(slug);
    }
  }, 60_000);
});
