/**
 * Writes down what Stripe says about an account's plan.
 *
 * Webhooks arrive more than once, out of order and sometimes not at all, so an
 * event is only a hint that something changed. Both functions here take an id,
 * read the object from Stripe as it is now, and write that:
 *
 *  - a paid invoice gives its month exactly once: one plan_invoices row per
 *    invoice, and the included credit in the same transaction;
 *  - a subscription read is written only if no later read already was.
 *
 * Reading also pins the shape: the event body has the API version set on the
 * webhook endpoint, a fetched object has the SDK's.
 */
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { planCustomers, planInvoices, planSubscriptions, users } from "../../db/schema.js";
import { WALLET_CURRENCY } from "../stripe-settlement.js";
import * as walletService from "../wallet-service.js";
import { dealFromPrice } from "./stripe-objects.js";

export const idOf = (ref: string | { id: string } | null | undefined): string | null =>
  typeof ref === "string" ? ref : ref?.id ?? null;

const at = (unixSeconds: number): Date => new Date(unixSeconds * 1000);

export async function accountForCustomer(db: any, customerId: string | null): Promise<string | null> {
  if (!customerId) return null;
  const [row] = await db.select({ userId: planCustomers.userId }).from(planCustomers).where(eq(planCustomers.stripeCustomerId, customerId)).limit(1);
  return row?.userId ?? null;
}

export type InvoiceOutcome =
  | { kind: "recorded"; userId: string; planKey: string; creditCents: number; revoked: boolean }
  | { kind: "duplicate"; userId: string }
  /** Nothing to do: not one of ours, or no money has moved yet. */
  | { kind: "ignored"; reason: string }
  /** A wallet can appear between deliveries, so Stripe should send this again. */
  | { kind: "wallet_missing"; userId: string }
  /** Money arrived and no month could be given for it. A person has to look. */
  | { kind: "needs_a_person"; reason: string; userId: string | null };

export async function recordPaidInvoice(db: any, stripe: Stripe, invoiceId: string): Promise<InvoiceOutcome> {
  const invoice = await stripe.invoices.retrieve(invoiceId, { expand: ["charge"] });
  const plans = invoice.lines.data.filter((l) => !l.proration && dealFromPrice(l.price).kind !== "not_a_plan");
  if (plans.length === 0) return { kind: "ignored", reason: "not a plan" };
  if (invoice.status !== "paid") return { kind: "ignored", reason: `invoice is ${invoice.status ?? "unknown"}` };

  const userId = await accountForCustomer(db, idOf(invoice.customer));
  const problem = (reason: string): InvoiceOutcome => ({ kind: "needs_a_person", reason, userId });
  if (!userId) return problem("the Stripe customer belongs to no open account");
  if (plans.length > 1) return problem("the invoice is for more than one plan");
  const line = plans[0]!;
  const deal = dealFromPrice(line.price);
  if (deal.kind !== "deal") return problem(deal.kind === "unreadable" ? deal.reason : "not a plan");
  const subscriptionId = idOf(invoice.subscription);
  if (!subscriptionId) return problem("the invoice names no subscription");
  if (invoice.currency !== WALLET_CURRENCY) return problem(`the invoice is in ${invoice.currency}`);

  // The credit follows the money: a month sold at a discount adds that share of it.
  const paidShare = line.amount > 0 ? Math.min(1, invoice.amount_paid / line.amount) : 0;
  // Already given back or disputed before we ever recorded it: the month never counted.
  const charge = typeof invoice.charge === "object" ? invoice.charge : null;
  const revoked = Boolean(charge?.refunded || charge?.disputed);
  const creditCents = revoked ? 0 : Math.floor(deal.creditCents * paidShare);

  let outcome: InvoiceOutcome = { kind: "duplicate", userId };
  await db.transaction(async (tx: any) => {
    // The wallet row first, as every money path and account closure take it.
    const wallet = await walletService.lockWalletForUser(tx, userId);
    if (!wallet) {
      outcome = { kind: "wallet_missing", userId };
      return;
    }
    const [open] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, userId), isNull(users.deletedAt))).limit(1);
    if (!open) {
      outcome = problem("the account is closed");
      return;
    }
    const added = await tx.insert(planInvoices).values({
      stripeInvoiceId: invoice.id,
      userId,
      stripeSubscriptionId: subscriptionId,
      planKey: deal.planKey,
      periodStart: at(line.period.start),
      periodEnd: at(line.period.end),
      amountPaidCents: invoice.amount_paid,
      creditCents,
      stripePaymentIntentId: idOf(invoice.payment_intent),
      revokedAt: revoked ? sql`now()` : null,
    }).onConflictDoNothing().returning({ id: planInvoices.stripeInvoiceId });
    if (!added.length) return;
    if (creditCents > 0) {
      await walletService.credit(tx, {
        walletId: wallet.id,
        amountCents: creditCents,
        type: "plan_credit",
        stripeSessionId: invoice.id,
        description: `Credit included in your plan: EUR ${(creditCents / 100).toFixed(2)}`,
      });
    }
    outcome = { kind: "recorded", userId, planKey: deal.planKey, creditCents, revoked };
  });
  return outcome;
}

/** Reads one subscription from Stripe and writes it down. */
export async function syncSubscription(db: any, stripe: Stripe, userId: string, subscriptionId: string): Promise<void> {
  const [ticket] = await db.insert(planSubscriptions)
    .values({ stripeSubscriptionId: subscriptionId, userId, readSeq: 1 })
    .onConflictDoUpdate({ target: planSubscriptions.stripeSubscriptionId, set: { readSeq: sql`${planSubscriptions.readSeq} + 1` } })
    .returning({ seq: planSubscriptions.readSeq });
  const sub = await stripe.subscriptions.retrieve(subscriptionId);
  const deal = dealFromPrice(sub.items.data[0]?.price);
  await db.update(planSubscriptions).set({
    planKey: deal.kind === "deal" ? deal.planKey : null,
    status: sub.status,
    currentPeriodEnd: at(sub.current_period_end),
    cancelAtPeriodEnd: sub.cancel_at_period_end,
    endedAt: sub.ended_at ? at(sub.ended_at) : null,
    appliedSeq: ticket.seq,
    updatedAt: sql`now()`,
  }).where(and(eq(planSubscriptions.stripeSubscriptionId, subscriptionId), lt(planSubscriptions.appliedSeq, ticket.seq)));
}

/** Subscriptions that still bill, or would once a card works again. */
const ENDED = new Set<string>(["canceled", "incomplete", "incomplete_expired"]);
export const stillRuns = (sub: Pick<Stripe.Subscription, "status">): boolean => !ENDED.has(sub.status);

/**
 * Everything Stripe has for one account, for when a webhook was missed: its
 * subscriptions, then their paid invoices. Safe to repeat.
 */
export async function syncCustomer(db: any, stripe: Stripe, userId: string, customerId: string): Promise<Array<{ invoiceId: string; outcome: InvoiceOutcome }>> {
  const subs = await stripe.subscriptions.list({ customer: customerId, status: "all", limit: 20 });
  for (const sub of subs.data) await syncSubscription(db, stripe, userId, sub.id);
  const invoices = await stripe.invoices.list({ customer: customerId, status: "paid", limit: 20 });
  const outcomes: Array<{ invoiceId: string; outcome: InvoiceOutcome }> = [];
  for (const invoice of invoices.data) outcomes.push({ invoiceId: invoice.id, outcome: await recordPaidInvoice(db, stripe, invoice.id) });
  return outcomes;
}
