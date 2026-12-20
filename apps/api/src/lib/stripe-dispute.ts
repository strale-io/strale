/**
 * Money leaving again after a card top-up: a dispute (Stripe
 * `charge.dispute.created`) or a refund (Stripe `charge.refunded`).
 *
 * The Terms (apps/web/src/pages/terms.astro §4, "Refunds and disputed
 * payments", approved by Petter on 2026-12-21) say: if we refund a top-up, or
 * the customer disputes the card payment, the credit that payment added,
 * including any bonus it earned, is taken back from the balance, up to the
 * balance left. So this:
 *
 *   1. finds the top-up the payment funded: an auto top-up's ledger row
 *      carries the PaymentIntent id, a Checkout top-up's carries the Checkout
 *      Session id, looked up from the PaymentIntent at Stripe;
 *   2. works out how much of that top-up is owed back: all of it for a
 *      dispute, the refunded share for a refund (Stripe's `amount_refunded`
 *      is cumulative, so a second partial refund owes the difference);
 *   3. takes back what is owed and not already taken, under the wallet lock,
 *      never more than the available balance: the bonus first (given credit,
 *      `bonus_reversal`), then the paid credit (`credit_reversal`);
 *   4. before taking anything, switches auto top-up off: for a dispute it also
 *      forgets the card (Terms §4), so a disputed card is never charged again
 *      without the customer adding it back; for a refund it keeps the card, so
 *      the customer can switch it back on. Taking credit back drops the
 *      balance, and an auto top-up still on would charge the card again at
 *      once.
 *
 * Each take-back row's Stripe reference names the top-up and the event, under
 * the ledger's unique index, and what was already taken is summed by prefix,
 * so a dispute after a refund, or a refund after a dispute, never takes more
 * than the top-up added. An event that already wrote a take-back row is
 * handled: a redelivery takes nothing more, even if the balance has grown
 * since (and would otherwise hit the unique index and fail every retry). Rows written before 2026-12-21 by the
 * bonus-only dispute handler carry `<ref>:bonus:reversed` and are counted too.
 *
 * Whether to contest a dispute is still a person's decision in the Stripe
 * dashboard, and the webhook pages for it.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";

import { autoTopupSettings, wallets, walletTransactions } from "../db/schema.js";
import { disableAutoTopUp, pauseAutoTopUp } from "./auto-topup.js";
import { bonusLedgerRef } from "./stripe-topup-credit.js";
import * as walletService from "./wallet-service.js";

export type TakeBackOutcome =
  | { kind: "no_top_up"; paymentIntentId: string | null }
  | {
      kind: "handled";
      userId: string;
      /** cs_... or pi_..., the top-up's ledger reference. */
      topUpRef: string;
      topUpCents: number;
      /** The bonus that payment earned; 0 when it earned none. */
      bonusCents: number;
      /** Owed back in total for this payment so far (credit plus bonus). */
      owedCents: number;
      /** Taken back by earlier events or deliveries, before this one. */
      alreadyTakenCents: number;
      /** Taken back by this delivery: bonus first, then paid credit. */
      bonusTakenCents: number;
      creditTakenCents: number;
      /** Owed but not taken, because the balance had already been spent. */
      shortfallCents: number;
      /** The wallet's available balance after this, in cents. */
      balanceAfterCents: number | null;
      /** This event had already been handled by an earlier delivery. */
      alreadyHandled: boolean;
      /** Auto top-up was on and this switched it off. */
      autoTopUpTurnedOff: boolean;
      /** The card to detach at Stripe, when a dispute switched auto top-up off. */
      detachPaymentMethodId: string | null;
    };

/** Kept for callers of the dispute handler. */
export type DisputeOutcome = TakeBackOutcome;

/** The minimal dispute shape this reads; Stripe.Dispute satisfies it. */
export interface DisputeLike {
  id: string;
  payment_intent?: string | { id: string } | null;
}

/** The minimal charge shape this reads; Stripe.Charge satisfies it. */
export interface ChargeLike {
  id: string;
  amount: number;
  amount_refunded: number;
  payment_intent?: string | { id: string } | null;
}

/** The legacy bonus-only reversal reference, and the prefix of every bonus take-back. */
export function bonusReversalRef(topUpRef: string): string {
  return `${bonusLedgerRef(topUpRef)}:reversed`;
}

/** The prefix of every paid-credit take-back for a top-up. */
export function creditReversalPrefix(topUpRef: string): string {
  return `${topUpRef}:reversed:`;
}

function paymentIntentId(pi: string | { id: string } | null | undefined): string | null {
  if (!pi) return null;
  return typeof pi === "string" ? pi : pi.id ?? null;
}

export function disputePaymentIntentId(dispute: DisputeLike): string | null {
  return paymentIntentId(dispute.payment_intent);
}

