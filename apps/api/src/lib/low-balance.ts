/**
 * When to send the "running low" email.
 *
 * It used to fire at a fixed €0.50. That suits a trial account spending a few
 * cents a day and is useless for anyone spending more: an agent that spends
 * €20 a day crosses €0.50 minutes before it runs dry, so the warning arrives
 * too late to act on. The threshold is now about two days of the caller's own
 * recent spend, never below the old €0.50 and never above €100.
 *
 * The spend read is one indexed query per user, cached for an hour, and runs
 * only once a balance is already under the ceiling, inside the fire-and-forget
 * email path, so it never adds latency to a call.
 */
import { sql } from "drizzle-orm";
import type { getDb } from "../db/index.js";

export const LOW_BALANCE_FLOOR_CENTS = 50;
export const LOW_BALANCE_CEILING_CENTS = 10_000;
export const LOW_BALANCE_DAYS_OF_SPEND = 2;
const SPEND_WINDOW_DAYS = 7;
const CACHE_TTL_MS = 60 * 60 * 1000;
/** A user gets at most one low-balance email in this window, whatever the threshold does. */
const RESEND_GAP_MS = 24 * 60 * 60 * 1000;

/** Two days of average daily spend over the last week, clamped to [floor, ceiling]. */
export function lowBalanceThresholdCents(spentLastWeekCents: number): number {
  const perDay = Math.max(0, spentLastWeekCents) / SPEND_WINDOW_DAYS;
  return Math.min(LOW_BALANCE_CEILING_CENTS, Math.max(LOW_BALANCE_FLOOR_CENTS, Math.ceil(perDay * LOW_BALANCE_DAYS_OF_SPEND)));
}

/** True only on the call that takes the balance from above the threshold to at or below it (and still above zero). */
export function crossedLowBalance(balanceBeforeCents: number, balanceAfterCents: number, thresholdCents: number): boolean {
  return balanceAfterCents > 0 && balanceAfterCents <= thresholdCents && balanceBeforeCents > thresholdCents;
}

/** Whole days the balance lasts at last week's average rate, or null with no recent spend. */
export function daysLeftAtRecentRate(balanceCents: number, spentLastWeekCents: number): number | null {
  if (spentLastWeekCents <= 0) return null;
  return Math.max(0, Math.floor(balanceCents / (spentLastWeekCents / SPEND_WINDOW_DAYS)));
}

const spendCache = new Map<string, { cents: number; at: number }>();
const lastSent = new Map<string, number>();

/** Completed spend in the last seven days, cached per user for an hour. */
export async function recentSpendCents(db: ReturnType<typeof getDb>, userId: string, now = Date.now()): Promise<number> {
  const hit = spendCache.get(userId);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.cents;
  // The window is computed in SQL: no Date object reaches the bind encoder
  // (DEC-20260504-A, the PR #43 incident class).
  const rows = await db.execute(
    sql`SELECT COALESCE(SUM(price_cents), 0)::int AS cents
        FROM transactions
        WHERE user_id = ${userId}
          AND status = 'completed'
          AND created_at > now() - make_interval(days => ${SPEND_WINDOW_DAYS})`,
  );
  const list = Array.isArray(rows) ? rows : (rows as { rows?: unknown[] })?.rows ?? [];
  const cents = Number((list[0] as { cents?: number } | undefined)?.cents ?? 0);
  if (spendCache.size > 10_000) spendCache.clear();
  spendCache.set(userId, { cents, at: now });
  return cents;
}

/**
 * Decide whether this call should trigger the low-balance email: on the call
 * that crosses the caller's spend-based line (at most once a day), and always
 * on the call that crosses the old €0.50 line, as before.
 */
export async function shouldSendLowBalance(
  db: ReturnType<typeof getDb>,
  userId: string,
  balanceBeforeCents: number,
  balanceAfterCents: number,
  now = Date.now(),
): Promise<{ send: false } | { send: true; spentLastWeekCents: number }> {
  if (balanceAfterCents <= 0 || balanceAfterCents > LOW_BALANCE_CEILING_CENTS) return { send: false };
  // The old fixed €0.50 crossing always warns, so the change can never send
  // less than before. The spend-based line alone can be missed: a top-up that
  // lands below the line, or a line that rises past the balance when the
  // spend cache refreshes, leaves no crossing call (review of PR #1135).
  const crossedFloor = crossedLowBalance(balanceBeforeCents, balanceAfterCents, LOW_BALANCE_FLOOR_CENTS);
  const sent = lastSent.get(userId);
  if (!crossedFloor && sent !== undefined && now - sent < RESEND_GAP_MS) return { send: false };
  const spentLastWeekCents = await recentSpendCents(db, userId, now);
  if (!crossedFloor && !crossedLowBalance(balanceBeforeCents, balanceAfterCents, lowBalanceThresholdCents(spentLastWeekCents))) return { send: false };
  if (lastSent.size > 10_000) lastSent.clear();
  lastSent.set(userId, now);
  return { send: true, spentLastWeekCents };
}

/** Test seam. */
export function _resetLowBalanceStateForTests(): void {
  spendCache.clear();
  lastSent.clear();
}
