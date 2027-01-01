/**
 * Starts the purchase of a plan on Stripe's hosted page.
 *
 * An account has one plan at a time. A half-finished checkout can still be paid
 * in another tab, so before a new one starts the old ones are closed at Stripe,
 * and only then is Stripe asked whether a subscription runs. One request per
 * account does this at a time.
 */
import { and, eq, isNull, lt, or, sql } from "drizzle-orm";
import type Stripe from "stripe";
import { planCustomers } from "../../db/schema.js";
import { logError } from "../log.js";
import type { PlanOffer } from "./config.js";
import { stillRuns } from "./record.js";
import { ensurePlanCustomer, ensurePlanPrice, PLAN_KEY_METADATA, PLAN_USER_METADATA } from "./stripe-objects.js";

export type CheckoutStart =
  | { kind: "started"; url: string }
  /** Another request for this account is doing the same, or its checkout was paid just now. */
  | { kind: "busy" }
  | { kind: "has_plan" }
  | { kind: "account_closed" };

export async function startPlanCheckout(
  db: any,
  stripe: Stripe,
  user: { id: string; email: string },
  offer: PlanOffer,
  siteUrl: string,
): Promise<CheckoutStart> {
  const customer = await ensurePlanCustomer(db, stripe, user);
  if (!customer) return { kind: "account_closed" };
  const claimed = await db.update(planCustomers)
    .set({ checkoutClaimedAt: sql`now()` })
    .where(and(
      eq(planCustomers.userId, user.id),
      // A claim left behind by a crash frees itself.
      or(isNull(planCustomers.checkoutClaimedAt), lt(planCustomers.checkoutClaimedAt, sql`now() - interval '3 minutes'`)),
    ))
    .returning({ token: sql<string>`${planCustomers.checkoutClaimedAt}::text` });
  if (!claimed.length) return { kind: "busy" };
  try {
    const open = await stripe.checkout.sessions.list({ customer, status: "open", limit: 100 });
    for (const session of open.data) {
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch (err) {
        // Most likely paid in this very second. Selling a second plan is worse
        // than asking the customer to try again.
        logError("plan-checkout-expire-failed", err, { user_id: user.id, session_id: session.id });
        return { kind: "busy" };
      }
    }
    const subs = await stripe.subscriptions.list({ customer, status: "all", limit: 100 });
    if (subs.data.some(stillRuns)) return { kind: "has_plan" };

    const { priceId } = await ensurePlanPrice(stripe, offer);
    const metadata = { [PLAN_KEY_METADATA]: offer.key, [PLAN_USER_METADATA]: user.id };
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      customer,
      payment_method_types: ["card"],
      line_items: [{ price: priceId, quantity: 1 }],
      metadata,
      subscription_data: { metadata },
      success_url: `${siteUrl}/topup?plan=started`,
      cancel_url: `${siteUrl}/topup?plan=cancelled`,
    });
    if (!session.url) throw new Error(`Stripe returned no address for checkout session ${session.id}`);
    return { kind: "started", url: session.url };
  } finally {
    await db.update(planCustomers).set({ checkoutClaimedAt: null }).where(and(
      eq(planCustomers.userId, user.id),
      sql`${planCustomers.checkoutClaimedAt} = ${claimed[0].token}::timestamptz`,
    )).catch((err: unknown) => logError("plan-checkout-release-failed", err, { user_id: user.id }));
  }
}
