/**
 * The execution budget of one POST /v1/do call, in seconds, and of one item
 * of POST /v1/do/batch.
 *
 * The caller's `timeout_seconds` wins, clamped to 5–60. When the caller sends
 * none, the default is 30 seconds, unless the tool is listed below as needing
 * longer. Every MCP entry point (the npm package, hosted /mcp and the Claude
 * connector) posts to /v1/do without `timeout_seconds`, so this default is the
 * only budget those callers get.
 */

export const DO_DEFAULT_TIMEOUT_SECONDS = 30;
export const DO_MIN_TIMEOUT_SECONDS = 5;
export const DO_MAX_TIMEOUT_SECONDS = 60;

/**
 * The longest POST /v1/do waits for the x402 facilitator to verify a payment.
 * The call's budget restarts after verification, so without this bound a slow
 * facilitator would add its whole wait to the budget. Verification moves no
 * money: a timeout is answered as a failed verification, and nothing is settled.
 */
export const X402_VERIFY_TIMEOUT_MS = 10_000;

/**
 * us-company-data-cobalt: its POST /v1/do default; the least budget it runs
 * with (a smaller one is refused, unbilled, before the lookup; the sum is in
 * the executor's cobaltTiming); and the most one call uses, which is also its
 * x402 budget. apps/web's docs read these three by name.
 */
export const COBALT_DEFAULT_TIMEOUT_SECONDS = 60;
export const COBALT_MIN_TIMEOUT_SECONDS = 40;
export const COBALT_MAX_BUDGET_SECONDS = 55;

/**
 * hong-kong-company-data: the most one call has, also over x402 and with a
 * longer timeout_seconds, and the least it runs with. It ends its own reads
 * 5 seconds before that, so after 25 seconds at the latest, the retry included.
 */
export const HONG_KONG_MAX_BUDGET_SECONDS = 30;
export const HONG_KONG_MIN_TIMEOUT_SECONDS = 15;

/** page-speed-test's POST /v1/do default; apps/web's docs read it by name. */
export const PAGE_SPEED_DEFAULT_TIMEOUT_SECONDS = 50;
/** The least time one page-speed-test runs with: a whole run, the first look at the page and the answer. */
export const PAGE_SPEED_MIN_TIMEOUT_SECONDS = 40;
/** What a caller with too little time should do; the same words stand in the manifest. */
export const PAGE_SPEED_TIMEOUT_ADVICE =
  `On POST /v1/do send timeout_seconds ${PAGE_SPEED_DEFAULT_TIMEOUT_SECONDS} to ${DO_MAX_TIMEOUT_SECONDS}, or leave it out.`;
/** How many page-speed-tests one caller may have running at once; the rest wait or are refused as busy. */
export const PAGE_SPEED_RUNS_PER_CALLER = 3;

/**
 * translate's POST /v1/do default, its x402 budget, and the longest its model
 * request may take. apps/web's docs read it by name.
 */
export const TRANSLATE_DEFAULT_TIMEOUT_SECONDS = 50;

/**
 * local-business-search: its POST /v1/do default and x402 budget (50, not 60:
 * the SDKs and many MCP clients stop waiting at 60 seconds), and the least time
 * a search that had to wait for another still starts with.
 */
export const LOCAL_BUSINESS_DEFAULT_TIMEOUT_SECONDS = 50;
export const LOCAL_BUSINESS_MIN_TIMEOUT_SECONDS = 20;

/**
 * Tools whose answer routinely takes longer than the 30-second default.
 * Values stay inside DO_MAX_TIMEOUT_SECONDS.
 *
 * - us-company-data-cobalt: a state's registry can hold the first answer for
 *   about 20 seconds and then answer "still running"; the result is collected
 *   by polling 15 seconds apart. Cobalt bills the search either way, so a call
 *   that runs out of time before the result costs a slot of the monthly cap
 *   and earns nothing.
 * - page-speed-test: a whole Lighthouse test runs before it answers, which on
 *   a heavy page takes longer than 30 seconds, so that default cut off reports
 *   that were coming (failure digest 2026-12-15 to 12-21: 18 calls). 50, not
 *   60: the SDKs and many MCP clients stop waiting at 60 seconds, and a report
 *   that lands after the caller has left is still charged.
 * - translate: a translation that uses its whole output budget (up to 5,400
 *   tokens) takes longer than 30 seconds to write. 50 for the reason above.
 * - local-business-search: searches run one at a time, so a call can wait for
 *   another before its own, which takes up to 20 seconds in a large city.
 */
const LONGER_DEFAULT_SECONDS: ReadonlyMap<string, number> = new Map([
  ["us-company-data-cobalt", COBALT_DEFAULT_TIMEOUT_SECONDS],
  ["page-speed-test", PAGE_SPEED_DEFAULT_TIMEOUT_SECONDS],
  ["translate", TRANSLATE_DEFAULT_TIMEOUT_SECONDS],
  ["local-business-search", LOCAL_BUSINESS_DEFAULT_TIMEOUT_SECONDS],
]);

/** The default budget for `slug` when the caller sends no timeout_seconds. */
export function defaultTimeoutSeconds(slug: string | null | undefined): number {
  const longer = slug ? LONGER_DEFAULT_SECONDS.get(slug) : undefined;
  return longer === undefined ? DO_DEFAULT_TIMEOUT_SECONDS : Math.min(longer, DO_MAX_TIMEOUT_SECONDS);
}

/**
 * The effective budget: the caller's value when sent (already validated as a
 * positive finite number), else the tool's default; clamped to 5–60.
 */
export function doTimeoutSeconds(requested: number | undefined, slug: string | null | undefined): number {
  const seconds = requested ?? defaultTimeoutSeconds(slug);
  return Math.min(Math.max(DO_MIN_TIMEOUT_SECONDS, seconds), DO_MAX_TIMEOUT_SECONDS);
}

/**
 * x402 has no timeout_seconds, so the gateway sets no deadline and an
 * executor that reads one gets its own default on every attempt, the rail's
 * transient retry included. A tool listed here gets one deadline per paid
 * call instead, set by the gateway before that retry, so the retry gets only
 * what the first attempt left.
 */
const X402_CALL_BUDGET_SECONDS: ReadonlyMap<string, number> = new Map([
  ["us-company-data-cobalt", COBALT_MAX_BUDGET_SECONDS],
  ["hong-kong-company-data", HONG_KONG_MAX_BUDGET_SECONDS],
  ["page-speed-test", PAGE_SPEED_DEFAULT_TIMEOUT_SECONDS],
  ["translate", TRANSLATE_DEFAULT_TIMEOUT_SECONDS],
  ["local-business-search", LOCAL_BUSINESS_DEFAULT_TIMEOUT_SECONDS],
]);

/** The one budget for a whole x402 call of `slug`, in ms, or null for none. */
export function x402CallBudgetMs(slug: string): number | null {
  const seconds = X402_CALL_BUDGET_SECONDS.get(slug);
  return seconds === undefined ? null : seconds * 1000;
}