/**
 * What is owed back for a top-up, given the share of the payment that is
 * leaving (1 for a dispute). Pure. Rounds each part to the nearest cent.
 */
export function owedBack(topUpCents: number, bonusCents: number, share: number): { credit: number; bonus: number } {
  const s = Math.min(1, Math.max(0, Number.isFinite(share) ? share : 0));
  return { credit: Math.round(topUpCents * s), bonus: Math.round(bonusCents * s) };
}

/**
 * Splits what can be taken now: the bonus first, then the paid credit, never
 * more than is still owed of each, never more than the balance. Pure.
 */
export function splitTakeBack(
  owed: { credit: number; bonus: number },
  already: { credit: number; bonus: number },
  availableCents: number,
): { bonus: number; credit: number } {
  let room = Math.max(0, availableCents);
  const bonus = Math.min(Math.max(0, owed.bonus - already.bonus), room);
  room -= bonus;
  const credit = Math.min(Math.max(0, owed.credit - already.credit), room);
  return { bonus, credit };
}

async function findTopUp(db: any, ref: string) {
  const [row] = await db
    .select({ walletId: walletTransactions.walletId, amountCents: walletTransactions.amountCents, userId: wallets.userId })
    .from(walletTransactions)
    .innerJoin(wallets, eq(wallets.id, walletTransactions.walletId))
    .where(and(eq(walletTransactions.stripeSessionId, ref), eq(walletTransactions.type, "top_up")))
    .limit(1);
  return (row ?? null) as { walletId: string; amountCents: number; userId: string } | null;
}

/** An auto top-up is keyed on its PaymentIntent; a Checkout top-up on its session. */
async function resolveTopUp(db: any, stripe: Pick<Stripe, "checkout">, piId: string) {
  const direct = await findTopUp(db, piId);
  if (direct) return { ref: piId, topUp: direct };
  const sessions = await stripe.checkout.sessions.list({ payment_intent: piId, limit: 1 });
  const sessionId = sessions.data[0]?.id;
  if (!sessionId) return null;
  const viaSession = await findTopUp(db, sessionId);
  return viaSession ? { ref: sessionId, topUp: viaSession } : null;
}

/** What earlier take-back rows under this reference prefix already took, in cents. */
async function sumTakenBack(tx: any, walletId: string, prefix: string): Promise<number> {
  const [row] = await tx
    .select({ cents: sql<number>`COALESCE(SUM(-${walletTransactions.amountCents}), 0)::int` })
    .from(walletTransactions)
    .where(and(eq(walletTransactions.walletId, walletId), sql`starts_with(${walletTransactions.stripeSessionId}, ${prefix})`));
  return Number(row?.cents ?? 0);
}

