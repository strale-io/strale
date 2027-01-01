/**
 * The plan events of POST /webhooks/stripe (routes/webhook.ts has checked the
 * signature). An event is matched to an account by its Stripe customer only.
 *
 * This does not ask the launch switch. Turning plans off closes the routes and
 * stops sales, but a customer who already pays must still get their month, and
 * a refund must still take it back. Before the first sale no customer exists
 * here, and an event for anyone else ends without a query to Stripe.
 */
import type Stripe from "stripe";
import { and, inArray, isNull, eq, sql } from "drizzle-orm";
import { planSubscriptions } from "../../db/schema.js";
import { alertOnce } from "../alert-once.js";
import { log, logError } from "../log.js";
import { PLAN_WEBHOOK_EVENTS } from "../stripe-webhook-events.js";
import { accountForCustomer, idOf, recordPaidInvoice, syncSubscription, type InvoiceOutcome } from "./record.js";
import { PLAN_KEY_METADATA } from "./stripe-objects.js";

const ALERT_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export type PlanEventResult = { status: 200 } | { status: 503; error: string };

interface EventObject {
  id: string;
  mode?: string;
  customer?: string | { id: string } | null;
  subscription?: string | { id: string } | null;
  invoice?: string | { id: string } | null;
}

/** Null when the event is not about a subscription: the caller goes on with it. */
export async function handlePlanEvent(db: any, stripe: Stripe, event: { id: string; type: string; data: { object: unknown } }): Promise<PlanEventResult | null> {
  const object = event.data.object as EventObject;
  const isCheckout = event.type.startsWith("checkout.session.") && object.mode === "subscription";
  if (!isCheckout && !(PLAN_WEBHOOK_EVENTS as readonly string[]).includes(event.type)) return null;

  const invoiceId = isCheckout ? idOf(object.invoice) : event.type === "invoice.paid" ? object.id : null;
  const userId = await accountForCustomer(db, idOf(object.customer));
  if (!userId) {
    // Someone else's subscription, unless it carries our mark: then a closed
    // account paid, and that is for a person to put right.
    if (!invoiceId || !JSON.stringify(object).includes(PLAN_KEY_METADATA)) return { status: 200 };
    return settle(event.type, invoiceId, await recordPaidInvoice(db, stripe, invoiceId));
  }

  const subscriptionId = event.type.startsWith("customer.subscription.") ? object.id : idOf(object.subscription);
  if (subscriptionId) {
    await syncSubscription(db, stripe, userId, subscriptionId);
    await alertOnTwoPlans(db, userId);
  }
  return invoiceId ? settle(event.type, invoiceId, await recordPaidInvoice(db, stripe, invoiceId)) : { status: 200 };
}

/** Turns what happened to a paid invoice into an answer for Stripe, and a page when a person is needed. */
export async function settle(source: string, invoiceId: string, outcome: InvoiceOutcome): Promise<PlanEventResult> {
  log.info({ label: "plan-invoice", source, invoice_id: invoiceId, ...outcome }, "plan-invoice");
  if (outcome.kind !== "needs_a_person" && outcome.kind !== "wallet_missing") return { status: 200 };
  const retry = outcome.kind === "wallet_missing";
  const reason = retry ? "the account has no wallet" : outcome.reason;
  logError("plan-payment-not-recorded", new Error(`Paid plan invoice could not be recorded: ${reason}`), { invoice_id: invoiceId, user_id: outcome.userId });
  await alertOnce(`plan-not-recorded:${invoiceId}`, ALERT_COOLDOWN_MS, {
    subject: "Plan payment received but not recorded",
    severity: "critical",
    audience: "founder", // a refund decision is a human's
    body:
      `A paid plan invoice gave the customer nothing.\n\n` +
      `invoice: ${invoiceId}\nuser:    ${outcome.userId ?? "unknown"}\nreason:  ${reason}\n\n` +
      (retry
        ? "Stripe sends the event again for three days. Open the account's wallet so that the next delivery lands."
        : "The money is in Stripe. Look at the invoice there, and refund it and cancel its subscription if the account is closed."),
  }).catch((err) => logError("stripe-webhook-alert-failed", err));
  return retry ? { status: 503, error: "wallet_missing" } : { status: 200 };
}

/** Checkout refuses a second plan; if one slips through, the customer pays twice and someone should know. */
async function alertOnTwoPlans(db: any, userId: string): Promise<void> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(planSubscriptions).where(and(
    eq(planSubscriptions.userId, userId), isNull(planSubscriptions.endedAt),
    inArray(planSubscriptions.status, ["active", "past_due", "unpaid", "trialing", "paused"]),
  ));
  if (Number(row?.n ?? 0) < 2) return;
  await alertOnce(`two-plans:${userId}`, 7 * ALERT_COOLDOWN_MS, {
    subject: "An account pays for two plans",
    severity: "critical",
    audience: "founder",
    body: `user: ${userId}\n\nThe account has ${row.n} running plan subscriptions in Stripe. Cancel and refund the one it does not want.`,
  }).catch((err) => logError("stripe-webhook-alert-failed", err));
}
