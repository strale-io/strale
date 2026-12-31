/**
 * DB-backed rate limiter for abuse-class endpoints (F-0-002).
 *
 * The in-memory limiter in `rate-limit.ts` resets on every Railway restart,
 * which defeats long-window limits — a redeploy hands the attacker another
 * quota. This helper persists the counter across restarts.
 *
 * Design:
 *  - One row per (bucket_key, window_start) in `rate_limit_counters`.
 *  - Atomic increment via INSERT ... ON CONFLICT DO UPDATE RETURNING count.
 *  - The window is aligned to a fixed boundary (e.g., UTC day start) so
 *    concurrent requests land on the same row.
 *  - On DB error, fails CLOSED: returns 503 rather than silently allowing
 *    through, mirroring F-0-020's fail-closed principle.
 *
 * Scope (what uses this vs. what stays in-memory):
 *  - USE this for: /v1/auth/register (3/min/IP), /v1/auth/recover
 *    (2/5min/IP). These are abuse-class, multi-minute windows.
 *  - /v1/signup has its own two limits on the same table: signup-limit.ts.
 *  - KEEP in-memory `rateLimitByIp`/`rateLimitByKey` for: per-second
 *    burst limits (/v1/do, /v1/wallet/*, /mcp). Sub-second windows don't
 *    benefit from persistence and the DB round-trip would dominate.
 */

import type { Context, Next } from "hono";
import { sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { getDb } from "../db/index.js";
import { apiError } from "./errors.js";
import { logError } from "./log.js";
import { clientIpOrNull } from "./client-ip.js";

// ─── IP extraction (mirrors do.ts / middleware.ts) ────────────────────────────

const extractClientIp = clientIpOrNull;

/**
 * Hash an IP identically to how do.ts / middleware.ts hash it, so DB-backed
 * and in-memory counters can be reconciled by hash later if needed.
 */
function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex").slice(0, 16);
}

// ─── Window alignment ─────────────────────────────────────────────────────────

/**
 * Round the current time down to the start of a window. All concurrent
 * requests within the same window land on the same row, so the atomic
 * increment actually works. Exported for tests.
 */
export function windowStart(windowSeconds: number, now = Date.now()): Date {
  const ms = windowSeconds * 1000;
  return new Date(Math.floor(now / ms) * ms);
}

// ─── Core counter: atomic increment + check ───────────────────────────────────

interface RateCheckResult {
  allowed: boolean;
  count: number;
  retryAfterSeconds: number;
  windowStart: Date;
  windowEnd: Date;
}

/**
 * Atomically increment the counter for `bucketKey` in the current window
 * and return whether the request is allowed.
 *
 * Throws on DB error — callers translate this into 503 (fail closed).
 */
async function incrementAndCheck(
  bucketKey: string,
  windowSeconds: number,
  max: number,
): Promise<RateCheckResult> {
  const db = getDb();
  const start = windowStart(windowSeconds);
  const end = new Date(start.getTime() + windowSeconds * 1000);

  // INSERT ... ON CONFLICT DO UPDATE is atomic in postgres — the row is
  // locked for the duration of the statement. RETURNING count gives the
  // post-increment value; no extra round-trip needed.
  const rows = await db.execute(sql`
    INSERT INTO rate_limit_counters (bucket_key, window_start, count, updated_at)
    VALUES (${bucketKey}, ${start.toISOString()}::timestamptz, 1, NOW())
    ON CONFLICT (bucket_key, window_start)
    DO UPDATE SET count = rate_limit_counters.count + 1, updated_at = NOW()
    RETURNING count
  `);

  const arr = Array.isArray(rows) ? rows : (rows as { rows?: unknown[] })?.rows ?? [];
  const count = Number((arr[0] as { count?: number })?.count ?? 0);

  const allowed = count <= max;
  const retryAfterSeconds = allowed
    ? 0
    : Math.max(1, Math.ceil((end.getTime() - Date.now()) / 1000));

  return { allowed, count, retryAfterSeconds, windowStart: start, windowEnd: end };
}

/**
 * Take one slot from a shared outbound budget: Strale's own calls to an
 * upstream that publishes a rate limit. The counter lives in the database, so
 * every running instance draws on one budget, and a restart does not hand out
 * a fresh one. Throws on DB error; the caller decides how to fail (closed,
 * for an upstream whose terms depend on staying inside the limit).
 */
