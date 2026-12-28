import { sql } from "drizzle-orm";
import type { Context } from "hono";
import { getDb } from "../db/index.js";
import type { AppEnv } from "../types.js";
import { KEY_SPEND_ROWS } from "./api-keys.js";
import { apiError, type ApiError } from "./errors.js";
import { logError } from "./log.js";

/**
 * Bounds for PATCH /v1/account/spend-limit. The ceiling equals the largest
 * single top-up (routes/wallet.ts), and the limit can never be removed: it is
 * the guard against a runaway agent. 0 blocks paid calls and leaves free tools.
 */
export const ACCOUNT_SPEND_LIMIT_MIN_CENTS = 0;
export const ACCOUNT_SPEND_LIMIT_MAX_CENTS = 1_000_000;

const HOUR_SECONDS = 3600;
const eur = (cents: number) => `€${(cents / 100).toFixed(2)}`;

/** The one wording of the account-cap refusal, for every rail that checks it. */
export function accountCapError(spentCents: number, requestedCents: number, limitCents: number): ApiError {
  return apiError("spend_cap_exceeded",
    `The account's hourly spend limit (${eur(limitCents)}) would be exceeded. Spent in the last hour: ${eur(spentCents)}, requested: ${eur(requestedCents)}. You were not charged.`,
    { spent_cents: spentCents, requested_cents: requestedCents, limit_cents: limitCents });
}

/**
 * Seconds until enough spending has left the rolling hour for `requested` to
 * fit, if nothing else is bought meanwhile. Null when waiting cannot help.
 * All time arithmetic is in SQL, so no Date is ever bound.
 */
async function secondsUntilRoom(userId: string, keyId: string | null, requested: number, limit: number): Promise<number | null> {
  if (requested > limit) return null;
  const spending = keyId
    ? sql`SELECT p.created_at, p.net_cents AS cents
        FROM api_keys k JOIN LATERAL (${KEY_SPEND_ROWS}) p ON true
        WHERE k.id = ${keyId} AND k.user_id = ${userId} AND p.created_at >= now() - interval '1 hour'`
    : sql`SELECT created_at, price_cents AS cents FROM transactions
        WHERE user_id = ${userId} AND status IN ('completed', 'executing') AND created_at >= now() - interval '1 hour'`;
  // Batch items that have not started: counted by the account check, but with
  // no transaction row yet, so nothing says when they will leave the hour.
  const held = keyId ? sql`0` : sql`(SELECT COALESCE(SUM(amount_cents), 0) FROM wallet_reservations
    WHERE user_id = ${userId} AND mode = 'hold' AND state IN ('reserved', 'executing') AND transaction_id IS NULL)`;
  const [row] = await getDb().execute(sql`
    SELECT (FLOOR(EXTRACT(EPOCH FROM (MIN(w.created_at) + interval '1 hour' - now()))) + 1)::int AS wait_seconds
    FROM (
      SELECT s.created_at, SUM(s.cents) OVER () - SUM(s.cents) OVER (ORDER BY s.created_at) AS remaining
      FROM (${spending}) s
    ) w
    WHERE w.remaining + ${held} + ${requested}::int <= ${limit}::int
  `) as unknown as Array<{ wait_seconds: number | null }>;
  const seconds = row?.wait_seconds;
  return typeof seconds === "number" ? Math.min(HOUR_SECONDS, Math.max(1, seconds)) : HOUR_SECONDS;
}

/**
 * Answer a spend-limit refusal: the account's hourly cap, or a key's own cap
 * (`keyCapError`). Call it after the wallet-locked transaction has ended, so
 * working out the wait never holds the lock. Sets Retry-After when waiting
 * helps; a failure to work it out must not turn the refusal into a 500.
 */
export async function limitRefusal(c: Context<AppEnv>, error: ApiError): Promise<Response> {
  if (error.error_code === "unauthorized") return c.json(error, 401);
  const isKeyCap = error.error_code === "key_hourly_cap_exceeded";
  if (!isKeyCap && error.error_code !== "spend_cap_exceeded") return c.json(error, 429);

  const { spent_cents, requested_cents, limit_cents } = error.details as Record<string, number>;
  let seconds: number | null = null;
  try {
    seconds = await secondsUntilRoom(c.get("user").id, isKeyCap ? c.get("apiKeyId") ?? null : null, requested_cents, limit_cents);
  } catch (err) {
    logError("spend-limit-wait-failed", err);
  }
  if (seconds === null) return c.json(error, 429);
  c.header("Retry-After", String(seconds));
  return c.json(apiError(error.error_code, error.message,
    { spent_cents, requested_cents, limit_cents, retry_after_seconds: seconds }), 429);
}
