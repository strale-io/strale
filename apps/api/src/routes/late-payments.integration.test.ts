/**
 * An x402 payment that settles, and a request that then stalls for so long that
 * jobs/settlement-reconciler.ts takes it for dead and writes the record itself.
 * The buyer has paid, so the record, the answer and a repeat of the payment all
 * have to say the same: it was paid, and this is what it bought.
 *
 * The routes, the claims, both sweepers, the receipts and the hash worker are
 * real, on a real Postgres. Only the chain, the tool and the clock are ours.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { NOT_KEPT_OUTPUTS, type NotKeptOutput } from "../lib/not-kept-outputs.js";
import { useTestDatabase } from "../test-support/integration-db.js";
import { capabilities, solutionSteps, solutions, transactions, x402OrphanSettlements, x402SettlementIntents } from "../db/schema.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "late-payments-secret-at-least-32-chars-long-000";
  process.env.ADMIN_SECRET ??= "late-payments-admin-secret-at-least-32-chars-00";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_late_payments_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_late_payments_placeholder";
}

const chain = vi.hoisted(() => ({ settle: vi.fn(), afterHolding: async () => {}, afterSettling: async () => {} }));
const alerts = vi.hoisted(() => [] as { subject: string; body: string }[]);
vi.mock("../lib/alert-once.js", async (original) => ({
  ...await original<typeof import("../lib/alert-once.js")>(),
  alertOnce: async (_key: string, _cooldown: number, alert: { subject: string; body: string }) => { alerts.push(alert); },
}));
vi.mock("../lib/x402-gateway.js", async (original) => ({
  ...await original<typeof import("../lib/x402-gateway.js")>(),
  isX402Configured: () => true,
  verifyX402PaymentOnly: async () => ({ valid: true, verified: { payload: {}, requirements: {} } }),
  settleX402Payment: chain.settle,
}));
// The answer is on the claim, and then the step fails before any money moves.
vi.mock("../lib/x402-payment-claims.js", async (original) => {
  const real = await original<typeof import("../lib/x402-payment-claims.js")>();
  return {
    ...real,
    openClaimedX402Intent: async (...args: Parameters<typeof real.openClaimedX402Intent>) => {
      const intent = await real.openClaimedX402Intent(...args);
      await chain.afterHolding();
      return intent;
    },
  };
});
// The real settlement, and then the stall: the money has moved, nothing is recorded yet.
vi.mock("../lib/x402-settle.js", async (original) => {
  const real = await original<typeof import("../lib/x402-settle.js")>();
  return {
    settleX402Execution: async (options: Parameters<typeof real.settleX402Execution>[0]) => {
      const settled = await real.settleX402Execution(options);
      await chain.afterSettling();
      return settled;
    },
  };
});

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
const PRICE = 5;
const ANSWER = "the answer that was paid for";

describeMaybe("an x402 payment whose request stalls after the money moved", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  const tag = randomUUID().slice(0, 8);
  const tool = `late-x402-${tag}`;
  const freeTool = `late-anon-${tag}`;
  const solution = { id: randomUUID(), slug: `late-x402-solution-${tag}` };
  let caller = 0;
  let payment = "";
  let settlementId = "";
  let runs = 0;
  let duringTool = async () => {};

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 8 });
    db = drizzle(client);
    const { registerCapability } = await import("../capabilities/index.js");
    for (const slug of [tool, freeTool]) {
      registerCapability(slug, async (input: any) => {
        runs++;
        await duringTool();
        if (input.fail) throw new Error("the source refused, late");
        return { output: { ok: ANSWER }, provenance: { source: "late-payments-test", fetched_at: new Date().toISOString() } };
      });
    }
    ({ app } = await import("../app.js"));
    await db.insert(capabilities).values([tool, freeTool].map((slug) => ({
      slug, name: "Late payment", description: "Seeded by the late payment test.", category: "developer-tools",
      inputSchema: { type: "object", properties: { fail: { type: "boolean" } } }, outputSchema: { type: "object" }, priceCents: PRICE,
      isActive: true, visible: true, avgLatencyMs: 50, lifecycleState: "active", transparencyTag: "algorithmic",
      isFreeTier: slug === freeTool, x402Enabled: slug === tool, x402PriceUsd: 0.06,
    })));
    await db.insert(solutions).values({
      id: solution.id, slug: solution.slug, name: "Late paid solution", description: "Seeded by the late payment test.", category: "compliance",
      priceCents: 250, componentSumCents: PRICE, valueTier: "standard", maintenanceLevel: "low", geography: "EU",
      inputSchema: { type: "object", properties: { fail: { type: "boolean" } } }, isActive: true, x402Enabled: true, x402PriceUsd: 2.75,
    });
    await db.insert(solutionSteps).values({ solutionId: solution.id, capabilitySlug: tool, stepOrder: 1, inputMap: { fail: "$input.fail" } });
    const { __resetX402CacheForTests } = await import("./x402-gateway-v2.js");
    __resetX402CacheForTests();
  }, 120_000);

  const ours = async () => {
    const { hashPaymentHeader } = await import("../lib/x402-gateway.js");
    return hashPaymentHeader(payment);
  };

  beforeEach(() => {
    payment = `late-payment-${randomUUID()}`;
    settlementId = `late-settlement-${randomUUID()}`;
    runs = 0;
    duringTool = async () => {};
    chain.afterHolding = async () => {};
    chain.afterSettling = async () => {};
    chain.settle.mockReset().mockImplementation(async () => ({ valid: true, settlementId }));
  });

  // Each case starts its own hash chain, so one broken record fails one case.
  const ids: string[] = [];
  afterEach(async () => {
    await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.paymentHash, await ours()));
    await db.delete(x402OrphanSettlements).where(eq(x402OrphanSettlements.settlementId, settlementId));
    await db.delete(transactions).where(eq(transactions.x402PaymentHash, await ours()));
    if (ids.length) await db.delete(transactions).where(inArray(transactions.id, ids.splice(0)));
  });

  afterAll(async () => {
    await db.delete(solutionSteps).where(eq(solutionSteps.solutionId, solution.id));
    await db.delete(solutions).where(eq(solutions.id, solution.id));
    const rows = await db.select({ id: capabilities.id }).from(capabilities).where(inArray(capabilities.slug, [tool, freeTool]));
    await db.delete(transactions).where(inArray(transactions.capabilityId, rows.map((r) => r.id)));
    await db.delete(capabilities).where(inArray(capabilities.slug, [tool, freeTool]));
    await client.end();
  });

  const send = (path: string, body: unknown, paid = true) => app.request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.1", ...(paid ? { "X-PAYMENT": payment } : {}) },
    body: JSON.stringify(body),
  });
  const WAYS = {
    "POST /v1/do": (fail = false) => send("/v1/do", { capability_slug: tool, inputs: { fail }, max_price_cents: PRICE }),
    "a tool on /x402": (fail = false) => send(`/x402/${tool}`, { fail }),
    "a solution on /x402": (fail = false) => send(`/x402/solutions/${solution.slug}`, { fail }),
  };
  const ways = Object.entries(WAYS);

  const record = async (id?: string) => {
    const [row] = await db.select().from(transactions)
      .where(id ? eq(transactions.id, id) : eq(transactions.x402PaymentHash, await ours()));
    if (!row) return null;
    ids.push(row.id); // a claim that is let go loses its payment
    // What a call cost us is outside the hash, and true however it ended.
    const { costCents: _c, costBreakdown: _b, ...rest } = row;
    return rest;
  };
  const verify = async (id: string) =>
    (await app.request(`http://localhost/v1/verify/${id}`, { headers: { "X-Forwarded-For": `192.0.2.${++caller}` } })).json() as Promise<any>;
  const openOrphans = async () =>
    (await db.select().from(x402OrphanSettlements).where(eq(x402OrphanSettlements.settlementId, settlementId))).filter((o) => !o.reconciledAt);
  /** Minutes go by, and everything that runs on a timer runs. */
  const sweep = async (minutes = 6) => {
    const then = new Date(Date.now() - minutes * 60_000);
    await db.update(x402SettlementIntents).set({ updatedAt: then }).where(eq(x402SettlementIntents.paymentHash, await ours()));
    await db.update(transactions).set({ createdAt: then }).where(eq(transactions.x402PaymentHash, await ours()));
    const { reconcileSettlementsOnce } = await import("../jobs/settlement-reconciler.js");
    await reconcileSettlementsOnce();
    await hash();
  };
  const hash = async () => {
    const { runIntegrityHashRetryOnce } = await import("../jobs/integrity-hash-retry.js");
    await runIntegrityHashRetryOnce();
  };

  it.each(ways)("%s: record, answer and a repeated payment agree", async (_way, call) => {
    let closed: Awaited<ReturnType<typeof record>> = null;
    let repeatedMeanwhile: { status: number; text: string } | null = null;
    chain.afterSettling = async () => {
      await sweep();
      closed = await record();
      const again = await call();
      repeatedMeanwhile = { status: again.status, text: await again.text() };
    };
    const res = await call();
    const told = await res.text();
    expect(res.status, told).toBe(200);
    expect(told).toContain(ANSWER);

    // The sweeper wrote down what was paid for, and the late request left that alone.
    expect(closed).toMatchObject({ status: "completed", error: null, x402SettlementId: settlementId, complianceHashState: "complete", receiptStatus: "complete" });
    expect(JSON.stringify(closed!.output)).toContain(ANSWER);
    expect(JSON.stringify(closed!.auditTrail)).not.toContain("recovered_by");
    expect(closed!.input).toEqual({ fail: false });
    expect(closed!.priceCents).toBeGreaterThan(0);
    expect(await record()).toEqual(closed);
    expect(await verify(closed!.id)).toMatchObject({ verified: true, hash_valid: true });

    // Nothing is left open that asks somebody to refund a buyer who has the answer.
    expect(await openOrphans()).toEqual([]);

    // The same payment again, before and after: the same answer, run and paid once.
    expect(repeatedMeanwhile).toMatchObject({ status: 200, text: expect.stringContaining(ANSWER) });
    const again = await call();
    expect(again.status).toBe(200);
    expect(await again.text()).toContain(ANSWER);
    expect(runs).toBe(1);
    expect(chain.settle).toHaveBeenCalledTimes(1);
  }, 60_000);

  it.each(ways)("%s: the sweeper's record is the one the request would have written", async (_way, call) => {
    /** All but what differs between any two calls. */
    const shape = (row: NonNullable<Awaited<ReturnType<typeof record>>>) => {
      const { id, x402SettlementId, x402PaymentHash, createdAt: _1, completedAt, latencyMs: _2, integrityHash: _3, previousHash: _4,
        complianceHashState: _5, receiptStatus: _6, executionReceipt: _7, x402ExecutionAttempts: _8, chainSeq: _9,
        integrityPayloadVersion: _10, receiptDigest: _11, provenance, auditTrail, ...rest } = row as any;
      expect(completedAt).toBeInstanceOf(Date);
      const text = JSON.stringify({ provenance, auditTrail })
        .replaceAll(id, "ID").replaceAll(x402SettlementId, "SETTLEMENT").replaceAll(x402PaymentHash, "PAYMENT")
        .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "TIME").replace(/"(latency_ms|duration_ms)":\d+/g, '"$1":0').replace(/(sig|token|expires|exp|expires_at)=[\w.-]+/g, "$1=")
        .replace(/"shareable_url_expires_at":\d+/g, '"shareable_url_expires_at":0');
      return { ...rest, ...JSON.parse(text) };
    };
    expect((await call()).status).toBe(200);
    const live = shape((await record())!);
    await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.paymentHash, await ours()));

    payment = `late-payment-${randomUUID()}`;
    settlementId = `late-settlement-${randomUUID()}`;
    chain.afterSettling = async () => {
      await sweep();
      throw new Error("the process died here");
    };
    await call();
    expect(shape((await record())!)).toEqual(live);

    // Nobody got an answer to that request. Sending the payment again gets it.
    chain.afterSettling = async () => {};
    const again = await call();
    expect(again.status).toBe(200);
    expect(await again.text()).toContain(ANSWER);
    expect(runs).toBe(2);
  }, 60_000);

  it.each(ways.flatMap(([way, call]) => [[way, "kept", call], [way, "not kept", call]] as const))(
    "%s, answer %s: our own alert says whether a refund may be due", async (_way, kept, call) => {
      const listed = NOT_KEPT_OUTPUTS as Map<string, NotKeptOutput>;
      if (kept === "not kept") listed.set(tool, { items: "results", keep: [] });
      try {
        alerts.length = 0;
        chain.afterSettling = async () => {
          await sweep();
          throw new Error("the process died here");
        };
        await call();
        expect(alerts).toHaveLength(1);
        expect(alerts[0]!.subject).toBe("x402 settlement recovered with its answer");
        expect(alerts[0]!.body).toContain(kept === "kept" ? "sending the same payment again returns it" : "may be owed a refund");
        expect(JSON.stringify(await record()).includes(ANSWER)).toBe(kept === "kept");
      } finally {
        listed.delete(tool);
      }
    }, 60_000);

  it.each(ways)("%s: a payment recorded as unanswered stays in the refund queue", async (_way, call) => {
    let closed: Awaited<ReturnType<typeof record>> = null;
    chain.afterSettling = async () => {
      // As when the answer could not be held.
      await db.update(transactions).set({ output: null }).where(eq(transactions.x402PaymentHash, await ours()));
      await sweep();
      closed = await record();
    };
    const res = await call();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(ANSWER);
    expect(closed).toMatchObject({ status: "failed", output: null, x402SettlementId: settlementId, complianceHashState: "complete" });
    expect(await record()).toEqual(closed);
    expect(await openOrphans()).toHaveLength(1);
  }, 60_000);

  it.each(ways)("%s: nothing is kept of an answer that was not paid for", async (_way, call) => {
    let held: Awaited<ReturnType<typeof record>> = null;
    chain.settle.mockImplementation(async () => {
      held = await record();
      return { valid: false, error: "insufficient funds" };
    });
    const res = await call();
    expect(res.status).toBe(402);
    expect(await res.text()).not.toContain(ANSWER);
    expect(held).toMatchObject({ status: "executing", x402SettlementId: null });
    expect(JSON.stringify(held!.output)).toContain(ANSWER);
    const ended = await record(held!.id);
    expect(ended).toMatchObject({ status: "failed", output: null, provenance: null, auditTrail: null, x402PaymentHash: null, x402SettlementId: null });
    expect(JSON.stringify(ended)).not.toContain(ANSWER);
  }, 60_000);

  it.each(ways)("%s: nothing is kept of an answer when the payment could not start", async (_way, call) => {
    let held: Awaited<ReturnType<typeof record>> = null;
    chain.afterHolding = async () => {
      held = await record();
      throw new Error("the connection broke after the commit");
    };
    const res = await call();
    expect(res.status).toBeGreaterThanOrEqual(500);
    expect(await res.text()).not.toContain(ANSWER);
    expect(chain.settle).not.toHaveBeenCalled();
    expect(JSON.stringify(held!.output)).toContain(ANSWER);
    const ended = await record(held!.id);
    expect(ended).toMatchObject({ status: "failed", output: null, priceCents: 0, x402PaymentHash: null, x402SettlementId: null });
    expect(JSON.stringify(ended)).not.toContain(ANSWER);
  }, 60_000);

  it.each(ways.flatMap(([way, call]) => [[way, "succeeds", call], [way, "fails", call]] as const))(
    "%s: a tool that %s after its claim was let go changes nothing and takes nothing", async (_way, ends, call) => {
      let closed: Awaited<ReturnType<typeof record>> = null;
      duringTool = async () => {
        const claim = await record();
        await sweep(11);
        closed = await record(claim!.id);
      };
      const res = await call(ends === "fails");
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(await res.text()).not.toContain(ANSWER);
      expect(closed).toMatchObject({ status: "failed", x402PaymentHash: null, complianceHashState: "complete" });
      expect(await record(closed!.id)).toEqual(closed);
      expect(await verify(closed!.id)).toMatchObject({ verified: true, hash_valid: true });
      expect(chain.settle).not.toHaveBeenCalled();
    }, 60_000);

  it.each([["succeeds", false], ["fails", true]] as const)("an anonymous free call that %s after it was closed changes nothing", async (_ends, fail) => {
    let closed: Awaited<ReturnType<typeof record>> = null;
    duringTool = async () => {
      const [tool] = await db.select({ id: capabilities.id }).from(capabilities).where(eq(capabilities.slug, freeTool));
      const [{ id }] = await db.update(transactions)
        .set({ status: "failed", error: "The call was interrupted before it finished.", completedAt: new Date(), createdAt: new Date(Date.now() - 16 * 60_000) })
        .where(and(eq(transactions.capabilityId, tool!.id), eq(transactions.status, "executing"))).returning({ id: transactions.id });
      await hash();
      closed = await record(id);
    };
    const res = await send("/v1/do", { capability_slug: freeTool, inputs: { fail } }, false);
    expect(res.status).toBe(500);
    expect(await res.text()).not.toContain(ANSWER);
    expect(closed).toMatchObject({ status: "failed", complianceHashState: "complete" });
    expect(await record(closed!.id)).toEqual(closed);
    expect(await verify(closed!.id)).toMatchObject({ verified: true, hash_valid: true });
  }, 60_000);

  const claim = async () => {
    const { claimX402Payment } = await import("../lib/x402-payment-claims.js");
    return (await claimX402Payment(await ours(), null, solution.slug))!;
  };

  it("an answer that cannot be held is logged and does not stop the payment", async () => {
    const id = await claim();
    const { openClaimedX402Intent } = await import("../lib/x402-payment-claims.js");
    const { log } = await import("../lib/log.js");
    const logged = vi.spyOn(log, "error");
    const intent = await openClaimedX402Intent(id, { paymentHash: await ours(), slug: tool, priceCents: PRICE }, { output: { broken: "\u0000" } });
    expect(logged).toHaveBeenCalledWith(expect.objectContaining({ label: "x402-answer-not-held", transaction_id: id }), "x402-answer-not-held");
    logged.mockRestore();
    expect(intent.id).toBeTruthy();
    expect(await record()).toMatchObject({ id, status: "executing", output: null });
    expect(await db.select().from(x402SettlementIntents).where(eq(x402SettlementIntents.paymentHash, await ours()))).toHaveLength(1);
  });

  it("a settlement the reconciler already read from the chain is not reported lost", async () => {
    const { openClaimedX402Intent } = await import("../lib/x402-payment-claims.js");
    const { markSettled, markSettledFromChain } = await import("../lib/x402-settlement-intent.js");
    const { getDb } = await import("../db/index.js");
    const intent = await openClaimedX402Intent(await claim(), { paymentHash: await ours(), slug: tool, priceCents: PRICE }, { output: { ok: ANSWER } });
    expect(await markSettledFromChain(getDb(), { intentId: intent.id, settlementId })).toBe(true);
    await markSettled(getDb(), { intentId: intent.id, settlementId });
    expect(await openOrphans()).toEqual([]);

    // Another settlement for the same intent is money nobody else knows about.
    const first = settlementId;
    settlementId = `late-settlement-${randomUUID()}`;
    await markSettled(getDb(), { intentId: intent.id, settlementId });
    expect(await openOrphans()).toHaveLength(1);
    await db.delete(x402OrphanSettlements).where(inArray(x402OrphanSettlements.settlementId, [first, settlementId]));
  });
});
