/**
 * A card dispute on a top-up (Stripe `charge.dispute.created`).
 *
 * When a customer disputes a card payment, Stripe holds the money until the
 * dispute is decided, but the wallet still holds the credit and any top-up
 * bonus that payment earned. The terms say bonus credit has no cash value and
 * is taken back if its payment is disputed (apps/web/src/pages/terms.astro §4),
 * so this:
 *
 *   1. finds the top-up the disputed payment funded: an auto top-up's ledger
 *      row carries the PaymentIntent id, a Checkout top-up's carries the
 *      Checkout Session id, looked up from the PaymentIntent at Stripe;
 *   2. takes back the bonus that payment earned, as far as the available
 *      balance allows, at most once per bonus however many disputes or
 *      deliveries arrive (`bonusReversalRef` is the reversal row's unique
 *      reference);
 *   3. switches auto top-up off and forgets the card, so a disputed card is
 *      never charged again without the customer turning it back on.
 *
 * The paid amount itself is left alone: whether to contest the dispute is a
 * person's decision in the Stripe dashboard, and the webhook pages for it.
 */
import { and, eq } from "drizzle-orm";
import type Stripe from "stripe";

import { wallets, walletTransactions } from "../db/schema.js";
import { disableAutoTopUp } from "./auto-topup.js";
import { bonusLedgerRef } from "./stripe-topup-credit.js";
import * as walletService from "./wallet-service.js";

export type DisputeOutcome =
  | { kind: "no_top_up"; paymentIntentId: string | null }
  | {
      kind: "handled";
      userId: string;
      /** cs_... or pi_..., the top-up's ledger reference. */
      topUpRef: string;
      topUpCents: number;
      /** The bonus that payment earned; 0 when it earned none. */
      bonusCents: number;
      /** Taken back by this delivery. */
      reversedCents: number;
      /** An earlier delivery or dispute already took this bonus back. */
      alreadyReversed: boolean;
      /** The wallet's balance after this, in cents (held reservations not subtracted). */
      balanceAfterCents: number | null;
      /** The card to detach at Stripe, when auto top-up was holding one. */
      detachPaymentMethodId: string | null;
    };

/** The minimal dispute shape this reads; Stripe.Dispute satisfies it. */
export interface DisputeLike {
  id: string;
  payment_intent?: string | { id: string } | null;
}

/** The reversal row's reference: one per bonus, so a bonus can never be taken back twice. */
export function bonusReversalRef(topUpRef: string): string {
  return `${bonusLedgerRef(topUpRef)}:reversed`;
}

export function disputePaymentIntentId(dispute: DisputeLike): string | null {
  const pi = dispute.payment_intent;
  if (!pi) return null;
  return typeof pi === "string" ? pi : pi.id ?? null;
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

export async function handleTopUpDispute(
  db: any,
  stripe: Pick<Stripe, "checkout">,
  dispute: DisputeLike,
): Promise<DisputeOutcome> {
  const piId = disputePaymentIntentId(dispute);
  if (!piId) return { kind: "no_top_up", paymentIntentId: null };

  // An auto top-up is keyed on its PaymentIntent; a Checkout top-up on its session.
  let topUpRef = piId;
  let topUp = await findTopUp(db, piId);
  if (!topUp) {
    const sessions = await stripe.checkout.sessions.list({ payment_intent: piId, limit: 1 });
    const sessionId = sessions.data[0]?.id;
    if (sessionId) {
      topUpRef = sessionId;
      topUp = await findTopUp(db, sessionId);
    }
  }
  if (!topUp) return { kind: "no_top_up", paymentIntentId: piId };
  const found = topUp;

  let bonusCents = 0;
  let reversedCents = 0;
  let alreadyReversed = false;
  let balanceAfterCents: number | null = null;

  await db.transaction(async (tx: any) => {
    const wallet = await walletService.lockWalletForUser(tx, found.userId);
    if (!wallet) return;
    balanceAfterCents = wallet.balanceCents;

    const [previous] = await tx
      .select({ id: walletTransactions.id })
      .from(walletTransactions)
      .where(eq(walletTransactions.stripeSessionId, bonusReversalRef(topUpRef)))
      .limit(1);
    if (previous) {
      alreadyReversed = true;
      return;
    }

    const [bonus] = await tx
      .select({ amountCents: walletTransactions.amountCents })
      .from(walletTransactions)
      .where(and(eq(walletTransactions.stripeSessionId, bonusLedgerRef(topUpRef)), eq(walletTransactions.type, "top_up_bonus")))
      .limit(1);
    bonusCents = bonus?.amountCents ?? 0;
    if (bonusCents <= 0) return;

    // Never below zero: what was already spent stays spent, and the alert says so.
    reversedCents = Math.min(bonusCents, Math.max(0, wallet.balanceCents));
    if (reversedCents <= 0) return;
    // Insufficient-funds cannot happen here: the amount is capped at the
    // balance read under this same lock.
    balanceAfterCents = await walletService.debit(tx, {
      wallet,
      amountCents: reversedCents,
      type: "bonus_reversal",
      stripeSessionId: bonusReversalRef(topUpRef),
      description: `Top-up bonus taken back: payment disputed (${dispute.id}, EUR ${(reversedCents / 100).toFixed(2)})`,
    });
  });

  const detachPaymentMethodId = await disableAutoTopUp(db, found.userId);

  return {
    kind: "handled",
    userId: found.userId,
    topUpRef,
    topUpCents: found.amountCents,
    bonusCents,
    reversedCents,
    alreadyReversed,
    balanceAfterCents,
    detachPaymentMethodId,
  };
}
