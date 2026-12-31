/**
 * Auto top-up and the top-up bonus against a real Postgres.
 *
 * What a mocked db cannot show: the claim's conditions (threshold, lease,
 * daily cap, closed accounts) as one UPDATE over real rows; that a key left by
 * a crash is looked up at Stripe (a list of the claim's customer since the
 * claim), never resent and never replaced while held; that the pre-charge
 * check renews the lease, refuses a claim older than one lease and re-checks the balance;
 * that a late settlement for an old charge leaves a newer attempt alone; and
 * that crediting is once per PaymentIntent with the bonus written in the same
 * transaction.
 * Stripe is a double: these tests are about our ledger, not Stripe's.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

// The launch switch on, so the bonus is exercised; production keeps it off
// until the terms wording is approved.
vi.mock("./pricing-constants.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pricing-constants.js")>()),
  TOPUP_OFFERS_LIVE: 1,
}));

import { useTestDatabase } from "../test-support/integration-db.js";
import { loadPageBonus } from "../test-support/page-bonus.js";
import { SUGGESTED_TOPUP_CENTS } from "./pricing-constants.js";
import { TOPUP_BONUS_TIERS } from "./topup-bonus.js";
import { autoTopupSettings, users, wallets, walletTransactions } from "../db/schema.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("auto top-up and bonus against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let lib: typeof import("./auto-topup.js");
  let credit: typeof import("./stripe-topup-credit.js");
  const seeded: { userId: string; walletId: string }[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    lib = await import("./auto-topup.js");
    credit = await import("./stripe-topup-credit.js");
  }, 120_000);

  afterAll(async () => {
    await client.end();
  });

  afterEach(async () => {
    for (const { userId, walletId } of seeded.splice(0)) {
      await db.delete(autoTopupSettings).where(eq(autoTopupSettings.userId, userId));
      await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
      await db.delete(wallets).where(eq(wallets.id, walletId));
      await db.delete(users).where(eq(users.id, userId));
    }
  });

  async function seed(balanceCents: number, opts: { thresholdCents?: number; amountCents?: number; enabled?: boolean } = {}) {
    const userId = randomUUID();
    const walletId = randomUUID();
    seeded.push({ userId, walletId });
    await db.insert(users).values({ id: userId, email: `atu-${userId}@example.test`, apiKeyHash: `hash-${userId}`, keyPrefix: "sk_test_atu" });
    await db.insert(wallets).values({ id: walletId, userId, balanceCents });
    await db.insert(autoTopupSettings).values({
      userId,
      enabled: opts.enabled ?? true,
      thresholdCents: opts.thresholdCents ?? 1000,
      amountCents: opts.amountCents ?? 2500,
      stripeCustomerId: "cus_test",
      stripePaymentMethodId: "pm_test",
    });
    return { userId, walletId };
  }

  const mine = <T extends { userId: string }>(claims: T[], userId: string) => claims.filter((c) => c.userId === userId);

  async function balance(walletId: string) {
    const [w] = await db.select({ b: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId));
    return w!.b;
  }

  function stripeSucceeding() {
    const create = vi.fn(async (p: { amount: number; metadata: Record<string, string> }, o: { idempotencyKey: string }) => ({
      id: `pi_test_${o.idempotencyKey.slice(-12)}`,
      status: "succeeded",
      amount_received: p.amount,
      currency: "eur",
      metadata: p.metadata,
    }));
    return { stripe: { paymentIntents: { create } } as never, create };
  }

  it("claims only accounts below their threshold, and leases the claim", async () => {
    const low = await seed(500);
    const high = await seed(5000);
    const off = await seed(0, { enabled: false });

    const first = await lib.claimCharges(db, 1000);
    expect(mine(first, low.userId)).toHaveLength(1);
    expect(mine(first, high.userId)).toHaveLength(0);
    expect(mine(first, off.userId)).toHaveLength(0);
    expect(mine(first, low.userId)[0]!.chargeKey).toMatch(/^auto-topup:/);

    // Leased: a second worker does not take it.
    expect(mine(await lib.claimCharges(db, 1000), low.userId)).toHaveLength(0);
  });

  it("charges, credits once with the bonus, and releases the claim", async () => {
    const a = await seed(0, { amountCents: 10_000 });
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    const { stripe, create } = stripeSucceeding();

    expect(await lib.chargeClaimed(db, stripe, claim!)).toBe("credited");
    expect(create).toHaveBeenCalledTimes(1);
    expect(await balance(a.walletId)).toBe(11_000);

    const ledger = await db.select().from(walletTransactions).where(eq(walletTransactions.walletId, a.walletId));
    expect(ledger.map((r) => [r.type, r.amountCents]).sort()).toEqual([["top_up", 10_000], ["top_up_bonus", 1000]]);
    const topUpRef = ledger.find((r) => r.type === "top_up")!.stripeSessionId!;
    expect(topUpRef).toMatch(/^pi_test_/);
    // The bonus is linked to the payment that earned it, so a dispute can take it back.
    expect(ledger.find((r) => r.type === "top_up_bonus")!.stripeSessionId).toBe(`${topUpRef}:bonus`);

    // The webhook backup arriving for the same PaymentIntent credits nothing more.
    const piId = ledger.find((r) => r.type === "top_up")!.stripeSessionId!;
    expect(await lib.settleIntent(db, a.userId, { id: piId, status: "succeeded", amount_received: 10_000, currency: "eur", metadata: {} } as never)).toBe("duplicate");
    expect(await balance(a.walletId)).toBe(11_000);

    const [row] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(row).toMatchObject({ chargeKey: null, attemptStartedAt: null, lastStatus: "succeeded" });
    expect(row!.lastChargedAt).not.toBeNull();
  });

  const failing = () =>
    ({ paymentIntents: { create: vi.fn(async () => { throw Object.assign(new Error("ECONNRESET"), { type: "StripeConnectionError" }); }) } }) as never;
  const expireLease = (userId: string) =>
    db.execute(sql`UPDATE auto_topup_settings SET attempt_started_at = now() - interval '20 minutes' WHERE user_id = ${userId}::uuid`);
  function listOf(items: unknown[]) {
    return { async *[Symbol.asyncIterator]() { yield* items; } };
  }

  const row = async (userId: string) => (await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, userId)))[0]!;

  it("a crash leaves the key; it is looked up at Stripe after the lease, never resent or replaced", async () => {
    const a = await seed(0);
    const [first] = mine(await lib.claimCharges(db, 1000), a.userId);
    expect(await lib.chargeClaimed(db, failing(), first!)).toBe("retry");

    // A held key is never claimed for a new charge, before or after the lease.
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);
    await expireLease(a.userId);
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);

    // Recovery finds the charge Stripe made under that key and credits it once.
    const claimedAt = (await row(a.userId)).chargeClaimedAt!;
    const list = vi.fn(() => listOf([
      { id: `pi_rec_${randomUUID()}`, status: "succeeded", amount_received: 2500, currency: "eur", metadata: { charge_key: first!.chargeKey } },
    ]));
    const create = vi.fn();
    await lib.recoverStaleCharges(db, { paymentIntents: { list, create } } as never, 1000);
    const listed = (list.mock.calls as unknown as Array<[{ customer: string; created: { gte: number } }]>)
      .find(([q]) => q.customer === "cus_test")![0];
    expect(listed.created.gte).toBe(Math.floor(new Date(claimedAt).getTime() / 1000) - 15 * 60);
    expect(create).not.toHaveBeenCalled();
    expect(await balance(a.walletId)).toBe(2500);
    expect(await row(a.userId)).toMatchObject({ chargeKey: null, chargeCustomerId: null, chargeClaimedAt: null, attemptStartedAt: null, lastStatus: "succeeded" });
  });

  it("recovery releases a key Stripe never charged, and the next claim gets a new key", async () => {
    const a = await seed(0);
    const [first] = mine(await lib.claimCharges(db, 1000), a.userId);
    await lib.chargeClaimed(db, failing(), first!);
    await expireLease(a.userId);
    await lib.recoverStaleCharges(db, { paymentIntents: { list: vi.fn(() => listOf([])) } } as never, 1000);
    expect(await row(a.userId)).toMatchObject({ chargeKey: null, lastStatus: "not_charged" });
    const [again] = mine(await lib.claimCharges(db, 1000), a.userId);
    expect(again!.chargeKey).not.toBe(first!.chargeKey);
  });

  it("a late settlement for an old charge leaves a newer attempt's key and lease alone", async () => {
    const a = await seed(0);
    const [current] = mine(await lib.claimCharges(db, 1000), a.userId);
    await lib.chargeClaimed(db, failing(), current!);
    const oldKey = `auto-topup:${a.userId}:${randomUUID()}`;
    expect(await lib.settleIntent(db, a.userId, { id: `pi_old_${randomUUID()}`, status: "succeeded", amount_received: 2500, currency: "eur", metadata: { charge_key: oldKey } } as never)).toBe("credited");
    const r = await row(a.userId);
    expect(r.chargeKey).toBe(current!.chargeKey);
    expect(r.attemptStartedAt).not.toBeNull();
  });

  it("switching off or changing the card mid-flight keeps the key, and the customer it was charged under, for recovery", async () => {
    const a = await seed(0);
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    await lib.chargeClaimed(db, failing(), claim!);
    expect(await lib.saveAutoTopUpCard(db, { userId: a.userId, customerId: "cus_new", paymentMethodId: "pm_new", brand: "visa", last4: "4242", thresholdCents: 1000, amountCents: 5000 }))
      .toEqual({ replacedPaymentMethodId: "pm_test" });
    expect(await lib.disableAutoTopUp(db, a.userId)).toBe("pm_new");
    expect((await row(a.userId)).chargeKey).toBe(claim!.chargeKey);
    await expireLease(a.userId);
    const rows = (await db.execute(lib.staleAttemptSql(1000))) as unknown as Array<{ user_id: string; charge_customer_id: string }>;
    expect(rows.find((r) => r.user_id === a.userId)?.charge_customer_id).toBe("cus_test");
  });

  it("the pre-charge check renews the lease, so a slow charge is not recovered while it runs", async () => {
    const a = await seed(0);
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    await expireLease(a.userId);
    // The charge starts after the lease would have run out; the check renews it.
    expect(await lib.chargeClaimed(db, failing(), claim!)).toBe("retry");
    const rows = (await db.execute(lib.staleAttemptSql(1000))) as unknown as Array<{ user_id: string }>;
    expect(rows.some((r) => r.user_id === a.userId)).toBe(false);
  });

  it("does not charge once the claim is older than one lease: recovery may already be looking the key up", async () => {
    const a = await seed(0);
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    await db.execute(sql`UPDATE auto_topup_settings SET attempt_started_at = now() - interval '20 minutes', charge_claimed_at = now() - interval '20 minutes' WHERE user_id = ${a.userId}::uuid`);
    // Another replica's recovery takes the row over and starts its Stripe lookup.
    const taken = (await db.execute(lib.staleAttemptSql(1000))) as unknown as Array<{ user_id: string }>;
    expect(taken.some((r) => r.user_id === a.userId)).toBe(true);
    const { stripe, create } = stripeSucceeding();
    expect(await lib.chargeClaimed(db, stripe, claim!)).toBe("skipped");
    expect(create).not.toHaveBeenCalled();
    expect((await row(a.userId)).chargeKey).toBeNull();
  });

  it("does not charge when the balance was topped up since the claim", async () => {
    const a = await seed(0);
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    await db.update(wallets).set({ balanceCents: 5000 }).where(eq(wallets.id, a.walletId));
    const { stripe, create } = stripeSucceeding();
    expect(await lib.chargeClaimed(db, stripe, claim!)).toBe("skipped");
    expect(create).not.toHaveBeenCalled();
    expect((await row(a.userId)).chargeKey).toBeNull();
  });

  it("does not charge once the account is switched off after the claim", async () => {
    const a = await seed(0);
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    await lib.disableAutoTopUp(db, a.userId);
    const { stripe, create } = stripeSucceeding();
    expect(await lib.chargeClaimed(db, stripe, claim!)).toBe("skipped");
    expect(create).not.toHaveBeenCalled();
    expect((await row(a.userId)).chargeKey).toBeNull();
  });

  it("stops at three charges in 24 hours", async () => {
    const a = await seed(0);
    for (let i = 0; i < 3; i++) {
      await db.insert(walletTransactions).values({ walletId: a.walletId, amountCents: 2500, type: "top_up", stripeSessionId: `pi_cap_${randomUUID()}` });
    }
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);
  });

  it("never claims a closed account", async () => {
    const a = await seed(0);
    await db.update(users).set({ deletedAt: sql`now()` }).where(eq(users.id, a.userId));
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);
  });

  it("a declined card switches auto top-up off and is not claimed again", async () => {
    const a = await seed(0);
    const [claim] = mine(await lib.claimCharges(db, 1000), a.userId);
    const declining = { paymentIntents: { create: vi.fn(async () => { throw Object.assign(new Error("declined"), { type: "StripeCardError", code: "card_declined" }); }) } } as never;
    expect(await lib.chargeClaimed(db, declining, claim!)).toBe("failed");
    const [row] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(row).toMatchObject({ enabled: false, chargeKey: null, lastStatus: "failed", lastError: "card_declined" });
    await db.execute(sql`UPDATE auto_topup_settings SET attempt_started_at = NULL WHERE user_id = ${a.userId}::uuid`);
    expect(mine(await lib.claimCharges(db, 1000), a.userId)).toHaveLength(0);
  });

  it("a Checkout top-up under €100 earns no bonus; one of €500 earns 15%", async () => {
    const a = await seed(0);
    expect(await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 9_999, stripeRef: `cs_test_${randomUUID()}`, label: "Stripe top-up" }))
      .toEqual({ kind: "credited", amountCents: 9_999, bonusCents: 0 });
    const ref = `cs_test_${randomUUID()}`;
    expect(await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 50_000, stripeRef: ref, label: "Stripe top-up" }))
      .toEqual({ kind: "credited", amountCents: 50_000, bonusCents: 7_500 });
    expect(await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 50_000, stripeRef: ref, label: "Stripe top-up" }))
      .toEqual({ kind: "duplicate" });
    expect(await balance(a.walletId)).toBe(9_999 + 50_000 + 7_500);
  });

  it.each(SUGGESTED_TOPUP_CENTS)("a top-up of the suggested %i cents credits the bonus the page shows", async (amount) => {
    const a = await seed(0);
    const shown = (await loadPageBonus())(amount, TOPUP_BONUS_TIERS);
    expect(await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: amount, stripeRef: `cs_test_${randomUUID()}`, label: "Stripe top-up" }))
      .toEqual({ kind: "credited", amountCents: amount, bonusCents: shown });
    expect(await balance(a.walletId)).toBe(amount + shown);
    const rows = await db.select().from(walletTransactions).where(eq(walletTransactions.walletId, a.walletId));
    expect(rows.filter((r) => r.type === "top_up_bonus").map((r) => r.amountCents)).toEqual(shown > 0 ? [shown] : []);
  });

  it("turning it off keeps the row, so a replayed checkout cannot switch it back on", async () => {
    const a = await seed(0);
    expect(await lib.disableAutoTopUp(db, a.userId)).toBe("pm_test");
    const row = await lib.getAutoTopUpRow(db, a.userId);
    expect(row).toMatchObject({ enabled: false, stripePaymentMethodId: null });
    expect(await lib.updateAutoTopUp(db, a.userId, { thresholdCents: 1000, amountCents: 2500, enabled: true })).toBe("no_card");
  });
});