async function takeBack(
  db: any,
  stripe: Pick<Stripe, "checkout">,
  piId: string | null,
  share: number,
  /** Names this event in the take-back rows' references, e.g. a dispute id. */
  eventKey: string,
  /** For the ledger description. */
  reasonText: string,
  /**
   * Switches auto top-up off before anything is taken, so no charge can be
   * claimed on the card between the take-back and the switch.
   */
  turnOffAutoTopUp: (userId: string) => Promise<{ turnedOff: boolean; detachPaymentMethodId: string | null }>,
): Promise<TakeBackOutcome> {
  if (!piId) return { kind: "no_top_up", paymentIntentId: null };
  const resolved = await resolveTopUp(db, stripe, piId);
  if (!resolved) return { kind: "no_top_up", paymentIntentId: piId };
  const { ref: topUpRef, topUp } = resolved;
  const bonusRowRef = `${bonusReversalRef(topUpRef)}:${eventKey}`;
  const creditRowRef = `${creditReversalPrefix(topUpRef)}${eventKey}`;
  // A redelivery of an event that already took something back leaves auto
  // top-up alone, so a customer who switched it back on in between keeps it.
  // (The check under the wallet lock below is what stops a second take-back.)
  const [handledBefore] = await db
    .select({ id: walletTransactions.id })
    .from(walletTransactions)
    .where(inArray(walletTransactions.stripeSessionId, [bonusRowRef, creditRowRef]))
    .limit(1);
  const autoTopUp = handledBefore
    ? { turnedOff: false, detachPaymentMethodId: null }
    : await turnOffAutoTopUp(topUp.userId);

  let bonusCents = 0;
  let owedCents = 0;
  let alreadyTakenCents = 0;
  let bonusTakenCents = 0;
  let creditTakenCents = 0;
  let balanceAfterCents: number | null = null;
  let alreadyHandled = false;

  await db.transaction(async (tx: any) => {
    // The available balance: held reservations are already subtracted.
    const wallet = await walletService.lockWalletForUser(tx, topUp.userId);
    if (!wallet) return;

    // Read under the lock, so concurrent deliveries of one event serialise and
    // the later one sees the earlier one's rows.
    const [seen] = await tx
      .select({ id: walletTransactions.id })
      .from(walletTransactions)
      .where(and(eq(walletTransactions.walletId, wallet.id), inArray(walletTransactions.stripeSessionId, [bonusRowRef, creditRowRef])))
      .limit(1);
    alreadyHandled = Boolean(seen);

    const [bonus] = await tx
      .select({ amountCents: walletTransactions.amountCents })
      .from(walletTransactions)
      .where(and(eq(walletTransactions.stripeSessionId, bonusLedgerRef(topUpRef)), eq(walletTransactions.type, "top_up_bonus")))
      .limit(1);
    bonusCents = Math.max(0, bonus?.amountCents ?? 0);

    const owed = owedBack(topUp.amountCents, bonusCents, share);
    owedCents = owed.credit + owed.bonus;
    const already = {
      bonus: await sumTakenBack(tx, wallet.id, bonusReversalRef(topUpRef)),
      credit: await sumTakenBack(tx, wallet.id, creditReversalPrefix(topUpRef)),
    };
    alreadyTakenCents = already.bonus + already.credit;

    balanceAfterCents = wallet.balanceCents;
    if (alreadyHandled) return;
    const take = splitTakeBack(owed, already, wallet.balanceCents);
    // Insufficient funds cannot happen here: both amounts together are capped
    // at the available balance read under this same lock.
    let current = wallet;
    if (take.bonus > 0) {
      await walletService.debit(tx, {
        wallet: current,
        amountCents: take.bonus,
        type: "bonus_reversal",
        stripeSessionId: bonusRowRef,
        description: `Top-up bonus taken back: ${reasonText} (EUR ${(take.bonus / 100).toFixed(2)})`,
      });
      bonusTakenCents = take.bonus;
      current = { ...current, balanceCents: current.balanceCents - take.bonus };
    }
    if (take.credit > 0) {
      await walletService.debit(tx, {
        wallet: current,
        amountCents: take.credit,
        type: "credit_reversal",
        stripeSessionId: creditRowRef,
        description: `Top-up credit taken back: ${reasonText} (EUR ${(take.credit / 100).toFixed(2)})`,
      });
      creditTakenCents = take.credit;
      current = { ...current, balanceCents: current.balanceCents - take.credit };
    }
    balanceAfterCents = current.balanceCents;
  });

  const takenNow = bonusTakenCents + creditTakenCents;
  return {
    kind: "handled",
    userId: topUp.userId,
    topUpRef,
    topUpCents: topUp.amountCents,
    bonusCents,
    owedCents,
    alreadyTakenCents,
    bonusTakenCents,
    creditTakenCents,
    shortfallCents: Math.max(0, owedCents - alreadyTakenCents - takenNow),
    balanceAfterCents,
    alreadyHandled,
    autoTopUpTurnedOff: autoTopUp.turnedOff,
    detachPaymentMethodId: autoTopUp.detachPaymentMethodId,
  };
}

/** A dispute: the whole top-up is owed back, and auto top-up switches off. */
export async function handleTopUpDispute(
  db: any,
  stripe: Pick<Stripe, "checkout">,
  dispute: DisputeLike,
): Promise<TakeBackOutcome> {
  return takeBack(db, stripe, disputePaymentIntentId(dispute), 1, dispute.id, `payment disputed (${dispute.id})`, async (userId) => {
    // An earlier refund may have paused auto top-up and kept the card: then the
    // card is removed here, but auto top-up was not switched off by this event.
    const [before] = await db
      .select({ enabled: autoTopupSettings.enabled })
      .from(autoTopupSettings)
      .where(eq(autoTopupSettings.userId, userId))
      .limit(1);
    const pm = await disableAutoTopUp(db, userId);
    return { turnedOff: before?.enabled === true, detachPaymentMethodId: pm };
  });
}

/** A refund: the refunded share of the top-up is owed back. Auto top-up is paused; the card is kept. */
export async function handleTopUpRefund(
  db: any,
  stripe: Pick<Stripe, "checkout">,
  charge: ChargeLike,
): Promise<TakeBackOutcome> {
  const share = charge.amount > 0 ? charge.amount_refunded / charge.amount : 0;
  // amount_refunded is cumulative, so with the charge id it names this refund state once.
  const eventKey = `refund-${charge.id}-${charge.amount_refunded}`;
  return takeBack(db, stripe, paymentIntentId(charge.payment_intent), share, eventKey, `payment refunded (${charge.id})`, async (userId) => ({
    turnedOff: await pauseAutoTopUp(db, userId),
    detachPaymentMethodId: null,
  }));
}
