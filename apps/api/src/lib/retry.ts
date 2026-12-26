/**
 * Retry utility for transient network failures.
 *
 * Wraps an async function with a single retry on transient errors.
 * Non-retryable errors (validation, auth) propagate immediately.
 * On retry failure, throws the ORIGINAL error (more informative).
 */

import { APIError, APIConnectionError, APIConnectionTimeoutError } from "@anthropic-ai/sdk";
import { remainingCallMs } from "./call-cost.js";
import { isCapabilityRefusal } from "./capability-refusal.js";
import { logWarn } from "./log.js";
import { sleep } from "./sleep.js";
import { UpstreamUnavailableError } from "./upstream-result.js";

export interface RetryOptions {
  /** Max number of retries after the first attempt. Default: 1 */
  maxRetries?: number;
  /** Base delay before first retry in ms. Default: 1000 */
  baseDelayMs?: number;
  /** Maximum delay cap in ms. Default: 5000 */
  maxDelayMs?: number;
  /** Additional retryable patterns beyond defaults */
  retryableErrors?: RegExp[];
  /** Slug for logging (optional) */
  slug?: string;
}

/** The longest server-named wait the one retry keeps; a longer one is not retried. */
export const MAX_RETRY_AFTER_MS = 10_000;

const DEFAULT_RETRYABLE: RegExp[] = [
  /ECONNRESET/i,
  /ECONNREFUSED/i,
  /ETIMEDOUT/i,
  /ENOTFOUND/i,
  /fetch failed/i,
  /network error/i,
  /socket hang up/i,
  /connection (reset|refused)/i,
  /HTTP 429/i,
  // Consistent with the Anthropic branch below (status >= 500) and with
  // execution-outcome's 5xx-is-transient rule (Google round-2 report 04).
  /HTTP 500/i,
  /HTTP 502/i,
  /HTTP 503/i,
  /HTTP 504/i,
];

const NON_RETRYABLE: RegExp[] = [
  /required/i,
  /invalid/i,
  /missing/i,
  /unauthorized/i,
  /api.key/i,
  /forbidden/i,
  /not found/i,
  /bad request/i,
];

/**
 * Final failures of a tool that already repeated its own lookups
 * (lookUpAllWithRetry). A set beside the error, not a field on it, so the
 * error a caller, the failure taxonomy and the logs see is unchanged.
 */
const retriedInside = new WeakSet<Error>();

/** Marks a final failure the rail must not answer with a second run, such as a source asking us to slow down. */
export function noSecondRun<E extends Error>(error: E): E {
  retriedInside.add(error);
  return error;
}

function isRetryable(error: Error, extraPatterns: RegExp[]): boolean {
  // The executor repeated the failed lookup itself. Running the whole tool
  // again would buy the lookups that did answer a second time.
  if (retriedInside.has(error)) return false;
  // A refusal is a decision, not a fault: the same call gets the same answer.
  // Checked first because a site refusal's message names its status ("HTTP
  // 429"), which DEFAULT_RETRYABLE would otherwise match and re-fetch once.
  if (isCapabilityRefusal(error)) return false;
  // The executor already decided: a swallowed-failure fix that throws this
  // says whether a second attempt could get an answer (lib/upstream-result.ts).
  if (error instanceof UpstreamUnavailableError) return error.retryable;
  // SDK 0.78 exports these classes; do not infer SDK status from JSON text.
  if (error instanceof APIConnectionTimeoutError || error instanceof APIConnectionError) return true;
  if (error instanceof APIError) return error.status !== undefined &&
    ([408, 409, 429].includes(error.status) || error.status >= 500);
  const msg = error.message;

  // Check non-retryable first — these should never retry
  for (const pattern of NON_RETRYABLE) {
    if (pattern.test(msg)) return false;
  }

  // Check retryable patterns
  const allPatterns = [...DEFAULT_RETRYABLE, ...extraPatterns];
  for (const pattern of allPatterns) {
    if (pattern.test(msg)) return true;
  }

  return false;
}

/**
 * The server's Retry-After, wherever the error carries it.
 *
 * Google round-2 report 04: only the Anthropic SDK's APIError was read, so a
 * vendor 429 that named its wait was retried after our own ~1 s backoff,
 * usually inside the window the vendor had just asked us to stay out of. Read
 * the same value from any error that exposes response headers, or a
 * `retryAfter` / `retry_after` / `retryAfterSeconds` field (on the error or its
 * `details`). Seconds or an HTTP date, as the header allows.
 */
