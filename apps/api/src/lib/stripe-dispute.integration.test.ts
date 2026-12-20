/**
 * A card dispute or refund on a top-up, against a real Postgres
 * (lib/stripe-dispute.ts; Terms §4 "Refunds and disputed payments").
 *
 * What a mocked db cannot show: the handler finds the top-up by the ledger's
 * own Stripe reference (an auto top-up's PaymentIntent, or a Checkout
 * session looked up at Stripe), takes back the credit that payment added
 * (bonus first, then the paid credit) under the wallet lock, never below
 * zero, and never more than the top-up added however often Stripe redelivers,
 * refunds in parts or disputes after a refund. A dispute also switches auto
 * top-up off; a refund does not. Stripe is a double: these tests are about our
 * ledger, not Stripe's.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { and, eq, inArray } from "drizzle-orm";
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
      .where(and(eq(walletTransactions.walletId, walletId), inArray(walletTransactions.type, ["bonus_reversal", "credit_reversal"])))
      .orderBy(walletTransactions.createdAt);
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

  it("takes back an auto top-up's credit and bonus once, and switches auto top-up off", async () => {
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
      owedCents: 57_500,
      alreadyTakenCents: 0,
      bonusTakenCents: 7500,
      creditTakenCents: 50_000,
      shortfallCents: 0,
      balanceAfterCents: 0,
      detachPaymentMethodId: "pm_disputed",
    });
    // Found from the ledger; Stripe was not asked.
    expect(list).not.toHaveBeenCalled();
    expect(await balance(a.walletId)).toBe(0);
    const [row] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(row).toMatchObject({ enabled: false, stripePaymentMethodId: null, lastStatus: "turned_off" });

    // Stripe redelivers the event: nothing more is taken.
    const again = await dispute.handleTopUpDispute(db, stripe, { id: disputeId, payment_intent: piId });
    expect(again).toMatchObject({ kind: "handled", alreadyTakenCents: 57_500, bonusTakenCents: 0, creditTakenCents: 0, shortfallCents: 0 });
    // A second dispute on the same payment cannot take it back twice.
    const second = await dispute.handleTopUpDispute(db, stripe, { id: `dp_test_${randomUUID()}`, payment_intent: piId });
    expect(second).toMatchObject({ kind: "handled", bonusTakenCents: 0, creditTakenCents: 0 });
    expect(await balance(a.walletId)).toBe(0);
    const rows = await reversals(a.walletId);
    expect(rows.map((r) => ({ type: r.type, amountCents: r.amountCents, ref: r.stripeSessionId }))).toEqual([
      { type: "bonus_reversal", amountCents: -7500, ref: `${piId}:bonus:reversed:${disputeId}` },
      { type: "credit_reversal", amountCents: -50_000, ref: `${piId}:reversed:${disputeId}` },
    ]);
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
    expect(out).toMatchObject({
      kind: "handled",
      topUpRef: sessionId,
      bonusCents: 1000,
      bonusTakenCents: 400,
      creditTakenCents: 0,
      shortfallCents: 10_600,
      balanceAfterCents: 0,
      detachPaymentMethodId: null,
    });
    expect(await balance(a.walletId)).toBe(0);
  });

  it("takes back a top-up that earned no bonus, and nothing for a payment that is not a top-up", async () => {
    const a = await seed();
    const sessionId = `cs_test_${randomUUID()}`;
    const piId = `pi_test_${randomUUID()}`;
    await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 2000, stripeRef: sessionId, label: "Stripe top-up" });

    const { stripe } = stripeWith({ [piId]: sessionId });
    expect(await dispute.handleTopUpDispute(db, stripe, { id: `dp_test_${randomUUID()}`, payment_intent: piId }))
      .toMatchObject({ kind: "handled", bonusCents: 0, bonusTakenCents: 0, creditTakenCents: 2000 });
    expect(await balance(a.walletId)).toBe(0);

    const unknownPi = `pi_test_${randomUUID()}`;
    expect(await dispute.handleTopUpDispute(db, stripeWith().stripe, { id: `dp_test_${randomUUID()}`, payment_intent: unknownPi }))
      .toEqual({ kind: "no_top_up", paymentIntentId: unknownPi });
    expect(await dispute.handleTopUpDispute(db, stripeWith().stripe, { id: `dp_test_${randomUUID()}`, payment_intent: null }))
      .toEqual({ kind: "no_top_up", paymentIntentId: null });
  });

  it("takes back a refund's share, part by part, once each", async () => {
    const a = await seed({ autoTopUp: true });
    const piId = `pi_test_${randomUUID()}`;
    const sessionId = `cs_test_${randomUUID()}`;
    await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 20_000, stripeRef: sessionId, label: "Stripe top-up" });
    expect(await balance(a.walletId)).toBe(22_000);
    const { stripe } = stripeWith({ [piId]: sessionId });
    const chargeId = `ch_test_${randomUUID()}`;

    // A quarter refunded: a quarter of the credit and of the bonus.
    const part = await dispute.handleTopUpRefund(db, stripe, { id: chargeId, amount: 20_000, amount_refunded: 5000, payment_intent: piId });
    expect(part).toMatchObject({ kind: "handled", owedCents: 5500, bonusTakenCents: 500, creditTakenCents: 5000, balanceAfterCents: 16_500, detachPaymentMethodId: null });
    // Redelivered: nothing more.
    expect(await dispute.handleTopUpRefund(db, stripe, { id: chargeId, amount: 20_000, amount_refunded: 5000, payment_intent: piId }))
      .toMatchObject({ bonusTakenCents: 0, creditTakenCents: 0 });
    expect(await balance(a.walletId)).toBe(16_500);

    // The rest refunded: amount_refunded is cumulative, so only the difference goes.
    const rest = await dispute.handleTopUpRefund(db, stripe, { id: chargeId, amount: 20_000, amount_refunded: 20_000, payment_intent: { id: piId } });
    expect(rest).toMatchObject({ owedCents: 22_000, alreadyTakenCents: 5500, bonusTakenCents: 1500, creditTakenCents: 15_000, balanceAfterCents: 0 });

    // A dispute after a full refund takes nothing more. Auto top-up was already
    // paused by the refund, so the dispute removes the card but does not
    // report switching it off.
    expect(await dispute.handleTopUpDispute(db, stripe, { id: `dp_test_${randomUUID()}`, payment_intent: piId }))
      .toMatchObject({ bonusTakenCents: 0, creditTakenCents: 0, shortfallCents: 0, autoTopUpTurnedOff: false, detachPaymentMethodId: "pm_disputed" });
    expect(await balance(a.walletId)).toBe(0);
    expect(await reversals(a.walletId)).toHaveLength(4);

    // The refund paused auto top-up and kept the card; the dispute removed it.
    const [row] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(row).toMatchObject({ enabled: false, stripePaymentMethodId: null });
  });

  it("pauses auto top-up on a refund, keeping the card, so the card is not charged again at once", async () => {
    // Review finding: with auto top-up left on, the refund drops the balance
    // below the threshold and the next tick charges the same card again.
    const a = await seed({ autoTopUp: true });
    const piId = `pi_test_${randomUUID()}`;
    await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 10_000, stripeRef: piId, label: "Auto top-up" });
    const chargeId = `ch_test_${randomUUID()}`;
    const out = await dispute.handleTopUpRefund(db, stripeWith().stripe, { id: chargeId, amount: 10_000, amount_refunded: 10_000, payment_intent: piId });
    expect(out).toMatchObject({ kind: "handled", autoTopUpTurnedOff: true, detachPaymentMethodId: null });
    expect(await balance(a.walletId)).toBe(0);
    const [row] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(row).toMatchObject({ enabled: false, stripePaymentMethodId: "pm_disputed", lastStatus: "turned_off" });

    // The customer switches it back on; a redelivery of the same refund leaves it on.
    await db.update(autoTopupSettings).set({ enabled: true }).where(eq(autoTopupSettings.userId, a.userId));
    const again = await dispute.handleTopUpRefund(db, stripeWith().stripe, { id: chargeId, amount: 10_000, amount_refunded: 10_000, payment_intent: piId });
    expect(again).toMatchObject({ alreadyHandled: true, autoTopUpTurnedOff: false, bonusTakenCents: 0, creditTakenCents: 0 });
    const [after] = await db.select().from(autoTopupSettings).where(eq(autoTopupSettings.userId, a.userId));
    expect(after).toMatchObject({ enabled: true });
  });

  it("treats a repeat delivery as handled even after the balance has grown", async () => {
    // Review finding: a repeat that found new money tried to write the same
    // reference again, hit the unique index and failed every Stripe retry.
    const a = await seed();
    const piId = `pi_test_${randomUUID()}`;
    await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 10_000, stripeRef: piId, label: "Auto top-up" });
    await spend(a.walletId, 10_700);
    const disputeId = `dp_test_${randomUUID()}`;
    const first = await dispute.handleTopUpDispute(db, stripeWith().stripe, { id: disputeId, payment_intent: piId });
    expect(first).toMatchObject({ bonusTakenCents: 300, creditTakenCents: 0, shortfallCents: 10_700, alreadyHandled: false });

    // The customer tops up again by Checkout before Stripe redelivers.
    await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 2000, stripeRef: `cs_test_${randomUUID()}`, label: "Stripe top-up" });
    expect(await balance(a.walletId)).toBe(2000);
    const again = await dispute.handleTopUpDispute(db, stripeWith().stripe, { id: disputeId, payment_intent: piId });
    expect(again).toMatchObject({ alreadyHandled: true, bonusTakenCents: 0, creditTakenCents: 0, balanceAfterCents: 2000 });
    expect(await balance(a.walletId)).toBe(2000);
  });

  it("counts a bonus taken back by the earlier bonus-only handler", async () => {
    const a = await seed();
    const piId = `pi_test_${randomUUID()}`;
    await credit.creditStripeTopUp(db, { userId: a.userId, amountCents: 50_000, stripeRef: piId, label: "Auto top-up" });
    // The row the handler wrote before 2026-12-21, under the legacy reference.
    await db.transaction(async (tx) => {
      const [w] = await tx.select({ id: wallets.id, balanceCents: wallets.balanceCents }).from(wallets).where(eq(wallets.id, a.walletId)).for("update");
      const { debit } = await import("./wallet-service.js");
      await debit(tx, { wallet: w!, amountCents: 7500, type: "bonus_reversal", stripeSessionId: `${piId}:bonus:reversed`, description: "legacy" });
    });
    expect(await balance(a.walletId)).toBe(50_000);

    const out = await dispute.handleTopUpDispute(db, stripeWith().stripe, { id: `dp_test_${randomUUID()}`, payment_intent: piId });
    expect(out).toMatchObject({ alreadyTakenCents: 7500, bonusTakenCents: 0, creditTakenCents: 50_000, balanceAfterCents: 0 });
  });
});
