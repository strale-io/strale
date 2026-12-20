/**
 * The bonus a top-up earns. Pure, so the rule is testable without Stripe or
 * a database, and the one place both the Checkout webhook and auto top-up
 * read it from.
 *
 * The bonus is computed from what Stripe collected (`amount_total`), never
 * from our own metadata, and is rounded down to whole cents so it can never
 * exceed the stated percentage.
 */
import {
  TOPUP_BONUS_TIER1_MIN_CENTS,
  TOPUP_BONUS_TIER1_PERCENT,
  TOPUP_BONUS_TIER2_MIN_CENTS,
  TOPUP_BONUS_TIER2_PERCENT,
  TOPUP_OFFERS_LIVE,
} from "./pricing-constants.js";

/** Whether the bonus and auto top-up are switched on (TOPUP_OFFERS_LIVE). */
export function topUpOffersLive(): boolean {
  return (TOPUP_OFFERS_LIVE as number) === 1;
}

export interface BonusTier {
  min_cents: number;
  percent: number;
}

/** Highest tier first. */
export const TOPUP_BONUS_TIERS: readonly BonusTier[] = [
  { min_cents: TOPUP_BONUS_TIER2_MIN_CENTS, percent: TOPUP_BONUS_TIER2_PERCENT },
  { min_cents: TOPUP_BONUS_TIER1_MIN_CENTS, percent: TOPUP_BONUS_TIER1_PERCENT },
];

/** `live` defaults to the launch switch; tests pass it explicitly. */
export function topUpBonusCents(amountCents: number, live: boolean = topUpOffersLive()): number {
  if (!live) return 0;
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) return 0;
  const tier = TOPUP_BONUS_TIERS.find((t) => amountCents >= t.min_cents);
  if (!tier) return 0;
  return Math.floor((amountCents * tier.percent) / 100);
}