export function retryAfterOf(error: Error): string | null {
  const e = error as unknown as Record<string, unknown>;
  const headers = (error instanceof APIError ? error.headers : e.headers) as { get?: unknown } | null | undefined;
  if (headers && typeof headers.get === "function") {
    const value = (headers.get as (name: string) => unknown).call(headers, "retry-after");
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  const details = e.details && typeof e.details === "object" ? (e.details as Record<string, unknown>) : {};
  for (const source of [e, details]) {
    for (const key of ["retryAfterSeconds", "retryAfter", "retry_after", "retry_after_seconds"]) {
      const value = source[key];
      if (typeof value === "number" && Number.isFinite(value)) return String(value);
      if (typeof value === "string" && value.trim() !== "") return value.trim();
    }
  }
  return null;
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options?: RetryOptions,
): Promise<T> {
  const maxRetries = Math.max(0, Math.min(1, options?.maxRetries ?? 1));
  const baseDelayMs = options?.baseDelayMs ?? 1000;
  const maxDelayMs = options?.maxDelayMs ?? 5000;
  const extraPatterns = options?.retryableErrors ?? [];
  const slug = options?.slug ?? "unknown";

  let lastError: Error | null = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));

      if (attempt === 0) {
        lastError = error;
      }

      // On last attempt or non-retryable error, throw
      if (attempt >= maxRetries || !isRetryable(error, extraPatterns)) {
        throw lastError ?? error;
      }

      // Compute delay with jitter
      const delay = Math.min(baseDelayMs * Math.pow(2, attempt), maxDelayMs);
      let jitteredDelay = delay + Math.random() * delay * 0.2;
      const retryAfter = retryAfterOf(error);
      if (retryAfter !== null && retryAfter !== undefined) {
        const seconds = Number(retryAfter);
        const headerDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
        if (Number.isFinite(headerDelay)) {
          if (headerDelay > MAX_RETRY_AFTER_MS) throw lastError ?? error;
          jitteredDelay = Math.max(0, headerDelay);
        }
      }
      // Do not shorten a server's minimum wait to fit our budget and retry early.
      // If no time remains for another attempt, preserve the original error.
      let budget: number;
      try { budget = remainingCallMs(Number.MAX_SAFE_INTEGER); } catch { throw lastError ?? error; }
      if (jitteredDelay >= budget) throw lastError ?? error;

      logWarn("retry-attempt", "retry attempt failed, waiting", {
        slug,
        attempt: attempt + 1,
        err: error.message,
        delay_ms: Math.round(jitteredDelay),
      });

      await sleep(jitteredDelay);
    }
  }

  // Should never reach here, but TypeScript needs it
  throw lastError ?? new Error("withRetry: exhausted all attempts");
}

/**
 * The one transient-retry policy for running a capability executor on a
 * customer rail. Deterministic capabilities run once (a retry cannot change
 * their answer); everything else gets one retry after ~1 s on the transient
 * patterns above (429/502/503/504, network resets). A capability refusal
 * (a site that blocks Strale, a policy refusal, bad input) is never retried,
 * even when its text names HTTP 429.
 *
 * Shared on purpose. Until 2026-10-19 only POST /v1/do applied this policy;
 * the x402 gateway called the executor bare, so a wallet buyer whose request
 * met a registry's momentary "slow down" failed where an account buyer's
 * identical request was retried and served (2026-10-05: eight paid French
 * lookups lost to HTTP 429 in three minutes). All customer rails, including solution steps, call this so the
 * policy cannot drift between them again.
 */
export function executeWithTransientRetry<T>(
  executor: (input: Record<string, unknown>) => Promise<T>,
  input: Record<string, unknown>,
  capability: { slug: string; capabilityType: string | null | undefined },
): Promise<T> {
  return capability.capabilityType === "deterministic"
    ? executor(input)
    : withRetry(() => executor(input), {
        maxRetries: 1,
        baseDelayMs: 1000,
        slug: capability.slug,
      });
}

/**
 * For a tool that needs several charged lookups for one answer: run them in
 * parallel, all or nothing, and repeat only a lookup that failed.
 *
 * The rail's own retry (executeWithTransientRetry) reruns the whole executor,
 * so one HTTP 503 among five officers used to buy the four answers already in
 * hand a second time. Here each lookup gets the same single retry, on the same
 * transient patterns and wait, and keeps its answer.
 *
 * It returns every answer, in order, or throws the failing lookup's first
 * error: never a partial list. That error is marked, so on every rail the
 * outer retry leaves it alone. Once one lookup has failed for good, the others
 * start no retry, since their answers could no longer be used.
 */
export async function lookUpAllWithRetry<I, T>(
  items: readonly I[],
  lookUp: (item: I) => Promise<T>,
  slug: string,
): Promise<T[]> {
  let abandoned = false;
  const one = async (item: I): Promise<T> => {
    let attempts = 0;
    try {
      return await withRetry(async () => {
        // withRetry answers a failed second attempt with the first error.
        if (attempts++ > 0 && abandoned) throw new Error("another lookup of this call has failed");
        return await lookUp(item);
      }, { maxRetries: 1, baseDelayMs: 1000, slug });
    } catch (err) {
      abandoned = true;
      if (err instanceof Error) retriedInside.add(err);
      throw err;
    }
  };
  return await Promise.all(items.map(one));
}
