/**
 * A plan payment that leaves again: refunded by us or disputed by the customer.
 *
 * The same rule as for a wallet top-up (lib/stripe-dispute.ts): the credit the
 * payment added is taken back up to the balance left, auto top-up is paused
 * first so the lower balance does not charge a card, and each event takes back
 * once. On top of that, for a plan:
 *
 *  - a full refund or a dispute ends the month it paid for, at once;
 *  - a dispute, or a full refund of the latest month, also cancels the
 *    subscription at once, so that the card is not charged again and the
 *    customer can buy a plan again the same day.
 *
 * A part refund takes back its share of the credit and leaves the month alone.
 */
import { desc, eq, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { planCustomers, planInvoices, walletTransactions } from "../../db/schema.js";
import { pauseAutoTopUp } from "../auto-topup.js";
import * as walletService from "../wallet-service.js";
import { idOf, recordPaidInvoice, stillRuns, syncSubscription } from "./record.js";

export interface PaymentReversal {
  kind: "refund" | "dispute";
  paymentIntentId: string | null;
  /** The part of the payment that is leaving: 1 for a dispute. */
  share: number;
  /** Names this event, e.g. a dispute id. */
  eventKey: string;
}

export interface PlanTakeBack {
  userId: string;
  invoiceId: string;
  planKey: string;
  owedCents: number;
  takenCents: number;
  /** Owed but already spent. */
  shortfallCents: number;
  monthEnded: boolean;
  subscription: "cancelled now" | "left as it is";
  alreadyHandled: boolean;
  autoTopUpPaused: boolean;
}

/** The prefix of every ledger row that takes back an invoice's credit. */
export const planReversalPrefix = (invoiceId: string): string => `${invoiceId}:reversed:`;

type InvoiceRow = typeof planInvoices.$inferSelect;

async function findInvoice(db: any, stripe: Stripe, paymentIntentId: string): Promise<InvoiceRow | null> {
  const read = async () => {
    const [row] = await db.select().from(planInvoices).where(eq(planInvoices.stripePaymentIntentId, paymentIntentId)).limit(1);
    return (row ?? null) as InvoiceRow | null;
  };
  const known = await read();
  if (known) return known;
  // No account ever started to buy a plan: this cannot be a plan payment.
  const [anyone] = await db.select({ id: planCustomers.userId }).from(planCustomers).limit(1);
  if (!anyone) return null;
  // The refund can arrive before the payment did. Record the month first, so
  // that the payment's own event finds it there and gives nothing more.
  const invoiceId = idOf((await stripe.paymentIntents.retrieve(paymentIntentId)).invoice);
  if (!invoiceId) return null;
  const outcome = await recordPaidInvoice(db, stripe, invoiceId);
  if (outcome.kind === "wallet_missing") throw new Error(`plan invoice ${invoiceId} was refunded or disputed and its account has no wallet`);
  return read();
}

/** Null when the payment was not for a plan. Throws when Stripe or the database fails, so that the event is sent again. */
export async function takeBackPlanPayment(db: any, stripe: Stripe, reversal: PaymentReversal): Promise<PlanTakeBack | null> {
  if (!reversal.paymentIntentId) return null;
  const invoice = await findInvoice(db, stripe, reversal.paymentIntentId);
  if (!invoice) return null;
  const { userId, stripeInvoiceId: invoiceId, stripeSubscriptionId: subscriptionId } = invoice;
  const share = Math.min(1, Math.max(0, reversal.share));
  const ends = reversal.kind === "dispute" || share >= 1;

  const seenBefore = invoice.handledReversals.includes(reversal.eventKey);
  // Before anything is taken, so no charge is claimed on the lower balance. Not
  // on a redelivery: the customer may have switched it back on since.
  const autoTopUpPaused = !seenBefore && invoice.creditCents > 0 ? await pauseAutoTopUp(db, userId) : false;

  let takenCents = 0;
  let owedCents = 0;
  let alreadyHandled = false;
  let shortfallCents = 0;
  await db.transaction(async (tx: any) => {
    const wallet = await walletService.lockWalletForUser(tx, userId);
    const [row] = await tx.select().from(planInvoices).where(eq(planInvoices.stripeInvoiceId, invoiceId)).for("update");
    alreadyHandled = row.handledReversals.includes(reversal.eventKey);
    if (alreadyHandled) return;
    const [before] = await tx
      .select({ cents: sql<number>`COALESCE(SUM(-${walletTransactions.amountCents}), 0)::int` })
      .from(walletTransactions)
      .where(sql`starts_with(${walletTransactions.stripeSessionId}, ${planReversalPrefix(invoiceId)})`);
    owedCents = Math.max(0, Math.round(row.creditCents * share) - Number(before?.cents ?? 0));
    takenCents = Math.min(owedCents, Math.max(0, wallet?.balanceCents ?? 0));
    shortfallCents = owedCents - takenCents;
    if (wallet && takenCents > 0) {
      await walletService.debit(tx, {
        wallet,
        amountCents: takenCents,
        type: "plan_credit_reversal",
        stripeSessionId: `${planReversalPrefix(invoiceId)}${reversal.eventKey}`,
        description: `Plan credit taken back: payment ${reversal.kind === "dispute" ? "disputed" : "refunded"} (EUR ${(takenCents / 100).toFixed(2)})`,
      });
    }
    await tx.update(planInvoices).set({
      handledReversals: [...row.handledReversals, reversal.eventKey],
      ...(ends ? { revokedAt: row.revokedAt ?? sql`now()` } : {}),
    }).where(eq(planInvoices.stripeInvoiceId, invoiceId));
  });

  // After the money, and on every delivery: a Stripe failure here throws, the
  // event comes again, and only this part is left to do.
  const subscription = ends ? await stopSubscription(db, stripe, reversal.kind, invoice) : "left as it is";
  if (subscription !== "left as it is") await syncSubscription(db, stripe, userId, subscriptionId);

  return {
    userId, invoiceId, planKey: invoice.planKey, owedCents, takenCents, shortfallCents,
    monthEnded: ends, subscription, alreadyHandled, autoTopUpPaused,
  };
}

async function stopSubscription(db: any, stripe: Stripe, kind: PaymentReversal["kind"], invoice: InvoiceRow): Promise<PlanTakeBack["subscription"]> {
  const id = invoice.stripeSubscriptionId;
  const running = await stripe.subscriptions.retrieve(id);
  if (!stillRuns(running)) return "left as it is";
  if (kind === "refund") {
    // A newer month may be paid while its own event is still on its way.
    const newest = idOf(running.latest_invoice);
    if (newest && newest !== invoice.stripeInvoiceId) await recordPaidInvoice(db, stripe, newest);
    const [latest] = await db.select({ id: planInvoices.stripeInvoiceId }).from(planInvoices)
      .where(eq(planInvoices.stripeSubscriptionId, id)).orderBy(desc(planInvoices.periodEnd)).limit(1);
    // An older month given back says nothing about the one running now.
    if (latest?.id !== invoice.stripeInvoiceId) return "left as it is";
  }
  await stripe.subscriptions.cancel(id, { prorate: false, invoice_now: false });
  return "cancelled now";
}
