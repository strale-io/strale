/**
 * The monthly allowance of free calls for an account (DEC-20261224-A).
 *
 * Every account has STATIC_FACTS.free_tier_monthly_limit free calls per UTC
 * calendar month, shared by all free tools. After that a call to a free tool
 * costs the tool's list price and goes through the ordinary paid path
 * (executeSync / executeAsync), never a second way of charging.
 *
 * Counting. One row per account and month in `rate_limit_counters`, the table
 * the anonymous allowance uses. The key is new, so counting starts at the first
 * call after the account's start (free-calls-start.ts), and it keeps the `free-tier:month:` prefix that
 * db-retention leaves alone until the month is over.
 *
 *  - A slot is taken by one atomic capped upsert, in the same database
 *    transaction as the insert of the call's transaction row: a call is counted
 *    exactly when its row exists.
 *  - A call that fails, or whose answer is not billable, gives its slot back to
 *    the month it was taken from, in the same transaction that marks the row
 *    failed, and only when that update is the one that ended the call.
 *  - A process that dies mid-call leaves a row in 'executing' and its slot
 *    taken. Before an account is told its allowance is used up, such rows older
 *    than INTERRUPTED_AFTER_MINUTES are closed and their slots returned, so a
 *    crash never makes anyone pay for a call that should have been free. The
 *    reservation reconciler closes the rest every minute, whoever they belong
 *    to: until then a repeat with the same Idempotency-Key is told that the
 *    call is still running.
 *
 * Only strings and numbers are bound to the SQL (DEC-20260504-A).
 */

import { sql, type SQL } from "drizzle-orm";
import type { Context } from "hono";
import { apiError } from "./errors.js";
import { limitStartNote, limitStartNotice, limitStartsAt } from "./free-calls-start.js";
import { freeTierMonth, reserveCounter } from "./free-tier-allowance.js";
import { STATIC_FACTS } from "./platform-facts.js";
import { logWarn } from "./log.js";
import { MAX_FETCHED_HTML_BYTES, readJsonWithLimit } from "./resource-limits.js";

type Executor = { execute(query: SQL): PromiseLike<unknown> };

/** Longer than any tool runs; a row older than this is not coming back. */
export const INTERRUPTED_AFTER_MINUTES = 15;

/** Room for the largest page url-to-markdown reads. A bigger answer goes out without `free_calls`. */
const MAX_OWN_ANSWER_BYTES = 2 * MAX_FETCHED_HTML_BYTES;

/** What an account is shown, in every answer and in GET /v1/wallet/balance. */
export interface FreeCalls {
  monthly_limit: number;
  used: number;
  remaining: number;
  resets_at: string;
}

/**
 * On unless STRALE_ACCOUNT_FREE_CALL_LIMIT is off, false or 0, in any case and
 * with spaces around it: then free tools are free for accounts without a count,
 * as they were before this limit. Read per call.
 */
export function accountFreeCallLimitOn(): boolean {
  return !["off", "false", "0"].includes((process.env.STRALE_ACCOUNT_FREE_CALL_LIMIT ?? "").trim().toLowerCase());
}

/** A description's text on the account allowance, followed by when it starts while that is still ahead. With the switch off there is no limit to state. */
export function accountAllowanceText(whenOn: string): string {
  return accountFreeCallLimitOn()
    ? [whenOn, limitStartNotice(new Date())].filter(Boolean).join(" ")
    : "With an API key, free tools are free without a monthly limit.";
}

/** Whether an account's calls to this tool count, and cost its price when the allowance is used up. */
export function isMeteredFreeTool(tool: { isFreeTier: boolean; priceCents: number }): boolean {
  return tool.isFreeTier && tool.priceCents > 0 && accountFreeCallLimitOn();
}

/** `free_calls` for an account whose limit has not started yet (free-calls-start.ts). */
export interface FreeCallsBeforeStart {
  monthly_limit: number;
  limit_starts_at: string;
  note: string;
}

/**
 * Set while this account's free calls are neither counted nor charged; null when
 * the limit holds for it. Never throws: it runs in paid calls and the balance.
 */
