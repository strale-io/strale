/** Minimum card top-up in EUR cents, shared by wallet validation and discovery. */
export const MIN_TOPUP_CENTS = 1000;

/**
 * Suggested top-up amounts in EUR cents, smallest first: the one list behind
 * POST /v1/wallet/topup, GET /v1/pricing and the /topup page (apps/web reads
 * it at build time, src/lib/code-facts.ts). Keep it a plain list of numbers.
 */
export const SUGGESTED_TOPUP_CENTS = [1000, 2500, 5000, 10_000, 25_000, 50_000];

/**
 * Top-up bonus (growth bet 1, docs/strategy/2026-12-19-growth-decisions.md):
 * a single top-up of at least the tier's minimum earns that percentage extra,
 * credited as a separate `top_up_bonus` ledger row. Bonus credit has no cash
 * value. apps/web reads these four constants (src/lib/code-facts.ts).
 */
export const TOPUP_BONUS_TIER1_MIN_CENTS = 10_000; // €100
export const TOPUP_BONUS_TIER1_PERCENT = 10;
export const TOPUP_BONUS_TIER2_MIN_CENTS = 50_000; // €500
export const TOPUP_BONUS_TIER2_PERCENT = 15;
/**
 * Launch switch for the top-up bonus and auto top-up: 0 off, 1 on. Both
 * change what the customer terms promise (apps/web/src/pages/terms.astro §4).
 * Switched on 2026-12-20, when Petter approved that wording ("Approved, switch
 * them on"). Set to 0 to stop both: no bonus is credited, POST
 * /v1/wallet/topup refuses `auto_topup`, the auto top-up job does not start,
 * and apps/web hides both. Turning them off also changes the terms page, so a
 * reversal is a terms change too.
 */
export const TOPUP_OFFERS_LIVE = 1;
