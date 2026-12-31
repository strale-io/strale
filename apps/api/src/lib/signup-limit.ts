/**
 * The two limits on POST /v1/signup, both per IP address and UTC day.
 *
 *  - ONE NEW ACCOUNT. Taken inside the transaction that creates the account
 *    (`takeDailySignup`), so the count and the account are saved together or
 *    not at all. A refusal, an exception, a crash or a lost connection before
 *    the commit gives the day back with nothing to clean up, and a second
 *    simultaneous sign-up waits on the row and then sees the first one's
 *    result. Counted per exact address. The key is not the endpoint's old one
 *    (`signup:`): that counted every request, so its rows do not say that an
 *    account was created.
 *
 *  - TEN ATTEMPTS, whatever their outcome (`limitSignupAttempts`). A mistake
 *    must not cost the day's account, so attempts need a limit of their own.
 *    The mistakes this path allows are a malformed or disposable address, no
 *    free call yet and an address already registered: an agent that reads the
 *    answers needs about four attempts, and ten leaves room for repeats.
 *    It is also the most answers to "does this email have an account?" (409)
 *    an address can get from here in a day, each of them only after a
 *    completed free call from it; POST /v1/auth/register gives that answer
 *    three times a minute without one. Refused attempts write nothing, so the
 *    limit cannot itself be used to load the database. IPv6 counts by /64 (as
 *    the trial cap does), because one subscriber holds the whole /64.
 *
 * Both fail closed: no counter, no account.
 */

import type { Context, Next } from "hono";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { clientIpOrNull } from "./client-ip.js";
import { unknownIpRefusal, windowStart } from "./db-rate-limit.js";
import { apiError } from "./errors.js";
import { reserveCounter } from "./free-tier-allowance.js";
import { logError } from "./log.js";
import { hashIp } from "./middleware.js";
import { trialRateBucket } from "./trial-eligibility.js";

export const SIGNUP_ATTEMPTS_PER_DAY = 10;
const DAY_SECONDS = 86_400;
const UNAVAILABLE_RETRY_SECONDS = 30;

type Executor = { execute(query: SQL): PromiseLike<unknown> };

const accountKey = (ipHash: string) => `signup-account:${ipHash}`;

/** This address has created its account for the day. */
export class DailySignupUsedError extends Error {}
/** The day's count could not be read or written, so nothing may be created. */
export class SignupLimitUnavailableError extends Error {}

/**
 * Take the day's one account for an address. Call it first in the transaction
 * that creates the account: throwing rolls that back, and rolling back returns
 * the day.
 */
export async function takeDailySignup(tx: Executor, ipHash: string | null): Promise<void> {
  if (!ipHash) throw new SignupLimitUnavailableError("No client address to count the sign-up against");
  let taken: number | null;
  try {
    taken = await reserveCounter(tx, accountKey(ipHash), windowStart(DAY_SECONDS), 1);
  } catch (err) {
    throw new SignupLimitUnavailableError("The daily sign-up count could not be written", { cause: err });
  }
  if (taken === null) throw new DailySignupUsedError();
}

async function dailySignupUsed(db: Executor, ipHash: string): Promise<boolean> {
  const rows = await db.execute(sql`
    SELECT count FROM rate_limit_counters
    WHERE bucket_key = ${accountKey(ipHash)}
      AND window_start = ${windowStart(DAY_SECONDS).toISOString()}::timestamptz
      AND count >= 1
  `);
  return (Array.isArray(rows) ? rows : (rows as { rows: unknown[] }).rows).length > 0;
}

/** Report a limit in the X-RateLimit headers; returns when it resets. */
function limitHeaders(c: Context, limit: number, used: number): { resetsAt: string; retryAfterSeconds: number } {
  const reset = windowStart(DAY_SECONDS).getTime() + DAY_SECONDS * 1000;
  c.header("X-RateLimit-Limit", String(limit));
  c.header("X-RateLimit-Remaining", String(Math.max(0, limit - used)));
  c.header("X-RateLimit-Reset", String(reset / 1000));
  return {
    resetsAt: new Date(reset).toISOString(),
    retryAfterSeconds: Math.max(1, Math.ceil((reset - Date.now()) / 1000)),
  };
}

/** The account was created: the headers now describe the day's account, which is used. */
export function reportDailySignupTaken(c: Context): void {
  limitHeaders(c, 1, 1);
}

export function dailySignupRefusal(c: Context) {
  const { resetsAt, retryAfterSeconds } = limitHeaders(c, 1, 1);
  c.header("Retry-After", String(retryAfterSeconds));
  return c.json(
    apiError(
      "rate_limited",
      "This IP address has already created an account today. POST /v1/signup creates one new account per IP address per day (UTC).",
      {
        limit: 1,
        window: "day",
        resets_at: resetsAt,
        retry_after_seconds: retryAfterSeconds,
        fix: `Use the API key from that sign-up. If you no longer have it, request a new one with POST /v1/auth/recover. To use POST /v1/signup again from this IP address, retry after ${resetsAt}.`,
      },
    ),
    429,
  );
}

function attemptsRefusal(c: Context) {
  const { resetsAt, retryAfterSeconds } = limitHeaders(c, SIGNUP_ATTEMPTS_PER_DAY, SIGNUP_ATTEMPTS_PER_DAY);
  c.header("Retry-After", String(retryAfterSeconds));
  return c.json(
    apiError(
      "rate_limited",
      `This network has used its ${SIGNUP_ATTEMPTS_PER_DAY} sign-up attempts for today (UTC). Refused attempts count too. This request did not create an account.`,
      {
        limit: SIGNUP_ATTEMPTS_PER_DAY,
        window: "day",
        resets_at: resetsAt,
        retry_after_seconds: retryAfterSeconds,
        fix: `Retry after ${resetsAt}, and first correct what the earlier answers named in 'details.fix'. If the email already has an account, request a new API key with POST /v1/auth/recover instead.`,
      },
    ),
    429,
  );
}

export function signupUnavailable(c: Context, err: unknown) {
  // The driver's own error says why; the wrapper only says that it failed.
  logError("signup-limit-unavailable", err instanceof SignupLimitUnavailableError ? err.cause ?? err : err);
  c.header("Retry-After", String(UNAVAILABLE_RETRY_SECONDS));
  return c.json(
    apiError("rate_limited", "Sign-up is temporarily unavailable. No account was created.", {
      retry_after_seconds: UNAVAILABLE_RETRY_SECONDS,
    }),
    503,
  );
}

/** Runs before the sign-up handler: count the attempt, or refuse it. */
export async function limitSignupAttempts(c: Context, next: Next) {
  const ip = clientIpOrNull(c);
  const attemptBucket = ip && trialRateBucket(ip);
  if (!ip || !attemptBucket) return unknownIpRefusal(c);

  let attempts: number | null;
  try {
    const db = getDb();
    // First, because it is the limit that decides: an address that has its
    // account for today gets that answer whatever it sends, and learns nothing
    // about other emails from it.
    if (await dailySignupUsed(db, hashIp(ip))) return dailySignupRefusal(c);
    attempts = await reserveCounter(
      db,
      `signup-attempt:${hashIp(attemptBucket)}`,
      windowStart(DAY_SECONDS),
      SIGNUP_ATTEMPTS_PER_DAY,
    );
  } catch (err) {
    return signupUnavailable(c, err);
  }
  if (attempts === null) return attemptsRefusal(c);
  limitHeaders(c, SIGNUP_ATTEMPTS_PER_DAY, attempts);
  return next();
}