export function freeCallsBeforeStart(account: { id: string; createdAt: Date }, now = new Date()): FreeCallsBeforeStart | null {
  const created: unknown = account.createdAt;
  const createdMs = created instanceof Date ? created.getTime() : NaN;
  if (Number.isNaN(createdMs)) {
    logWarn("free-calls-account-without-creation-date", "creation date unreadable; treated as an account from before the limit", { user_id: account.id });
  }
  const startsAt = limitStartsAt(createdMs);
  if (now.getTime() >= Date.parse(startsAt)) return null;
  return { monthly_limit: STATIC_FACTS.free_tier_monthly_limit, limit_starts_at: startsAt, note: limitStartNote(startsAt) };
}

const accountKey = (userId: string) => `free-tier:month:acct:${userId}`;

function rowsOf(res: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(res)) return res as Array<Record<string, unknown>>;
  return ((res as { rows?: unknown[] } | null)?.rows ?? []) as Array<Record<string, unknown>>;
}

export function freeCalls(used: number, now = new Date()): FreeCalls {
  const limit = STATIC_FACTS.free_tier_monthly_limit;
  const counted = Math.min(Math.max(used, 0), limit);
  return {
    monthly_limit: limit,
    used: counted,
    remaining: limit - counted,
    resets_at: freeTierMonth(now).end.toISOString(),
  };
}

/** The allowance as it stands for a call that reserveAccountFreeCall refused at `now`. */
export const freeCallsUsedUp = (now: Date): FreeCalls => freeCalls(STATIC_FACTS.free_tier_monthly_limit, now);

/** Take one of this month's free calls; null when none is left. Call inside the transaction that inserts the call's row. */
export async function reserveAccountFreeCall(tx: Executor, userId: string, now = new Date()): Promise<{ used: number; month: Date } | null> {
  const month = freeTierMonth(now).start;
  const used = await reserveCounter(tx, accountKey(userId), month, STATIC_FACTS.free_tier_monthly_limit);
  return used === null ? null : { used, month };
}

/** Give `slots` free calls back to the month they were taken from; returns how many are used after that. */
export async function returnAccountFreeCalls(tx: Executor, userId: string, month: Date, slots = 1): Promise<number> {
  const rows = rowsOf(await tx.execute(sql`
    UPDATE rate_limit_counters
       SET count = GREATEST(count - ${slots}::int, 0), updated_at = NOW()
     WHERE bucket_key = ${accountKey(userId)}
       AND window_start = ${month.toISOString()}::timestamptz
    RETURNING count
  `));
  return Number(rows[0]?.count ?? 0);
}

export async function readAccountFreeCalls(db: Executor, userId: string, now = new Date()): Promise<FreeCalls> {
  const rows = rowsOf(await db.execute(sql`
    SELECT count FROM rate_limit_counters
     WHERE bucket_key = ${accountKey(userId)}
       AND window_start = ${freeTierMonth(now).start.toISOString()}::timestamptz
  `));
  return freeCalls(Number(rows[0]?.count ?? 0), now);
}

/**
 * Close this month's free calls that a dead process left running, and return
 * their slots. A free call of an account is a row with a user, no price and a
 * free tool; every other row an account has carries a price. Returns how many
 * slots came back. SKIP LOCKED: a row locked by the call that is ending it is
 * that call's business, and waiting for it here could deadlock.
 */
export async function reclaimInterruptedFreeCalls(tx: Executor, userId: string, now = new Date()): Promise<number> {
  const month = freeTierMonth(now).start;
  const closed = rowsOf(await tx.execute(sql`
    UPDATE transactions
       SET status = 'failed',
           error = 'The call was interrupted before it finished.',
           completed_at = NOW()
     WHERE id IN (
       SELECT id FROM transactions
        WHERE user_id = ${userId}::uuid
          AND status = 'executing'
          AND price_cents = 0
          AND is_free_tier = false
          AND solution_slug IS NULL
          AND created_at >= ${month.toISOString()}::timestamptz
          AND created_at < ${new Date(now.getTime() - INTERRUPTED_AFTER_MINUTES * 60_000).toISOString()}::timestamptz
          AND capability_id IN (SELECT id FROM capabilities WHERE is_free_tier = true)
        FOR UPDATE SKIP LOCKED
     )
    RETURNING id
  `)).length;
  if (closed > 0) await returnAccountFreeCalls(tx, userId, month, closed);
  return closed;
}