export async function takeUpstreamSlot(
  bucket: string,
  windowSeconds: number,
  max: number,
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const result = await incrementAndCheck(`upstream:${bucket}`, windowSeconds, max);
  return { allowed: result.allowed, retryAfterSeconds: result.retryAfterSeconds };
}

// ─── Response headers ─────────────────────────────────────────────────────────

function setHeaders(
  c: Context,
  max: number,
  result: RateCheckResult,
): void {
  c.header("X-RateLimit-Limit", String(max));
  c.header(
    "X-RateLimit-Remaining",
    String(Math.max(0, max - result.count)),
  );
  c.header(
    "X-RateLimit-Reset",
    String(Math.ceil(result.windowEnd.getTime() / 1000)),
  );
  if (!result.allowed) {
    c.header("Retry-After", String(result.retryAfterSeconds));
  }
}

/**
 * No IP means a per-IP limit cannot be enforced. For abuse-class endpoints,
 * refusing is safer than allowing through.
 */
export function unknownIpRefusal(c: Context) {
  return c.json(
    apiError(
      "rate_limited",
      "Unable to determine client IP for rate limiting. Retry with a standard HTTP client.",
      { retryable: false, fix: "Send the request through a standard HTTP client that exposes the client IP." },
    ),
    429,
  );
}

// ─── Public middleware factory ────────────────────────────────────────────────

export interface DbRateLimitOptions {
  /** Window size in seconds (e.g., 86_400 for 1 day). */
  windowSeconds: number;
  /** Max requests permitted per window. */
  max: number;
  /** Stable short label for the endpoint, used as the bucket prefix. */
  scope: string;
  /**
   * When true, a request with no extractable IP is rejected. When false
   * (default), such a request is allowed through — the caller is expected
   * to have its own layer (auth, CORS) catching anonymous traffic.
   *
   * Abuse-class endpoints (register, recover) set this to `true`.
   */
  rejectUnknownIp?: boolean;
}

/**
 * Hono middleware that rate-limits by client IP against a DB-persisted
 * counter. Fails CLOSED on DB error.
 */
export function rateLimitByIpDb(opts: DbRateLimitOptions) {
  const { windowSeconds, max, scope, rejectUnknownIp = true } = opts;

  return async (c: Context, next: Next) => {
    const ip = extractClientIp(c);

    if (!ip) {
      return rejectUnknownIp ? unknownIpRefusal(c) : next();
    }

    const bucketKey = `${scope}:${hashIp(ip)}`;

    let result: RateCheckResult;
    try {
      result = await incrementAndCheck(bucketKey, windowSeconds, max);
    } catch (err) {
      // F-0-002 / F-0-020: fail CLOSED. A DB hiccup must not open the
      // floodgate on an abuse-class endpoint.
      logError("db-rate-limit-failed", err, { scope, windowSeconds, max });
      return c.json(
        apiError(
          "rate_limited",
          "Rate-limit service is temporarily unavailable. Retry in a moment.",
        ),
        503,
      );
    }

    setHeaders(c, max, result);

    if (!result.allowed) {
      return c.json(
        apiError(
          "rate_limited",
          `Rate limit exceeded (${max} requests per ${formatWindow(windowSeconds)}). Try again in ${result.retryAfterSeconds} seconds.`,
          {
            retry_after_seconds: result.retryAfterSeconds,
            limit: max,
            window_seconds: windowSeconds,
          },
        ),
        429,
      );
    }

    return next();
  };
}

function formatWindow(seconds: number): string {
  if (seconds >= 86_400 && seconds % 86_400 === 0) {
    const d = seconds / 86_400;
    return d === 1 ? "day" : `${d} days`;
  }
  if (seconds >= 3600 && seconds % 3600 === 0) {
    const h = seconds / 3600;
    return h === 1 ? "hour" : `${h} hours`;
  }
  if (seconds >= 60 && seconds % 60 === 0) {
    const m = seconds / 60;
    return m === 1 ? "minute" : `${m} minutes`;
  }
  return `${seconds} seconds`;
}
