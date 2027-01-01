/**
 * What an account may use right now.
 *
 * Worked out from paid invoices when asked, so nothing has to run for a plan
 * to start, lapse or end:
 *
 *  - a paid month counts until it ends, whatever the subscription's status is,
 *    unless its payment was refunded in full or disputed;
 *  - after that it counts for GRACE_DAYS more while the subscription still
 *    runs. Stripe takes about an hour to charge a new month, and a card that
 *    fails is tried again over days: the plan pauses when the grace is over and
 *    comes back by itself when a payment goes through;
 *  - a cancelled plan gets no grace: it ends when its paid month does.
 */
import { sql } from "drizzle-orm";
import { planLevel, type PlanLimits } from "./config.js";

export const GRACE_DAYS = 3;

export interface Entitlement {
  userId: string;
  planKey: string;
  limits: PlanLimits;
  periodEnd: string;
  /** The paid month is over and the next payment has not arrived. */
  inGrace: boolean;
}

interface Row { user_id: string; plan_key: string; period_end: string; current: boolean }

/** One account's plan, or null for none. */
export async function planFor(db: any, userId: string): Promise<Entitlement | null> {
  return (await activePlans(db, userId)).get(userId) ?? null;
}

/** Every account with a plan that counts now; one account when `userId` is given. */
export async function activePlans(db: any, userId?: string): Promise<Map<string, Entitlement>> {
  const rows = (await db.execute(sql`
    SELECT i.user_id, i.plan_key, i.period_end > now() AS current,
           to_char(i.period_end AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS period_end
      FROM plan_invoices i
      LEFT JOIN plan_subscriptions s ON s.stripe_subscription_id = i.stripe_subscription_id
     WHERE i.revoked_at IS NULL
       AND i.period_end > now() - make_interval(days => ${GRACE_DAYS})
       -- Stripe's clock can be a little ahead of ours.
       AND i.period_start <= now() + interval '5 minutes'
       ${userId ? sql`AND i.user_id = ${userId}::uuid` : sql``}
       AND (i.period_end > now() OR (
             s.status IN ('active', 'past_due') AND s.ended_at IS NULL AND NOT s.cancel_at_period_end))
  `)) as unknown as Row[];
  const best = new Map<string, Entitlement>();
  for (const row of rows) {
    const plan = planLevel(row.plan_key);
    if (!plan) continue;
    const found: Entitlement = { userId: row.user_id, planKey: plan.key, limits: plan.limits, periodEnd: row.period_end, inGrace: !row.current };
    const other = best.get(row.user_id);
    if (!other || better(found, other)) best.set(row.user_id, found);
  }
  return best;
}

/** A paid month beats a month in grace, then the higher level, then the later end. */
function better(a: Entitlement, b: Entitlement): boolean {
  if (a.inGrace !== b.inGrace) return !a.inGrace;
  const levels = planLevel(a.planKey)!.level - planLevel(b.planKey)!.level;
  return levels !== 0 ? levels > 0 : a.periodEnd > b.periodEnd;
}
