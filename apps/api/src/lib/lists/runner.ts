/**
 * Runs checked lists. One call checks one distinct value, or up to `per_call`
 * of them for a tool that takes several.
 *
 *  1. CLAIM, in one short transaction: pick the running list that has waited
 *     longest and has a call that may start, mark that call's values `running`.
 *     Claims are serialised by an advisory lock, so the limits below hold
 *     across replicas.
 *  2. CALL POST /v1/do in-process (lib/monitors/dispatch.ts) with the price the
 *     buyer confirmed as `max_price_cents` and the Idempotency-Key
 *     `list:<list>:<call>`, which never changes. The wallet rules are the ones
 *     every call has: hold, run, charge on success only.
 *  3. SETTLE: write the answers, or put the values back and wait, or stop the
 *     list with a reason.
 *
 * Why a value cannot be charged twice: one key per call, unique per account in
 * `transactions`, and a repeat of a key returns the stored answer. Why a list
 * cannot cost more than was confirmed: each call is charged at most once, at
 * most at the confirmed price. What a list has cost is read from those
 * transactions, never kept a second time.
 *
 * A crash at any point leaves values `running`. After LEASE_SECONDS they stop
 * counting towards the limits, so a dead call never takes another list's turn.
 * They are settled from their transaction once that has ended, or go back in the
 * queue when there is none. A transaction a crash left open is closed by
 * jobs/reservation-reconciler.ts, free calls included.
 *
 * Log lines carry ids, counts and outcomes, never a value or a file.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { log, logError } from "../log.js";
import { dispatchToolCall, loadActor, readOutcome, type DispatchResult } from "../monitors/dispatch.js";
import { isShuttingDown, trackBackgroundTask } from "../shutdown.js";
import { sliceStorable } from "../storable-json.js";
import {
  LIST_ACCOUNT_CONCURRENCY,
  LIST_ACCOUNT_STARTS_PER_SECOND,
  LIST_GLOBAL_CONCURRENCY,
  LIST_RUN_HOURS,
  LIST_SITE_SECONDS,
  checkAListLive,
  listToolBySlug,
  type ListTool,
  type ValueAnswer,
} from "./config.js";

type Db = ReturnType<typeof getDb>;

export function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : (result as { rows?: T[] })?.rows ?? []) as T[];
}

/** A call still `running` after this is presumed dead: it holds no place any more, and is looked at again. Longer than any of these tools may take. */
export const LEASE_SECONDS = 90;
const CLAIM_LOCK = 20270101;
const MAX_ERROR_CHARS = 300;

export type StopReason =
  | "stopped_by_you"
  | "insufficient_balance"
  | "price_changed"
  | "free_calls_used_up"
  | "key_revoked"
  | "key_total_cap_reached"
  | "account_hourly_limit_too_low"
  | "key_hourly_limit_too_low"
  | "tool_unavailable"
  | "account_closed"
  | "took_too_long";

export type WaitReason = "hourly_limit" | "tool_busy";

export interface ClaimedCall {
  listId: string;
  callNo: number;
  values: string[];
  userId: string;
  apiKeyId: string | null;
  slug: string;
  priceCents: number;
  /** Priced as one of the account's free monthly calls, so it runs free or not at all. */
  freeOnly: boolean;
}

export const callKey = (listId: string, callNo: number): string => `list:${listId}:${callNo}`;
/** The same key in SQL, for a row with `list_id` and `call_no`. */
export const callKeySql = (item: string) => sql.raw(`'list:' || ${item}.list_id || ':' || ${item}.call_no`);

