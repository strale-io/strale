/**
 * Recovery gap 1.6 (x402 "settlement unknown"): the reconciler asks the chain
 * about an interrupted settlement instead of always handing it to a person.
 * The chain is mocked: tests never touch a real RPC or facilitator.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { transactions, x402SettlementIntents } from "../db/schema.js";
import { eurCentsToUsdcAtomic } from "../lib/x402-gateway.js";

const check = vi.hoisted(() => vi.fn());
vi.mock("../lib/x402-chain-status.js", () => ({ checkAuthorizationOnChain: check }));

if (process.env.DATABASE_URL_TEST) {
  process.env.AUDIT_HMAC_SECRET ??= "wp5-secret-at-least-32-chars-long-000000";
  process.env.ADMIN_SECRET ??= "wp5-admin-secret-at-least-32-chars-00000";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;
const STALE = new Date(Date.now() - 10 * 60 * 1000);
const PAYER = "0x" + "ab".repeat(20);

describeMaybe("x402 settlement chain check", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let mod: typeof import("./settlement-reconciler.js");
  const hashes: string[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    mod = await import("./settlement-reconciler.js");
  }, 120_000);
  afterAll(async () => { await client.end(); });
  beforeEach(() => check.mockReset());
  afterEach(async () => {
    for (const h of hashes.splice(0)) {
      await db.delete(transactions).where(eq(transactions.x402PaymentHash, h));
      const rows = await db.select({ s: x402SettlementIntents.settlementId })
        .from(x402SettlementIntents).where(eq(x402SettlementIntents.paymentHash, h));
      for (const r of rows) if (r.s) await db.delete(transactions).where(eq(transactions.x402SettlementId, r.s));
      await db.delete(x402SettlementIntents).where(eq(x402SettlementIntents.paymentHash, h));
    }
  });

  async function seed(opts: { withAuth?: boolean; chainChecks?: number; claim?: boolean } = {}) {
    const paymentHash = `wp5c-${randomUUID().slice(0, 12)}`;
    hashes.push(paymentHash);
    if (opts.claim) {
      await db.insert(transactions).values({
        userId: null, status: "executing", input: {}, priceCents: 0, paymentMethod: "x402",
        x402PaymentHash: paymentHash, complianceHashState: "deferred", receiptRail: "x402",
      });
    }
    const [row] = await db.insert(x402SettlementIntents).values({
      paymentHash, slug: "wp5c-probe", priceCents: 25, state: "settling", updatedAt: STALE,
      payerAddress: opts.withAuth === false ? null : PAYER,
      authorizationNonce: opts.withAuth === false ? null : "0x" + "cd".repeat(32),
      authorizationValidBefore: opts.withAuth === false ? null : new Date(Date.now() + 3600_000),
      chainChecks: opts.chainChecks ?? 0,
    }).returning({ id: x402SettlementIntents.id });
    return { paymentHash, id: row.id };
  }
  const intentOf = async (id: string) =>
    (await db.select().from(x402SettlementIntents).where(eq(x402SettlementIntents.id, id)))[0];

  it("chain says spent: intent settles with the tx hash and the lost row is recovered", async () => {
    const { id, paymentHash } = await seed({ claim: true });
    const tx = "0x" + "ef".repeat(32);
    check.mockResolvedValue({ kind: "spent", settlementId: tx });
    const s = await mod.reconcileSettlementsOnce();
    expect(s.chainSettled).toBe(1);
    expect(s.recovered).toBe(1);
    const i = await intentOf(id);
    expect(i.state).toBe("recorded");
    expect(i.settlementId).toBe(tx);
    const [t] = await db.select().from(transactions).where(eq(transactions.x402SettlementId, tx));
    expect(t.status).toBe("failed");
    expect(t.priceCents).toBe(25);
    expect(t.x402PaymentHash).toBe(paymentHash);
  }, 60_000);

  it("chain says expired unspent: intent fails, claim row closed, hash slot freed, nothing recovered", async () => {
    const { id, paymentHash } = await seed({ claim: true });
    // As openClaimedX402Intent leaves the claim while the outcome is unknown.
    const [claim] = await db.update(transactions).set({ output: { ok: "unpaid answer" }, provenance: { source: "unpaid answer" }, auditTrail: { note: "unpaid answer" }, x402PayerHash: "unpaid-payer" })
      .where(eq(transactions.x402PaymentHash, paymentHash)).returning({ id: transactions.id });
    check.mockResolvedValue({ kind: "expired_unspent" });
    const s = await mod.reconcileSettlementsOnce();
    expect(s.chainFailed).toBe(1);
    expect(s.recovered).toBe(0);
    const i = await intentOf(id);
    expect(i.state).toBe("failed");
    expect(i.failureReason).toMatch(/expired unspent/);
    const claims = await db.select().from(transactions).where(eq(transactions.x402PaymentHash, paymentHash));
    expect(claims).toHaveLength(0); // slot freed: the claim row no longer owns the hash
    const [closed] = await db.select().from(transactions).where(eq(transactions.id, claim.id));
    expect(closed).toMatchObject({ status: "failed", priceCents: 0, error: "Payment authorization expired unspent (verified on-chain); nothing was charged",
      output: null, provenance: null, auditTrail: null, x402PayerHash: null });
  }, 60_000);

  it("authorization spent but not to us: escalated for a person, never recorded as paid, price passed to the check", async () => {
    const { id, paymentHash } = await seed({ claim: true });
    const tx = "0x" + "ef".repeat(32);
    check.mockResolvedValue({ kind: "spent_elsewhere", settlementId: tx, reason: "no transfer to our wallet" });
    const s = await mod.reconcileSettlementsOnce();
    expect(s.escalated).toBe(1);
    expect(s.chainSettled).toBe(0);
    expect(s.recovered).toBe(0);
    expect(check.mock.calls[0][0].minAtomic).toBe(BigInt(eurCentsToUsdcAtomic(25)));
    const i = await intentOf(id);
    expect(i.state).toBe("escalated");
    expect(i.settlementId).toBeNull();
    const rows = await db.select().from(transactions).where(eq(transactions.x402SettlementId, tx));
    expect(rows).toHaveLength(0);
    // The claim is not freed: the output was delivered, nothing reached us.
    const claims = await db.select().from(transactions).where(eq(transactions.x402PaymentHash, paymentHash));
    expect(claims).toHaveLength(1);
  }, 60_000);

  it.each([
    { kind: "pending" },
    { kind: "unknown", reason: "rpc down" },
    { kind: "spent_unlocated", reason: "no log" },
  ])("inconclusive ($kind): stays settling, counted, re-checked later, never guessed", async (verdict) => {
    const { id } = await seed();
    check.mockResolvedValue(verdict);
    const s = await mod.reconcileSettlementsOnce();
    expect(s.chainPending).toBe(1);
    const i = await intentOf(id);
    expect(i.state).toBe("settling");
    expect(i.chainChecks).toBe(1);
    expect(i.lastChainCheckAt).not.toBeNull();
    // Back inside the stale window, so the next tick does not re-pick it.
    check.mockClear();
    await mod.reconcileSettlementsOnce();
    expect(check).not.toHaveBeenCalled();
  }, 60_000);

  it("expired verdict but a live request moved the intent on meanwhile: its claim is left alone", async () => {
    const { id, paymentHash } = await seed({ claim: true });
    check.mockImplementation(async () => {
      // The live request finishes while the chain lookup is in flight.
      await db.update(x402SettlementIntents).set({ state: "settled" }).where(eq(x402SettlementIntents.id, id));
      return { kind: "expired_unspent" };
    });
    const s = await mod.reconcileSettlementsOnce();
    expect(s.chainFailed).toBe(0);
    const [claim] = await db.select().from(transactions).where(eq(transactions.x402PaymentHash, paymentHash));
    expect(claim.status).toBe("executing");
  }, 60_000);

  it("spent verdict that cannot be written (settlement id already taken) is counted and escalated, not retried forever", async () => {
    const tx = "0x" + "9a".repeat(32);
    const taken = await seed();
    await db.update(x402SettlementIntents).set({ state: "recorded", settlementId: tx })
      .where(eq(x402SettlementIntents.id, taken.id));
    const { id } = await seed({ chainChecks: mod.MAX_CHAIN_CHECKS - 1 });
    check.mockResolvedValue({ kind: "spent", settlementId: tx });
    await mod.reconcileSettlementsOnce();
    const i = await intentOf(id);
    expect(i.chainChecks).toBe(mod.MAX_CHAIN_CHECKS);
    expect(i.state).toBe("escalated");
  }, 60_000);

  it("escalates to a person once the check limit is reached, with the reason recorded", async () => {
    const { id } = await seed({ chainChecks: mod.MAX_CHAIN_CHECKS - 1 });
    check.mockResolvedValue({ kind: "unknown", reason: "rpc down" });
    const s = await mod.reconcileSettlementsOnce();
    expect(s.escalated).toBe(1);
    const i = await intentOf(id);
    expect(i.state).toBe("escalated");
    expect(i.failureReason).toMatch(/inconclusive after 12/);
  }, 60_000);

  it("an intent without authorization data keeps the old path: escalated, chain never asked", async () => {
    const { id } = await seed({ withAuth: false });
    const s = await mod.reconcileSettlementsOnce();
    expect(s.escalated).toBe(1);
    expect(check).not.toHaveBeenCalled();
    expect((await intentOf(id)).state).toBe("escalated");
  }, 60_000);

  it("is bounded: at most CHAIN_LOOKUPS_PER_TICK lookups per tick, the rest untouched", async () => {
    const ids: string[] = [];
    for (let i = 0; i < mod.CHAIN_LOOKUPS_PER_TICK + 3; i++) ids.push((await seed()).id);
    check.mockResolvedValue({ kind: "pending" });
    const s = await mod.reconcileSettlementsOnce();
    expect(check).toHaveBeenCalledTimes(mod.CHAIN_LOOKUPS_PER_TICK);
    expect(s.chainDeferred).toBeGreaterThanOrEqual(3);
    const deferred = (await Promise.all(ids.map(intentOf))).filter((i) => i.chainChecks === 0);
    expect(deferred.length).toBeGreaterThanOrEqual(3);
  }, 60_000);

  it("is idempotent: a second tick after spent changes nothing", async () => {
    const { id } = await seed();
    check.mockResolvedValue({ kind: "spent", settlementId: "0x" + "12".repeat(32) });
    await mod.reconcileSettlementsOnce();
    check.mockClear();
    const s = await mod.reconcileSettlementsOnce();
    expect(s.recovered).toBe(0);
    expect(check).not.toHaveBeenCalled();
    expect((await intentOf(id)).state).toBe("recorded");
  }, 60_000);
});
