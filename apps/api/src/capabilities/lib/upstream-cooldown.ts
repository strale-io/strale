import { UpstreamUnavailableError } from "../../lib/upstream-result.js";

/**
 * The longest wait the rail's single retry (lib/retry.ts withRetry) should sit
 * out inside one call. A longer wait goes back to the caller instead.
 */
const RETRY_IN_CALL_MAX_S = 10;

/**
 * A rate-limit refusal, unbilled. The wait goes on the error as
 * `retryAfterSeconds` only when it is short enough to sit out in the call.
 *
 * `detail` must not quote a 401 or 403: the breaker reads those as a login
 * failure and closes the tool for half an hour (lib/trust-helpers.ts).
 */
export function rateLimited(
  upstream: string,
  detail: string,
  options: { code: string; waitSeconds: number; ownBudget: boolean; cause?: unknown },
): UpstreamUnavailableError {
  const retryable = options.waitSeconds <= RETRY_IN_CALL_MAX_S;
  const err = new UpstreamUnavailableError(upstream, `${detail} Retry in ${options.waitSeconds} seconds.`, {
    code: options.code,
    retryable,
    laterMayWork: true,
    ownBudget: options.ownBudget,
    cause: options.cause,
  });
  if (retryable) Object.assign(err, { retryAfterSeconds: options.waitSeconds });
  return err;
}

export interface UpstreamCooldown {
  /** Throws, without a call having been made, while the source has asked us to wait. */
  assertOpen(): void;
  /** The source refused a call for its rate limit: hold further calls, and return the refusal to throw. */
  start(waitSeconds: number): UpstreamUnavailableError;
  reset(): void;
}

/**
 * Hold calls to a source that has asked us to wait. In memory, so each running
 * instance learns it from one refused call of its own.
 *
 * The refused call counts against the tool, so a lasting block reaches the
 * quality floor. The calls held back afterwards do not: nothing was sent.
 */
export function createCooldown(upstream: string): UpstreamCooldown {
  let until = 0;
  return {
    assertOpen() {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left > 0) {
        throw rateLimited(upstream, "it asked for a pause between requests, so this call was not sent.", {
          code: "rate_budget_spent",
          waitSeconds: left,
          ownBudget: true,
        });
      }
    },
    start(waitSeconds) {
      until = Date.now() + waitSeconds * 1000;
      return rateLimited(upstream, "rate-limited: it refused the request for now.", {
        code: "rate_limited",
        waitSeconds,
        ownBudget: false,
      });
    },
    reset() {
      until = 0;
    },
  };
}
