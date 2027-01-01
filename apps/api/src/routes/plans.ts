/**
 * /v1/plans: monthly plans, paid by card on Stripe's own pages.
 *
 * Off by default: every route answers 404 unless STRALE_PLANS_ENABLED opens it
 * (lib/launch-switch.ts). What is on sale is STRALE_PLAN_PRICES. The webhook
 * side is lib/plans/webhook.ts, and deliberately does not ask the switch.
 */
import { Hono } from "hono";
import { and, desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { planCustomers, planSubscriptions } from "../db/schema.js";
import { apiError } from "../lib/errors.js";
import { launchGate } from "../lib/launch-gate.js";
import { logError } from "../lib/log.js";
import { authMiddleware, requirePrimaryKey } from "../lib/middleware.js";
import { startPlanCheckout } from "../lib/plans/checkout.js";
import { planOffers, plansSwitch } from "../lib/plans/config.js";
import { planFor } from "../lib/plans/entitlement.js";
import { syncCustomer } from "../lib/plans/record.js";
import { ensurePortalConfiguration } from "../lib/plans/stripe-objects.js";
import { settle } from "../lib/plans/webhook.js";
import { rateLimitByIp, rateLimitByKey } from "../lib/rate-limit.js";
import { getStripe } from "../lib/stripe.js";
import type { AppEnv, User } from "../types.js";

export const plansRoute = new Hono<AppEnv>();

const gate = launchGate(plansSwitch, "plans");
plansRoute.use("/plans", gate);
plansRoute.use("/plans/*", gate);

/** Redirects never come from the request (routes/wallet.ts has the same rule, and fails the boot without it). */
function siteUrl(): string {
  const url = process.env.FRONTEND_URL;
  if (!url) throw new Error("FRONTEND_URL environment variable is required");
  return url;
}

plansRoute.get("/plans", rateLimitByIp(10, 1000), (c) =>
  c.json({
    currency: "eur",
    plans: planOffers().map((o) => ({
      key: o.key,
      name: o.name,
      monthly_price_cents: o.monthlyCents,
      included_credit_cents: o.creditCents,
      max_sites: o.limits.maxSites,
      min_check_minutes: o.limits.minCheckMinutes,
    })),
  }));

plansRoute.post("/plans/checkout", authMiddleware, requirePrimaryKey, rateLimitByKey(1, 1000), async (c) => {
  const user = c.get("user") as User;
  const body = (await c.req.json().catch(() => null)) as { plan?: unknown } | null;
  const offers = planOffers();
  const offer = offers.find((o) => o.key === body?.plan);
  if (!offer) {
    const message = offers.length ? `'plan' must be one of: ${offers.map((o) => o.key).join(", ")}.` : "No plan is on sale right now.";
    return c.json(apiError("invalid_request", message, { fix: "See GET /v1/plans for the plans on sale." }), 400);
  }
  const started = await startPlanCheckout(getDb(), getStripe(), user, offer, siteUrl());
  switch (started.kind) {
    case "started":
      return c.json({ checkout_url: started.url });
    case "has_plan":
      return c.json(apiError("invalid_request", "This account already has a plan.", {
        fix: "Change or cancel it with POST /v1/plans/portal.", retryable: false,
      }), 409);
    case "busy":
      return c.json(apiError("request_in_progress", "Another checkout for this account is being prepared or was just paid.", {
        fix: "Check GET /v1/plans/subscription, then try again in a few seconds.", retryable: true,
      }), 409);
    case "account_closed":
      return c.json(apiError("unauthorized", "This account is closed."), 401);
  }
});

plansRoute.post("/plans/portal", authMiddleware, requirePrimaryKey, rateLimitByKey(1, 1000), async (c) => {
  const user = c.get("user") as User;
  const [row] = await getDb().select({ customer: planCustomers.stripeCustomerId }).from(planCustomers).where(eq(planCustomers.userId, user.id)).limit(1);
  if (!row) return c.json(apiError("not_found", "This account has never had a plan."), 404);
  const stripe = getStripe();
  const session = await stripe.billingPortal.sessions.create({
    customer: row.customer,
    configuration: await ensurePortalConfiguration(stripe, planOffers(), siteUrl()),
    return_url: `${siteUrl()}/topup`,
  });
  return c.json({ portal_url: session.url });
});

plansRoute.get("/plans/subscription", authMiddleware, requirePrimaryKey, rateLimitByKey(5, 1000), async (c) => {
  const db = getDb();
  const user = c.get("user") as User;
  let plan = await planFor(db, user.id);
  if ((!plan || plan.inGrace) && (await readAgainFromStripe(user.id))) plan = await planFor(db, user.id);

  const [sub] = await db.select().from(planSubscriptions).where(eq(planSubscriptions.userId, user.id))
    // The running one, if any, else the one that ended last.
    .orderBy(sql`${planSubscriptions.endedAt} DESC NULLS FIRST`, desc(planSubscriptions.createdAt)).limit(1);
  const nameOf = (key: string | null) => planOffers().find((o) => o.key === key)?.name ?? null;
  return c.json({
    /** What the account may use now; null for nothing. */
    plan: plan && {
      key: plan.planKey,
      name: nameOf(plan.planKey),
      paid_until: plan.periodEnd,
      payment_overdue: plan.inGrace,
      max_sites: plan.limits.maxSites,
      min_check_minutes: plan.limits.minCheckMinutes,
    },
    /** What the card is charged for next. */
    subscription: sub ? {
      plan: sub.planKey,
      status: sub.status,
      renews: !sub.endedAt && !sub.cancelAtPeriodEnd && sub.status !== "canceled",
      current_period_end: sub.currentPeriodEnd?.toISOString() ?? null,
    } : null,
  });
});

/** A webhook may have been missed. Asks Stripe itself, at most once a minute per account. */
async function readAgainFromStripe(userId: string): Promise<boolean> {
  const db = getDb();
  const [row] = await db.update(planCustomers).set({ lastSyncedAt: sql`now()` })
    .where(and(eq(planCustomers.userId, userId), or(isNull(planCustomers.lastSyncedAt), lt(planCustomers.lastSyncedAt, sql`now() - interval '1 minute'`))))
    .returning({ customer: planCustomers.stripeCustomerId });
  if (!row) return false;
  try {
    for (const { invoiceId, outcome } of await syncCustomer(db, getStripe(), userId, row.customer)) await settle("read-again", invoiceId, outcome);
    return true;
  } catch (err) {
    logError("plan-read-again-failed", err, { user_id: userId });
    return false;
  }
}
