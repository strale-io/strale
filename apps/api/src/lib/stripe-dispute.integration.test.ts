/**
 * A card dispute on a top-up, against a real Postgres (lib/stripe-dispute.ts).
 *
 * What a mocked db cannot show: the dispute finds the top-up by the ledger's
 * own Stripe reference (an auto top-up's PaymentIntent, or a Checkout
 * session looked up at Stripe), takes back exactly the bonus that payment
 * earned under the wallet lock, never below zero, at most once per bonus
 * however often Stripe redelivers or disputes, and switches auto top-up off.
 * Stripe is a double: these tests are about our ledger, not Stripe's.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

// The launch switch on, so a top-up earns its bonus.
vi.mock("./pricing-constants.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./pricing-constants.js")>()),
  TOPUP_OFFERS_LIVE: 1,
}));

import { useTestDatabase } from "../test-support/integration-db.js";
import { autoTopupSettings, users, wallets, walletTransactions } from "../db/schema.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("card dispute on a top-up against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let dispute: typeof import("./stripe-dispute.js");
  let credit: typeof import("./stripe-topup-credit.js");
  const seeded: { userId: string; walletId: string }[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    dispute = await import("./stripe-dispute.js");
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

  async function seed(opts: { autoTopUp?: boolean } = {}) {
    const userId = randomUUID();
    const walletId = randomUUID();
    seeded.push({ userId, walletId });
    await db.insert(users).values({ id: userId, email: `dsp-${userId}@example.test`, apiKeyHash: `hash-${userId}`, keyPrefix: "sk_test_dsp" });
    await db.insert(wallets).values({ id: walletId, userId, balanceCents: 0 });
    if (opts.autoTopUp) {
      await db.insert(autoTopupSettings).values({
        userId,
        enabled: true,
        thresholdCents: 1000,
        amountCents: 10_000,
        stripeCustomerId: "cus_test",
        stripePaymentMethodId: "pm_disputed",
      });
    }
    return { userId, walletId };
  }

  async function balance(walletId: string) {
    const [w] = await db.select({ b: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId));
    return w!.b;
  }

  async function reversals(walletId: string) {
    return db
      .select()
      .from(walletTransactions)
      .where(and(eq(walletTransactions.walletId, walletId), eq(walletTransactions.type, "bonus_reversal")));
  }

  /** A Stripe double that knows which Checkout session a PaymentIntent belongs to. */
  function stripeWith(sessions: Record<string, string> = {}) {
    const list = vi.fn(async (p: { payment_intent: string }) => ({
      data: sessions[p.payment_intent] ? [{ id: sessions[p.payment_intent] }] : [],
    }));
    return { stripe: { checkout: { sessions: { list } } } as never, list };
  }

  async function spend(walletId: string, cents: number) {
    await db.transaction(async (tx) => {
      const [w] = await tx.select({ id: wallets.id, balanceCents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, walletId)).for("update");
      const { debit } = await import("./wallet-service.js");
      await debit(tx, { wallet: w!, amountCents: cents, description: "test purchase" });
    });
  }

  it("takes back an auto top-up's bonus once, and switches auto top-up off", async () => {
    const a = await seed({ autoTopUp: true });
    const piId = `pi_test_${randomUUID()}`;
    expect(await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 50_000, stripeRef: piId, label: "Auto top-up" }))
      .toMatchObject({ kind: "credited", bonusCents: 7500 });
    expect(await balance(a.walletId)).toBe(57_500);

    const { stripe, list } = stripeWith();
    const disputeId = `dp_test_${randomUUID()}`;
    const first = await dispute.handleTopUpDispute(db, stripe, { id: disputeId, payment_intent: piId });
    expect(first).toMatchObject({
      kind: "handled",
      userId: a.userId,
      topUpRef: piId,
      topUpCents: 50_000,
      bonusCents: 7500,
      reversedCents: 7500,
      alreadyReversed: false,
      balanceAfterCents: 50_000,
      detachPaymentMethodId: "pm_disputed",
    });
    // Found from the ledger; Stripe was not asked.
    expect(list).not.toHaveBeenCalled();
    // The bonus is gone; the paid amount stays for a person to decide on.
    expect(await balance(a.walletId)).toBe(50_000);
    const [row] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(row).toMatchObject({ enabled: false, stripePaymentMethodId: null, lastStatus: "turned_off" });

    // Stripe redelivers the event: nothing more is taken.
    const again = await dispute.handleTopUpDispute(db, stripe, { id: disputeId, payment_intent: piId });
    expect(again).toMatchObject({ kind: "handled", alreadyReversed: true, reversedCents: 0 });
    expect(await balance(a.walletId)).toBe(50_000);
    const rows = await reversals(a.walletId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ amountCents: -7500, stripeSessionId: `${piId}:bonus:reversed` });

    // A second dispute on the same payment cannot take the bonus back twice.
    const second = await dispute.handleTopUpDispute(db, stripe, { id: `dp_test_${randomUUID()}`, payment_intent: piId });
    expect(second).toMatchObject({ kind: "handled", alreadyReversed: true, reversedCents: 0 });
    expect(await balance(a.walletId)).toBe(50_000);
    expect(await reversals(a.walletId)).toHaveLength(1);
  });

  it("finds a Checkout top-up through its session, and never takes the balance below zero", async () => {
    const a = await seed();
    const piId = `pi_test_${randomUUID()}`;
    const sessionId = `cs_test_${randomUUID()}`;
    await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 10_000, stripeRef: sessionId, label: "Stripe top-up" });
    expect(await balance(a.walletId)).toBe(11_000);
    // The customer spends all but €4 before disputing.
    await spend(a.walletId, 10_600);

    const { stripe, list } = stripeWith({ [piId]: sessionId });
    const out = await dispute.handleTopUpDispute(db, stripe, { id: `dp_test_${randomUUID()}`, payment_intent: { id: piId } });
    expect(list).toHaveBeenCalledWith({ payment_intent: piId, limit: 1 });
    expect(out).toMatchObject({ kind: "handled", topUpRef: sessionId, bonusCents: 1000, reversedCents: 400, balanceAfterCents: 0, detachPaymentMethodId: null });
    expect(await balance(a.walletId)).toBe(0);
  });

  it("takes nothing for a top-up that earned no bonus, or a payment that is not a top-up", async () => {
    const a = await seed();
    const sessionId = `cs_test_${randomUUID()}`;
    const piId = `pi_test_${randomUUID()}`;
    await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 2000, stripeRef: sessionId, label: "Stripe top-up" });

    const { stripe } = stripeWith({ [piId]: sessionId });
    expect(await dispute.handleTopUpDispute(db, stripe, { id: `dp_test_${randomUUID()}`, payment_intent: piId }))
      .toMatchObject({ kind: "handled", bonusCents: 0, reversedCents: 0 });
    expect(await balance(a.walletId)).toBe(2000);
    expect(await reversals(a.walletId)).toHaveLength(0);

    const unknownPi = `pi_test_${randomUUID()}`;
    expect(await dispute.handleTopUpDispute(db, stripeWith().stripe, { id: `dp_test_${randomUUID()}`, payment_intent: unknownPi }))
      .toEqual({ kind: "no_top_up", paymentIntentId: unknownPi });
    expect(await dispute.handleTopUpDispute(db, stripeWith().stripe, { id: `dp_test_${randomUUID()}`, payment_intent: null }))
      .toEqual({ kind: "no_top_up", paymentIntentId: null });
  });
});