/** Put one call's values in `running`, and read what it needs. Null when none of them has the state `from` any more. */
async function take(tx: Pick<Db, "execute">, listId: string, callNo: number, from: "queued" | "running"): Promise<ClaimedCall | null> {
  const rows = rowsOf<{ position: number; value: string; user_id: string; api_key_id: string | null; capability_slug: string; price_cents: number; free_calls: number }>(await tx.execute(sql`
    UPDATE check_list_items i SET state = 'running', claimed_at = now()
    FROM check_lists l
    WHERE l.id = ${listId} AND l.deleted_at IS NULL AND i.list_id = l.id AND i.call_no = ${callNo} AND i.state = ${from}
    RETURNING i.position, i.value, l.user_id, l.api_key_id, l.capability_slug, l.price_cents, l.free_calls
  `)).sort((a, b) => a.position - b.position);
  const first = rows[0];
  return first
    ? { listId, callNo, values: rows.map((r) => r.value), userId: first.user_id, apiKeyId: first.api_key_id, slug: first.capability_slug, priceCents: first.price_cents, freeOnly: callNo <= first.free_calls }
    : null;
}

/** The next call to make, or null when nothing may start now. */
export async function claimNext(db: Db = getDb()): Promise<ClaimedCall | null> {
  return db.transaction(async (tx) => {
    const [lock] = rowsOf<{ acquired: boolean }>(await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${CLAIM_LOCK}) AS acquired`));
    if (!lock?.acquired) return null;
    // A list whose next sites are all busy is passed over, not waited for. A
    // list's paid calls wait until its free ones have ended: started earlier
    // they would use up the free calls those were priced on.
    const [next] = rowsOf<{ id: string; call_no: number }>(await tx.execute(sql`
      WITH calls AS MATERIALIZED (
        SELECT DISTINCT list_id, call_no FROM check_list_items
        WHERE state = 'running' AND claimed_at > now() - make_interval(secs => ${LEASE_SECONDS})
      ), busy AS MATERIALIZED (
        SELECT DISTINCT site FROM check_list_items
        WHERE site IS NOT NULL AND claimed_at > now() - make_interval(secs => ${LEASE_SECONDS})
          AND (state = 'running' OR claimed_at > now() - make_interval(secs => ${LIST_SITE_SECONDS}))
      )
      SELECT l.id, n.call_no FROM check_lists l
      CROSS JOIN LATERAL (
        SELECT EXISTS (SELECT 1 FROM check_list_items f
                       WHERE f.list_id = l.id AND f.call_no <= l.free_calls AND f.state IN ('queued', 'running')) AS only
      ) free
      CROSS JOIN LATERAL (
        SELECT q.call_no FROM check_list_items q
        WHERE q.list_id = l.id AND q.state = 'queued' AND (q.call_no <= l.free_calls OR NOT free.only) AND (q.site IS NULL OR q.site NOT IN (SELECT site FROM busy))
        ORDER BY q.position LIMIT 1
      ) n
      WHERE l.status = 'running' AND l.deleted_at IS NULL AND l.expires_at > now()
        AND (l.not_before IS NULL OR l.not_before <= now())
        AND (l.last_claimed_at IS NULL OR l.last_claimed_at <= now() - make_interval(secs => ${1 / LIST_ACCOUNT_STARTS_PER_SECOND}))
        AND (SELECT count(*) FROM calls) < ${LIST_GLOBAL_CONCURRENCY}
        AND (SELECT count(*) FROM calls c WHERE c.list_id = l.id) < CASE WHEN l.per_call > 1 THEN 1 ELSE ${LIST_ACCOUNT_CONCURRENCY}::int END
      ORDER BY l.last_claimed_at NULLS FIRST, l.started_at
      LIMIT 1
      FOR UPDATE OF l SKIP LOCKED
    `));
    if (!next) return null;
    await tx.execute(sql`UPDATE check_lists SET last_claimed_at = now(), not_before = NULL, wait_reason = NULL WHERE id = ${next.id}`);
    return take(tx, next.id, next.call_no, "queued");
  });
}

// ─── What an answer means for a call ────────────────────────────────────────

export type Settlement =
  | { kind: "done"; answers: ValueAnswer[] }
  | { kind: "failed"; outcome: string; error: string }
  /** Nothing was charged and nothing is known yet: put it back. */
  | { kind: "again"; waitSeconds: number; wait: WaitReason | null }
  | { kind: "stop"; reason: StopReason }
  /** The call is still open elsewhere, or nobody knows how it ended: read its transaction later. */
  | { kind: "leave" };

/** Why a call failed: the tool's own reason in one line, and that it cost nothing. */
function notCharged(raw: unknown, tool: ListTool): string {
  const line = typeof raw !== "string" ? "" : /^(?:external service|upstream) unavailable\b/i.test(raw) ? tool.noAnswer
    : sliceStorable(sliceStorable(raw, 2_000).replace(/\s+/g, " ").replace(/ ?You were not charged\.?/gi, "").trim(), MAX_ERROR_CHARS);
  return `${line ? (/[.!?]$/.test(line) ? line : `${line}.`) : "The check did not finish."} Not charged.`;
}

export function settlementFor(r: DispatchResult, tool: ListTool, values: readonly string[]): Settlement {
  const o = readOutcome(r);
  const details = r.body?.details as Record<string, unknown> | undefined;
  if (r.httpStatus === 200) {
    if (o.status === "completed" && o.output) {
      return { kind: "done", answers: tool.answers(o.output, values) };
    }
    // A repeat of a key whose call has failed answers 200 with the failure.
    return { kind: "failed", outcome: "execution_failed", error: notCharged(null, tool) };
  }
  if (r.httpStatus === 202) return { kind: "leave" };
  switch (o.errorCode) {
    case "request_in_progress":
    // The answer does not say what the call cost; its transaction does.
    case "transaction_finalization_failed":
    case "internal_error": return { kind: "leave" };
    case "rate_limited": return { kind: "again", waitSeconds: 2, wait: null };
    case "capability_unavailable": return { kind: "again", waitSeconds: 60, wait: "tool_busy" };
    case "spend_cap_exceeded":
    case "key_hourly_cap_exceeded":
      // A call dearer than the whole limit never fits. Not read from a missing
      // retry_after_seconds: that is also missing when it could not be worked out.
      return Number(details?.requested_cents) > Number(details?.limit_cents)
        ? { kind: "stop", reason: o.errorCode === "spend_cap_exceeded" ? "account_hourly_limit_too_low" : "key_hourly_limit_too_low" }
        : { kind: "again", waitSeconds: 300, wait: "hourly_limit" };
    case "insufficient_balance": return { kind: "stop", reason: "insufficient_balance" };
    case "budget_exceeded": return { kind: "stop", reason: "price_changed" };
    case "key_total_cap_exceeded": return { kind: "stop", reason: "key_total_cap_reached" };
    case "unauthorized": return { kind: "stop", reason: "key_revoked" };
    case "no_matching_capability":
    case "not_found": return { kind: "stop", reason: "tool_unavailable" };
    default:
      return { kind: "failed", outcome: (o.errorCode ?? `http_${r.httpStatus}`).slice(0, 48), error: notCharged(details?.error ?? r.body?.message, tool) };
  }
}

/** The same for a call whose transaction has ended and whose answer nobody wrote down. */
function settlementFromLedger(t: { status: string; output: unknown; error: string | null }, tool: ListTool, values: readonly string[]): Settlement {
  return t.status === "completed" && t.output && typeof t.output === "object"
    ? { kind: "done", answers: tool.answers(t.output as Record<string, unknown>, values) }
    : { kind: "failed", outcome: "interrupted", error: notCharged(t.error, tool) };
}

/**
 * Write a settlement down. Safe to repeat: only values without an end change.
 * An answer also counts for a call that recoverStale has put back in the queue.
 */
export async function settle(db: Db, call: Pick<ClaimedCall, "listId" | "callNo" | "values">, s: Settlement): Promise<void> {
  if (s.kind === "leave") return;
  const finished = await db.transaction(async (tx) => {
    const [list] = rowsOf<{ deleted: boolean }>(await tx.execute(sql`SELECT deleted_at IS NOT NULL AS deleted FROM check_lists WHERE id = ${call.listId} FOR UPDATE`));
    if (!list) return null; // deleted with its account
    const mine = sql`list_id = ${call.listId} AND call_no = ${call.callNo}
      AND state IN ('running', ${s.kind === "done" || s.kind === "failed" ? "queued" : "running"})`;
    if (s.kind === "done" || s.kind === "failed") {
      // A deleted list learns that the call ended and nothing else.
      const answers: ValueAnswer[] = list.deleted ? [] : s.kind === "done" ? s.answers : call.values.map(() => ({ error: s.error }));
      const rows = answers.map((a, i) => ({ value: call.values[i], cells: "cells" in a ? a.cells : null, error: "error" in a ? a.error : null }));
      await tx.execute(sql`
        UPDATE check_list_items i SET state = CASE WHEN a.cells IS NULL THEN 'failed' ELSE 'done' END,
               outcome = CASE WHEN a.cells IS NULL THEN ${s.kind === "failed" ? s.outcome : "no_answer"} ELSE 'ok' END,
               cells = a.cells, error = a.error, finished_at = now()
        FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS a(value text, cells jsonb, error text)
        WHERE ${mine} AND i.value = a.value`);
      // Whatever had no answer of its own still ends: the call is over and is not made again.
      await tx.execute(sql`UPDATE check_list_items SET state = 'failed', outcome = 'no_answer', finished_at = now() WHERE ${mine}`);
    } else {
      // claimed_at stays: it says that a transaction may exist, now or later
      // (service.ts progressOf, purge.ts).
      await tx.execute(sql`UPDATE check_list_items SET state = 'queued' WHERE ${mine}`);
      await tx.execute(s.kind === "stop"
        ? sql`UPDATE check_lists SET status = 'stopped', stop_reason = ${s.reason}, not_before = NULL, wait_reason = NULL, finished_at = now()
              WHERE id = ${call.listId} AND status = 'running'`
        : sql`UPDATE check_lists SET not_before = now() + make_interval(secs => ${s.waitSeconds}), wait_reason = ${s.wait}
              WHERE id = ${call.listId} AND status = 'running'`);
      return s.kind === "stop" ? s.reason : null;
    }
    const [done] = rowsOf<{ id: string }>(await tx.execute(sql`
      UPDATE check_lists SET status = 'done', stop_reason = NULL, finished_at = now()
      WHERE id = ${call.listId} AND status IN ('running', 'stopped') AND deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM check_list_items WHERE list_id = ${call.listId} AND state IN ('queued', 'running'))
      RETURNING id`));
    return done ? "done" : null;
  });
  if (finished) log.info({ label: "check-list-finished", list_id: call.listId, outcome: finished }, "check-list-finished");
}

export async function runCall(call: ClaimedCall, db: Db = getDb()): Promise<Settlement> {
  const tool = listToolBySlug(call.slug);
  const actor = tool ? await loadActor(call.userId, call.apiKeyId) : null;
  let s: Settlement;
  if (!tool || !actor) s = { kind: "stop", reason: "tool_unavailable" };
  else if ("problem" in actor) s = { kind: "stop", reason: actor.problem === "account_closed" ? "account_closed" : "key_revoked" };
  else {
    let answer: DispatchResult;
    try {
      answer = await dispatchToolCall(actor.user, {
        userId: call.userId,
        apiKeyId: call.apiKeyId,
        capabilitySlug: call.slug,
        inputs: tool.input(call.values),
        // POST /v1/do runs a free tool whatever the maximum while free calls are
        // left, and after that refuses a price above it. Every price is over 1 cent.
        maxPriceCents: call.freeOnly ? 1 : call.priceCents,
        idempotencyKey: callKey(call.listId, call.callNo),
        caller: { source: "check_list", userAgent: "Strale-Lists/1", ownRateBucket: `list:${call.userId}` },
      });
    } catch (err) {
      // Nobody knows yet whether it was charged. Left `running`, it is settled
      // from its transaction after the lease.
      logError("check-list-call-threw", err, { list_id: call.listId, call_no: call.callNo });
      return { kind: "leave" };
    }
    s = settlementFor(answer, tool, call.values);
    if (call.freeOnly && s.kind === "stop" && s.reason === "price_changed") s = { kind: "stop", reason: "free_calls_used_up" };
  }
  await settle(db, call, s);
  return s;
}

/**
 * Calls left `running` by a crash or that outlived their lease. One whose
 * transaction has ended gets its answer from there; one that never got a
 * transaction goes back in the queue, where a stopped list keeps it. One whose
 * transaction is still open waits until jobs/reservation-reconciler.ts or the
 * call itself ends it. Nothing here makes a call, so it runs whatever the
 * launch switch says.
 */
export async function recoverStale(db: Db = getDb(), limit = 100): Promise<number> {
  const stale = rowsOf<{ list_id: string; call_no: number; status: string | null; output: unknown; error: string | null }>(await db.execute(sql`
    SELECT s.list_id, s.call_no, t.status, t.output, t.error
    FROM (SELECT i.list_id, i.call_no, l.user_id, min(i.claimed_at) AS claimed_at FROM check_list_items i JOIN check_lists l ON l.id = i.list_id
          WHERE i.state = 'running' AND i.claimed_at < now() - make_interval(secs => ${LEASE_SECONDS}) AND l.deleted_at IS NULL
          GROUP BY 1, 2, 3) s
    LEFT JOIN transactions t ON t.user_id = s.user_id AND t.idempotency_key = ${callKeySql("s")}
    WHERE t.id IS NULL OR t.status <> 'executing'
    ORDER BY s.claimed_at LIMIT ${limit}
  `));
  let recovered = 0;
  for (const { list_id, call_no, ...ended } of stale) {
    // One call that cannot be settled must not keep the others waiting. take()
    // has renewed its lease, so it is tried again after the rest.
    try {
      const call = await take(db, list_id, call_no, "running");
      const tool = call && listToolBySlug(call.slug);
      if (!tool) continue; // settled or deleted meanwhile
      await settle(db, call, ended.status === null
        ? { kind: "again", waitSeconds: 0, wait: null }
        : settlementFromLedger({ ...ended, status: ended.status }, tool, call.values));
      recovered++;
    } catch (err) {
      logError("check-list-recover-failed", err, { list_id, call_no });
    }
  }
  if (recovered) log.info({ label: "check-list-recovered", count: recovered }, "check-list-recovered");
  return recovered;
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
let lastClaim = 0;

function schedule(ms: number): void {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void pump(), ms);
  timer.unref();
}

/** Start as many calls as the limits allow, then come back: soon while there is work, seldom when idle. */
async function pump(): Promise<void> {
  if (pumping || isShuttingDown()) return;
  pumping = true;
  let next = IDLE_MS;
  try {
    while (inFlight < LIST_GLOBAL_CONCURRENCY && !isShuttingDown()) {
      const call = await claimNext();
      if (!call) break;
      lastClaim = Date.now();
      inFlight++;
      // Tracked, so a deploy waits for a started call instead of cutting it off.
      void trackBackgroundTask("check-list-call", runCall(call))
        .catch((err: unknown) => logError("check-list-call-failed", err, { list_id: call.listId, call_no: call.callNo }))
        .finally(() => { inFlight--; });
    }
    // A list may be waiting for a website's turn with nothing in flight.
    if (inFlight > 0 || Date.now() - lastClaim < IDLE_MS) next = BUSY_MS;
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
