/**
 * The Stripe side of selling a plan: the customer, the price and the portal.
 *
 * Nothing is set up by hand in the dashboard. A Price is found by its lookup
 * key, which names the plan, its monthly price and its included credit, and is
 * created the first time that exact deal is sold. Prices are never edited, so
 * a customer's deal stays readable from their own subscription for as long as
 * it runs, whatever STRALE_PLAN_PRICES says later.
 */
import { createHash } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import type Stripe from "stripe";
import { planCustomers, users } from "../../db/schema.js";
import { planLevel, type PlanOffer } from "./config.js";

export const PLAN_KEY_METADATA = "strale_plan";
export const PLAN_CREDIT_METADATA = "strale_credit_cents";
/** Not `user_id`: that is what marks a wallet top-up's Checkout Session. */
export const PLAN_USER_METADATA = "strale_user_id";
const PORTAL_METADATA = "strale_plans_portal";

/** What a Stripe Price says was sold, or why that cannot be read. */
export type Deal =
  | { kind: "deal"; planKey: string; creditCents: number }
  | { kind: "not_a_plan" }
  | { kind: "unreadable"; reason: string };

export function dealFromPrice(price: Pick<Stripe.Price, "metadata"> | null | undefined): Deal {
  const planKey = price?.metadata?.[PLAN_KEY_METADATA];
  if (!planKey) return { kind: "not_a_plan" };
  if (!planLevel(planKey)) return { kind: "unreadable", reason: `unknown plan '${planKey}'` };
  const raw = price?.metadata?.[PLAN_CREDIT_METADATA] ?? "";
  if (!/^\d{1,6}$/.test(raw)) return { kind: "unreadable", reason: "the price does not say how much credit it includes" };
  return { kind: "deal", planKey, creditCents: Number(raw) };
}

export function priceLookupKey(offer: PlanOffer): string {
  return `strale_plan:${offer.key}:${offer.monthlyCents}:${offer.creditCents}`;
}

const shortHash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 24);

export async function ensurePlanPrice(stripe: Stripe, offer: PlanOffer): Promise<{ priceId: string; productId: string }> {
  const lookupKey = priceLookupKey(offer);
  const found = (await stripe.prices.list({ lookup_keys: [lookupKey], active: true, limit: 1 })).data[0];
  const price = found ?? (await stripe.prices.create(
    {
      currency: "eur",
      unit_amount: offer.monthlyCents,
      recurring: { interval: "month" },
      lookup_key: lookupKey,
      metadata: { [PLAN_KEY_METADATA]: offer.key, [PLAN_CREDIT_METADATA]: String(offer.creditCents) },
      product_data: { name: offer.name },
    },
    // Two first buyers at once create one price, not two.
    { idempotencyKey: `plan-price-${shortHash([lookupKey, offer.name])}` },
  ));
  return { priceId: price.id, productId: typeof price.product === "string" ? price.product : price.product.id };
}

/** The account's Stripe customer for plans, created on first use. Null for an account that closed meanwhile. */
export async function ensurePlanCustomer(db: any, stripe: Stripe, user: { id: string; email: string }): Promise<string | null> {
  const read = async () => {
    const [row] = await db.select({ id: planCustomers.stripeCustomerId }).from(planCustomers).where(eq(planCustomers.userId, user.id)).limit(1);
    return row?.id as string | undefined;
  };
  const existing = await read();
  if (existing) return existing;
  const customer = await stripe.customers.create(
    { email: user.email, metadata: { [PLAN_USER_METADATA]: user.id } },
    { idempotencyKey: `plan-customer-${shortHash([user.id, user.email])}` },
  );
  const open = await db.transaction(async (tx: any) => {
    // Account closure rewrites the users row, which waits for this lock: either
    // it sees the new customer and deletes it, or we see the closed account.
    const [row] = await tx.select({ id: users.id }).from(users).where(and(eq(users.id, user.id), isNull(users.deletedAt))).for("key share");
    if (row) await tx.insert(planCustomers).values({ userId: user.id, stripeCustomerId: customer.id }).onConflictDoNothing();
    return Boolean(row);
  });
  if (!open) {
    await stripe.customers.del(customer.id);
    return null;
  }
  return (await read()) ?? null;
}

/**
 * The portal a customer changes card, plan or cancels in. A cancelled plan runs
 * to the end of the month that is paid for. A changed plan is charged, and
 * counts, from the next month: no part-month sums on either side.
 */
export async function ensurePortalConfiguration(stripe: Stripe, offers: PlanOffer[], siteUrl: string): Promise<string> {
  const products: Array<{ product: string; prices: string[] }> = [];
  for (const offer of offers) {
    const { priceId, productId } = await ensurePlanPrice(stripe, offer);
    products.push({ product: productId, prices: [priceId] });
  }
  const params: Stripe.BillingPortal.ConfigurationCreateParams = {
    business_profile: { privacy_policy_url: `${siteUrl}/privacy`, terms_of_service_url: `${siteUrl}/terms` },
    features: {
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end", proration_behavior: "none" },
      // Switching needs something to switch to.
      ...(products.length > 1
        ? { subscription_update: { enabled: true, default_allowed_updates: ["price" as const], products, proration_behavior: "none" as const } }
        : {}),
    },
  };
  const version = shortHash(params);
  const list = await stripe.billingPortal.configurations.list({ active: true, limit: 100 });
  const found = list.data.find((c) => c.metadata?.[PORTAL_METADATA] === version);
  if (found) return found.id;
  const created = await stripe.billingPortal.configurations.create(
    { ...params, metadata: { [PORTAL_METADATA]: version } },
    { idempotencyKey: `plan-portal-${version}` },
  );
  return created.id;
}
