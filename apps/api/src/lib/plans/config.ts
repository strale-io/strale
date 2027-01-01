/**
 * Monthly plans: what each level allows, and what it costs.
 *
 * The limits are code. The commercial part (the name a customer sees, the
 * monthly price, the credit a month includes) is configuration, read from
 * STRALE_PLAN_PRICES, and empty by default: a level without a valid entry is
 * not sold. Nothing here is public until STRALE_PLANS_ENABLED opens it.
 *
 *   STRALE_PLAN_PRICES = {"level-1": {"name": "…", "monthly_cents": 1234, "credit_cents": 0}, …}
 *
 * A subscription keeps the deal it was bought with: the price and the credit
 * are written on the Stripe Price (lib/plans/stripe-objects.ts) and read back
 * from it on every invoice, so changing this variable only changes new sales.
 */
import { alertOnce } from "../alert-once.js";
import { launchAccountIds, launchMode, type LaunchMode } from "../launch-switch.js";
import { logError } from "../log.js";

export const plansSwitch = (): string | undefined => process.env.STRALE_PLANS_ENABLED;

export function plansMode(): LaunchMode {
  return launchMode(plansSwitch());
}

export function planInternalAccountIds(): string[] {
  return launchAccountIds(plansSwitch());
}

export interface PlanLimits {
  /** Websites looked after at the same time. */
  maxSites: number;
  /** The shortest time between two checks of one site, in minutes. */
  minCheckMinutes: number;
}

export interface PlanLevel {
  key: string;
  /** Higher is more. */
  level: number;
  limits: PlanLimits;
}

/**
 * A key stays here for good once it has been sold: an invoice names it, and an
 * invoice for an unknown key is an incident, not a free plan.
 */
export const PLAN_LEVELS: readonly PlanLevel[] = [
  { key: "level-1", level: 1, limits: { maxSites: 3, minCheckMinutes: 15 } },
  { key: "level-2", level: 2, limits: { maxSites: 15, minCheckMinutes: 5 } },
  { key: "level-3", level: 3, limits: { maxSites: 50, minCheckMinutes: 5 } },
  { key: "level-4", level: 4, limits: { maxSites: 150, minCheckMinutes: 1 } },
];

export function planLevel(key: string | null | undefined): PlanLevel | null {
  return PLAN_LEVELS.find((p) => p.key === key) ?? null;
}

export interface PlanOffer extends PlanLevel {
  name: string;
  monthlyCents: number;
  /** Wallet credit each paid month adds; 0 for none. */
  creditCents: number;
}

const MIN_MONTHLY_CENTS = 100;
const MAX_MONTHLY_CENTS = 100_000;

const wholeCents = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;

/**
 * Reads STRALE_PLAN_PRICES. One wrong entry sells nothing at all: a price list
 * that is half right is a mistake somebody has to look at, not a guess to make.
 */
export function parsePlanOffers(raw: string | undefined): { offers: PlanOffer[]; problem: string | null } {
  const none = (problem: string | null) => ({ offers: [], problem });
  if (!raw?.trim()) return none(null);
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return none("not valid JSON");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return none("not an object");
  const offers: PlanOffer[] = [];
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    const level = planLevel(key);
    if (!level) return none(`unknown plan '${key}'`);
    const e = (entry ?? {}) as Record<string, unknown>;
    const name = typeof e.name === "string" ? e.name.trim() : "";
    if (!name || name.length > 60) return none(`'${key}' needs a name of 1 to 60 characters`);
    if (!wholeCents(e.monthly_cents, MIN_MONTHLY_CENTS, MAX_MONTHLY_CENTS)) {
      return none(`'${key}' needs monthly_cents from ${MIN_MONTHLY_CENTS} to ${MAX_MONTHLY_CENTS}`);
    }
    // Credit is money a customer can spend: a plan never gives more than it takes in.
    if (!wholeCents(e.credit_cents, 0, e.monthly_cents)) {
      return none(`'${key}' needs credit_cents from 0 to its monthly price`);
    }
    offers.push({ ...level, name, monthlyCents: e.monthly_cents, creditCents: e.credit_cents });
  }
  return { offers: offers.sort((a, b) => a.level - b.level), problem: null };
}

/** The plans on sale now, cheapest level first. Empty unless prices are configured. */
export function planOffers(): PlanOffer[] {
  return parsePlanOffers(process.env.STRALE_PLAN_PRICES).offers;
}

/** At start: prices nobody can read sell nothing, and a customer only sees an empty list. */
export async function reportPlanPriceProblem(): Promise<void> {
  const { problem } = parsePlanOffers(process.env.STRALE_PLAN_PRICES);
  if (!problem) return;
  logError("plan-prices-unreadable", new Error(`STRALE_PLAN_PRICES: ${problem}`));
  await alertOnce("plan-prices-unreadable", 24 * 60 * 60 * 1000, {
    subject: "No monthly plan is on sale: the price list cannot be read",
    severity: "warning",
    body: `STRALE_PLAN_PRICES: ${problem}.\n\nOne wrong entry takes every plan off sale. Correct the variable in Railway; the next start reads it again.`,
  }).catch((err) => logError("plan-prices-alert-failed", err));
}
