/**
 * Runs checked lists, one ordinary paid call per distinct value.
 *
 *  1. CLAIM, in one short transaction: pick the running list that has waited
 *     longest, mark its next value `running`. Claims are serialised by an
 *     advisory lock, so the limits below hold across replicas.
 *  2. CALL POST /v1/do in-process (lib/monitors/dispatch.ts) with the price the
 *     buyer confirmed as `max_price_cents` and the Idempotency-Key
 *     `list:<list>:<position>`, which never changes. The wallet rules are the
 *     ones every call has: hold, run, charge on success only.
 *  3. SETTLE: write the answer, or put the value back and wait, or stop the
 *     list with a reason.
 *
 * Why a value cannot be charged twice: one key per value, unique per account
 * in `transactions`, and a repeat of a key returns the stored answer. Why a
 * list cannot cost more than was confirmed: each value is charged at most once,
 * at most at the confirmed price. A crash at any point leaves values `running`;
 * after LEASE_SECONDS they are sent again under the same key, or put back when
 * no call was ever recorded.
 *
 * Log lines carry ids, counts and outcomes, never a value or a file.
 */
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { transactions } from "../../db/schema.js";
import { log, logError } from "../log.js";
import { dispatchToolCall, loadActor, readOutcome, type DispatchResult } from "../monitors/dispatch.js";
import { isShuttingDown, trackBackgroundTask } from "../shutdown.js";
import {
  LIST_ACCOUNT_CONCURRENCY,
  LIST_ACCOUNT_STARTS_PER_SECOND,
  LIST_GLOBAL_CONCURRENCY,
  LIST_RUN_HOURS,
  checkAListLive,
  listToolBySlug,
  type ListTool,
} from "./config.js";

type Db = ReturnType<typeof getDb>;

export function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : (result as { rows?: T[] })?.rows ?? []) as T[];
}

/** A value still `running` after this is looked at again. Longer than a call normally takes. */
export const LEASE_SECONDS = 90;
const CLAIM_LOCK = 20270101;
const MAX_ERROR_CHARS = 300;

export type StopReason =
  | "stopped_by_you"
  | "insufficient_balance"
  | "price_changed"
  | "key_revoked"
  | "key_total_cap_reached"
  | "tool_unavailable"
  | "account_closed"
  | "took_too_long";

export type WaitReason = "hourly_limit" | "tool_busy";

export interface ClaimedItem {
  listId: string;
  position: number;
  value: string;
  userId: string;
  apiKeyId: string | null;
  slug: string;
  priceCents: number;
}

export const itemKey = (listId: string, position: number): string => `list:${listId}:${position}`;

const CLAIMED_COLUMNS = sql`l.id AS list_id, i.position, i.value, l.user_id, l.api_key_id, l.capability_slug, l.price_cents`;
interface ClaimedRow { list_id: string; position: number; value: string; user_id: string; api_key_id: string | null; capability_slug: string; price_cents: number }
const toItem = (r: ClaimedRow): ClaimedItem => ({
  listId: r.list_id, position: r.position, value: r.value, userId: r.user_id, apiKeyId: r.api_key_id, slug: r.capability_slug, priceCents: r.price_cents,
});