/**
 * The same for every account and any month, `limit` rows at a time. A free call
 * has no wallet hold, so the release of holds never ends it: this does. The slot
 * goes back to the month the call was made in, when that call took one.
 */
export async function closeInterruptedFreeCalls(tx: Executor, limit: number, now = new Date()): Promise<number> {
  const closed = rowsOf(await tx.execute(sql`
    WITH stuck AS (
      SELECT t.id FROM transactions t
       WHERE t.status = 'executing'
         AND t.user_id IS NOT NULL
         AND t.price_cents = 0
         AND t.is_free_tier = false
         AND t.solution_slug IS NULL
         AND t.created_at < ${new Date(now.getTime() - INTERRUPTED_AFTER_MINUTES * 60_000).toISOString()}::timestamptz
         AND NOT EXISTS (SELECT 1 FROM wallet_reservations r WHERE r.transaction_id = t.id)
       ORDER BY t.created_at
       LIMIT ${limit}
       FOR UPDATE OF t SKIP LOCKED
    )
    UPDATE transactions t
       SET status = 'failed', error = 'The call was interrupted before it finished.', completed_at = NOW()
      FROM stuck, users u, capabilities c
     WHERE t.id = stuck.id AND u.id = t.user_id AND c.id = t.capability_id
    RETURNING t.user_id, t.created_at, u.created_at AS account_created_at, c.is_free_tier AS free_tool, c.price_cents AS list_price
  `));
  for (const r of closed) {
    const calledAt = new Date(r.created_at as string);
    const counted = isMeteredFreeTool({ isFreeTier: r.free_tool === true, priceCents: Number(r.list_price) })
      && !freeCallsBeforeStart({ id: String(r.user_id), createdAt: new Date(r.account_created_at as string) }, calledAt);
    if (counted) await returnAccountFreeCalls(tx, String(r.user_id), freeTierMonth(calledAt).start);
  }
  return closed.length;
}

const euros = (cents: number) => `€${(cents / 100).toFixed(2)}`;

/** One sentence every refusal after the allowance carries: which allowance, until when, and the price. */
export function allowanceUsedText(calls: FreeCalls, priceCents: number): string {
  return `Your account's ${calls.monthly_limit} free calls this month are used up; they reset at ${calls.resets_at}. Until then this tool costs its normal price, ${euros(priceCents)} (${priceCents} cents) a call.`;
}

/**
 * The answer when the allowance is used up and the caller's maximum is below
 * the price; null when the maximum covers it. Nothing is charged.
 */
export function priceAboveMaximum(tool: { slug: string; priceCents: number }, maxPriceCents: number, calls: FreeCalls) {
  if (tool.priceCents <= maxPriceCents) return null;
  return apiError(
    "budget_exceeded",
    `${allowanceUsedText(calls, tool.priceCents)} That is above your max_price_cents of ${maxPriceCents}, so the call was not run and you were not charged.`,
    {
      capability_slug: tool.slug,
      actual_price_cents: tool.priceCents,
      max_price_cents: maxPriceCents,
      free_calls: calls,
      fix: `Send 'max_price_cents' of ${tool.priceCents} or more to pay for this call, or wait until ${calls.resets_at}.`,
    },
  );
}

/**
 * Put `free_calls` on the paid path's answer to a free tool: beside the result
 * on a success, in `details` on a refusal, whose message then also says why a
 * free tool has a price. A replay is the recorded answer and stays as it is.
 */
export async function withFreeCalls(c: Context, res: Response, tool: { priceCents: number }, calls: FreeCalls): Promise<Response> {
  const body = await readJsonWithLimit<Record<string, any>>(res.clone(), MAX_OWN_ANSWER_BYTES).catch(() => null);
  if (!body || body.meta?.idempotency_replay || body.error_code === "idempotency_key_reused" || body.error_code === "request_in_progress") return res;
  const status = res.status as 200;
  if (!body.error_code) return c.json({ ...body, free_calls: calls }, status);
  const refusedForMoney = !["execution_failed", "timeout_exceeded"].includes(body.error_code);
  return c.json({
    ...body,
    ...(refusedForMoney ? { message: `${body.message} ${allowanceUsedText(calls, tool.priceCents)}` } : {}),
    details: { ...body.details, free_calls: calls },
  }, status);
}
