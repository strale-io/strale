// Facts the public API does not publish but the site must state correctly,
// read from the API source at build time so the code stays the one source.
// A constant that moves or is renamed fails the build instead of going stale.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { limitStartNotice } from "../../../api/src/lib/free-calls-start.ts";
import { REPO_ROOT } from "./site-data.ts";

function constant(file: string, name: string): number {
  const text = readFileSync(resolve(REPO_ROOT, file), "utf8");
  // Numeric separators (1_000_000) are part of the literal.
  const m = text.match(new RegExp(`const ${name}\\s*=\\s*(\\d[\\d_]*)\\b`));
  if (!m) throw new Error(`apps/web expected ${name} in ${file}; update src/lib/code-facts.ts if it moved`);
  return Number(m[1].replace(/_/g, ""));
}

/**
 * Free calls a calendar month across the free tools: per IP address without a key, per account
 * with one (`free_tier_monthly_limit` in
 * apps/api/src/lib/platform-facts.ts, enforced by free-tier-allowance.ts and account-free-calls.ts). It replaced the
 * daily limit on main; the site read the old constant until 2026-11-02.
 */
export const FREE_TIER_MONTHLY_LIMIT = (() => {
  const file = "apps/api/src/lib/platform-facts.ts";
  const m = readFileSync(resolve(REPO_ROOT, file), "utf8").match(/free_tier_monthly_limit:\s*(\d+)/);
  if (!m) throw new Error(`apps/web expected free_tier_monthly_limit in ${file}; update src/lib/code-facts.ts if it moved`);
  return Number(m[1]);
})();
/** When the monthly limit with a key starts, in one sentence; "" once it has (the site is rebuilt daily). */
export const FREE_CALLS_START = limitStartNotice(new Date());
/** Smallest wallet top-up, in EUR cents (apps/api/src/lib/pricing-constants.ts). */
export const MIN_TOPUP_CENTS = constant("apps/api/src/lib/pricing-constants.ts", "MIN_TOPUP_CENTS");
/** Suggested top-up amounts, in EUR cents, smallest first (apps/api/src/lib/pricing-constants.ts). */
export const SUGGESTED_TOPUP_CENTS = (() => {
  const file = "apps/api/src/lib/pricing-constants.ts";
  const m = readFileSync(resolve(REPO_ROOT, file), "utf8").match(/const SUGGESTED_TOPUP_CENTS\s*=\s*\[([\d_,\s]+)\]/);
  if (!m) throw new Error(`apps/web expected SUGGESTED_TOPUP_CENTS as a list of numbers in ${file}; update src/lib/code-facts.ts if it moved`);
  return m[1].split(",").map((s) => s.trim()).filter(Boolean).map((s) => Number(s.replace(/_/g, "")));
})();
/** Largest single wallet top-up, in EUR cents (apps/api/src/routes/wallet.ts validates POST /v1/wallet/topup against it). */
export const MAX_TOPUP_CENTS = constant("apps/api/src/routes/wallet.ts", "MAX_TOPUP_CENTS");
/**
 * Trial credit a new account can be granted, in EUR cents (apps/api/src/lib/trial-eligibility.ts).
 * One grant per email address; registration can withhold it, and then says so in its response.
 */
export const TRIAL_CREDITS_CENTS = constant("apps/api/src/lib/trial-eligibility.ts", "TRIAL_CREDITS_CENTS");
/** How long a code for a new API key works, in minutes (apps/api/src/lib/key-recovery.ts). */
export const RECOVERY_TOKEN_TTL_MINUTES = constant("apps/api/src/lib/key-recovery.ts", "RECOVERY_TOKEN_TTL_MINUTES");

/** The provenance.source string an executor writes, when it is a literal. */
export function executorSource(slug: string): string | null {
  try {
    const text = readFileSync(resolve(REPO_ROOT, "apps/api/src/capabilities", `${slug}.ts`), "utf8");
    return text.match(/provenance:\s*\{[^}]*?source:\s*"([^"]+)"/)?.[1] ?? null;
  } catch {
    return null;
  }
}
/** Hard ceiling on max_price_cents for one API call, in EUR cents (apps/api/src/routes/do.ts). */
export const MAX_PRICE_CAP_CENTS = constant("apps/api/src/routes/do.ts", "MAX_PRICE_CAP_CENTS");
/**
 * Top-up bonus and auto top-up (apps/api/src/lib/pricing-constants.ts). TOPUP_OFFERS_LIVE is the
 * launch switch: 0 until Petter approves the terms wording, and while 0 the site shows neither.
 */
export const TOPUP_OFFERS_LIVE = constant("apps/api/src/lib/pricing-constants.ts", "TOPUP_OFFERS_LIVE") === 1;
export const TOPUP_BONUS_TIERS = [
  {
    min_cents: constant("apps/api/src/lib/pricing-constants.ts", "TOPUP_BONUS_TIER2_MIN_CENTS"),
    percent: constant("apps/api/src/lib/pricing-constants.ts", "TOPUP_BONUS_TIER2_PERCENT"),
  },
  {
    min_cents: constant("apps/api/src/lib/pricing-constants.ts", "TOPUP_BONUS_TIER1_MIN_CENTS"),
    percent: constant("apps/api/src/lib/pricing-constants.ts", "TOPUP_BONUS_TIER1_PERCENT"),
  },
] as const;
/** Auto top-up limits (apps/api/src/lib/auto-topup.ts). */
export const AUTO_TOPUP_MAX_CHARGES_PER_DAY = constant("apps/api/src/lib/auto-topup.ts", "AUTO_TOPUP_MAX_CHARGES_PER_DAY");
export const AUTO_TOPUP_MAX_AMOUNT_CENTS = constant("apps/api/src/lib/auto-topup.ts", "AUTO_TOPUP_MAX_AMOUNT_CENTS");

/**
 * Check a list (apps/api/src/lib/lists/config.ts). CHECK_A_LIST_LIVE is the launch switch: 0 until
 * Petter approves the page, and while 0 the page is not built and its routes answer 404.
 */
const LISTS = "apps/api/src/lib/lists/config.ts";
export const CHECK_A_LIST_LIVE = constant(LISTS, "CHECK_A_LIST_LIVE") === 1;
export const LIST_MAX_ROWS = constant(LISTS, "LIST_MAX_ROWS");
export const LIST_GROUP_SIZE = constant(LISTS, "LIST_GROUP_SIZE");
export const LIST_MAX_FILE_BYTES = constant(LISTS, "LIST_MAX_FILE_BYTES");
export const LIST_KEEP_DAYS = constant(LISTS, "LIST_KEEP_DAYS");
export const LIST_QUOTE_KEEP_HOURS = constant(LISTS, "LIST_QUOTE_KEEP_HOURS");