/** The next value to check, or null when nothing may start now. */
export async function claimNext(db: Db = getDb()): Promise<ClaimedItem | null> {
  return db.transaction(async (tx) => {
    const [lock] = rowsOf<{ acquired: boolean }>(await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${CLAIM_LOCK}) AS acquired`));
    if (!lock?.acquired) return null;
    const [list] = rowsOf<{ id: string }>(await tx.execute(sql`
      SELECT l.id FROM check_lists l
      WHERE l.status = 'running'
        AND (l.not_before IS NULL OR l.not_before <= now())
        AND (l.last_claimed_at IS NULL OR l.last_claimed_at <= now() - make_interval(secs => ${1 / LIST_ACCOUNT_STARTS_PER_SECOND}))
        AND (SELECT count(*) FROM check_list_items r WHERE r.state = 'running') < ${LIST_GLOBAL_CONCURRENCY}
        AND (SELECT count(*) FROM check_list_items r WHERE r.state = 'running' AND r.list_id = l.id) < ${LIST_ACCOUNT_CONCURRENCY}
        AND EXISTS (SELECT 1 FROM check_list_items q WHERE q.list_id = l.id AND q.state = 'queued')
      ORDER BY l.last_claimed_at NULLS FIRST, l.started_at
      LIMIT 1
      FOR UPDATE OF l SKIP LOCKED
    `));
    if (!list) return null;
    await tx.execute(sql`UPDATE check_lists SET last_claimed_at = now(), not_before = NULL, wait_reason = NULL WHERE id = ${list.id}`);
    const [row] = rowsOf<ClaimedRow>(await tx.execute(sql`
      UPDATE check_list_items i SET state = 'running', claimed_at = now()
      FROM check_lists l
      WHERE l.id = ${list.id} AND i.list_id = l.id
        AND i.position = (SELECT min(q.position) FROM check_list_items q WHERE q.list_id = l.id AND q.state = 'queued')
      RETURNING ${CLAIMED_COLUMNS}
    `));
    return row ? toItem(row) : null;
  });
}

// ─── What an answer means for a value ───────────────────────────────────────

export type Settlement =
  | { kind: "done"; cells: string[]; billedCents: number; transactionId: string | null }
  | { kind: "failed"; outcome: string; error: string | null; transactionId: string | null }
  /** Nothing was charged and nothing is known yet: put it back. */
  | { kind: "again"; waitSeconds: number; wait: WaitReason | null }
  | { kind: "stop"; reason: StopReason }
  /** The call is still going elsewhere: look again after the lease. */
  | { kind: "leave" };

/** The tool's own reason, as one sentence without "not charged" twice. */
function plainError(body: Record<string, unknown> | null, tool: ListTool): string | null {
  const details = body?.details as Record<string, unknown> | undefined;
  const raw = typeof details?.error === "string" ? details.error : typeof body?.message === "string" ? body.message : null;
  if (!raw) return null;
  if (/^external service unavailable\b/i.test(raw)) return tool.noAnswer;
  const line = raw.replace(/\s+/g, " ").replace(/\s*You were not charged\.?/gi, "").trim().slice(0, MAX_ERROR_CHARS);
  return line && (/[.!?]$/.test(line) ? line : `${line}.`);
}

export function settlementFor(r: DispatchResult, tool: ListTool): Settlement {
  const o = readOutcome(r);
  if (r.httpStatus === 200) {
    if (o.status === "completed" && o.output) {
      return { kind: "done", cells: tool.cells(o.output), billedCents: o.priceCents, transactionId: o.transactionId };
    }
    // A repeat of a key whose call has failed answers 200 with the failure.
    return { kind: "failed", outcome: "execution_failed", error: null, transactionId: o.transactionId };
  }
  if (r.httpStatus === 202) return { kind: "leave" };
  switch (o.errorCode) {
    case "request_in_progress": return { kind: "leave" };
    case "rate_limited": return { kind: "again", waitSeconds: 2, wait: null };
    case "capability_unavailable": return { kind: "again", waitSeconds: 60, wait: "tool_busy" };
    case "spend_cap_exceeded":
    case "key_hourly_cap_exceeded": return { kind: "again", waitSeconds: 300, wait: "hourly_limit" };
    case "insufficient_balance": return { kind: "stop", reason: "insufficient_balance" };
    case "budget_exceeded": return { kind: "stop", reason: "price_changed" };
    case "key_total_cap_exceeded": return { kind: "stop", reason: "key_total_cap_reached" };
    case "unauthorized": return { kind: "stop", reason: "key_revoked" };
    case "no_matching_capability":
    case "not_found": return { kind: "stop", reason: "tool_unavailable" };
    default:
      return { kind: "failed", outcome: (o.errorCode ?? `http_${r.httpStatus}`).slice(0, 48), error: plainError(r.body, tool), transactionId: o.transactionId };
  }
}

/** Write a settlement down. Safe to repeat: only a value still `running` changes. */
export async function settle(db: Db, item: Pick<ClaimedItem, "listId" | "position">, s: Settlement): Promise<void> {
  if (s.kind === "leave") return;
  const finished = await db.transaction(async (tx) => {
    const [list] = rowsOf<{ status: string }>(await tx.execute(sql`SELECT status FROM check_lists WHERE id = ${item.listId} FOR UPDATE`));
    if (!list) return null; // deleted with its account
    const mine = sql`list_id = ${item.listId} AND position = ${item.position} AND state = 'running'`;
    if (s.kind === "done") {
      await tx.execute(sql`
        UPDATE check_list_items SET state = 'done', outcome = 'ok', cells = ${JSON.stringify(s.cells)}::jsonb,
               billed_cents = ${s.billedCents}, transaction_id = ${s.transactionId}::uuid, finished_at = now()
        WHERE ${mine}`);
    } else if (s.kind === "failed") {
      await tx.execute(sql`
        UPDATE check_list_items SET state = 'failed', outcome = ${s.outcome}, error = ${s.error},
               transaction_id = ${s.transactionId}::uuid, finished_at = now()
        WHERE ${mine}`);
    } else {
      await tx.execute(sql`UPDATE check_list_items SET state = 'queued', claimed_at = NULL WHERE ${mine}`);
      await tx.execute(s.kind === "stop"
        ? sql`UPDATE check_lists SET status = 'stopped', stop_reason = ${s.reason}, not_before = NULL, wait_reason = NULL, finished_at = now()
              WHERE id = ${item.listId} AND status = 'running'`
        : sql`UPDATE check_lists SET not_before = now() + make_interval(secs => ${s.waitSeconds}), wait_reason = ${s.wait}
              WHERE id = ${item.listId} AND status = 'running'`);
      return s.kind === "stop" ? s.reason : null;
    }
    const [done] = rowsOf<{ id: string }>(await tx.execute(sql`
      UPDATE check_lists SET status = 'done', stop_reason = NULL, finished_at = now()
      WHERE id = ${item.listId} AND status IN ('running', 'stopped') AND deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM check_list_items WHERE list_id = ${item.listId} AND state IN ('queued', 'running'))
      RETURNING id`));
    return done ? "done" : null;
  });
  if (finished) log.info({ label: "check-list-finished", list_id: item.listId, outcome: finished }, "check-list-finished");
}

export async function runItem(item: ClaimedItem, db: Db = getDb()): Promise<Settlement> {
  const tool = listToolBySlug(item.slug);
  const actor = tool ? await loadActor(item.userId, item.apiKeyId) : null;
  let s: Settlement;
  if (!tool || !actor) s = { kind: "stop", reason: "tool_unavailable" };
  else if ("problem" in actor) s = { kind: "stop", reason: actor.problem === "account_closed" ? "account_closed" : "key_revoked" };
  else {
    let answer: DispatchResult;
    try {
      answer = await dispatchToolCall(actor.user, {
        userId: item.userId,
        apiKeyId: item.apiKeyId,
        capabilitySlug: item.slug,
        inputs: { [tool.field]: item.value },
        maxPriceCents: item.priceCents,
        idempotencyKey: itemKey(item.listId, item.position),
        caller: { source: "check_list", userAgent: "Strale-Lists/1", ownRateBucket: `list:${item.userId}` },
      });
    } catch (err) {
      // Nobody knows yet whether it was charged. Left `running`, it is asked
      // again under the same key, which answers from the ledger.
      logError("check-list-call-threw", err, { list_id: item.listId, position: item.position });
      return { kind: "leave" };
    }
    s = settlementFor(answer, tool);
  }
  await settle(db, item, s);
  return s;
}

/**
 * Values left `running` by a crash or a call that is still going. One with a
 * recorded call is asked again under its own key and gets the recorded answer;
 * one without goes back in the queue, where a stopped list keeps it.
 */
export async function recoverStale(db: Db = getDb(), limit = 20): Promise<number> {
  const stale = rowsOf<ClaimedRow>(await db.execute(sql`
    UPDATE check_list_items i SET claimed_at = now()
    FROM check_lists l
    WHERE l.id = i.list_id AND (i.list_id, i.position) IN (
      SELECT s.list_id, s.position FROM check_list_items s
      WHERE s.state = 'running' AND s.claimed_at < now() - make_interval(secs => ${LEASE_SECONDS})
      ORDER BY s.claimed_at LIMIT ${limit} FOR UPDATE SKIP LOCKED
    )
    RETURNING ${CLAIMED_COLUMNS}
  `)).map(toItem);
  for (const item of stale) {
    const [txn] = await db.select({ id: transactions.id }).from(transactions)
      .where(and(eq(transactions.userId, item.userId), eq(transactions.idempotencyKey, itemKey(item.listId, item.position))))
      .limit(1);
    if (txn) await runItem(item, db);
    else await settle(db, item, { kind: "again", waitSeconds: 0, wait: null });
  }
  if (stale.length) log.info({ label: "check-list-recovered", count: stale.length }, "check-list-recovered");
  return stale.length;
}

/** A list that has run for LIST_RUN_HOURS stops; its buyer can continue it. */
export async function stopOverdue(db: Db = getDb()): Promise<number> {
  return rowsOf(await db.execute(sql`
    UPDATE check_lists SET status = 'stopped', stop_reason = 'took_too_long', not_before = NULL, wait_reason = NULL, finished_at = now()
    WHERE status = 'running' AND started_at < now() - make_interval(hours => ${LIST_RUN_HOURS})
    RETURNING id
  `)).length;
}

// ─── The loop ───────────────────────────────────────────────────────────────

const BUSY_MS = 1_000 / LIST_ACCOUNT_STARTS_PER_SECOND;
const IDLE_MS = 5_000;

let timer: ReturnType<typeof setTimeout> | null = null;
let pumping = false;
let inFlight = 0;

function schedule(ms: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void pump(), ms);
  timer.unref();
}

/** Start as many values as the limits allow, then come back: soon while there is work, seldom when idle. */
async function pump(): Promise<void> {
  if (pumping || isShuttingDown()) return;
  pumping = true;
  let next = IDLE_MS;
  try {
    while (inFlight < LIST_GLOBAL_CONCURRENCY && !isShuttingDown()) {
      const item = await claimNext();
      if (!item) break;
      next = BUSY_MS;
      inFlight++;
      // Tracked, so a deploy waits for a started call instead of cutting it off.
      void trackBackgroundTask("check-list-item", runItem(item))
        .catch((err: unknown) => logError("check-list-item-failed", err, { list_id: item.listId, position: item.position }))
        .finally(() => { inFlight--; });
    }
    if (inFlight > 0) next = BUSY_MS;
  } catch (err) {
    logError("check-list-claim-failed", err);
  } finally {
    pumping = false;
    schedule(next);
  }
}

/** Called when a list starts, so the first row does not wait for the idle poll. */
export function wakeListRunner(): void {
  if (timer) schedule(0);
}

export function startListRunner(): void {
  if (checkAListLive()) schedule(IDLE_MS);
}
