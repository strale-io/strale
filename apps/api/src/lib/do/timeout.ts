/**
 * The execution budget of one POST /v1/do call, in seconds.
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
 * Tools whose answer routinely takes longer than the 30-second default.
 * Values stay inside DO_MAX_TIMEOUT_SECONDS.
 *
 * - us-company-data-cobalt: a state's registry can hold the first answer for
 *   about 20 seconds and then answer "still running"; the result is collected
 *   by polling 15 seconds apart. Cobalt bills the search either way, so a call
 *   that runs out of time before the result costs a slot of the monthly cap
 *   and earns nothing.
 */
const LONGER_DEFAULT_SECONDS: Readonly<Record<string, number>> = Object.freeze({
  "us-company-data-cobalt": 60,
});

/** The default budget for `slug` when the caller sends no timeout_seconds. */
export function defaultTimeoutSeconds(slug: string | null | undefined): number {
  const longer = slug ? LONGER_DEFAULT_SECONDS[slug] : undefined;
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
