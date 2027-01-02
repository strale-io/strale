/**
 * The monitor scheduler's tick (DEC-20261220-B layer 2).
 *
 * Order of a run, and why each step is where it is:
 *
 *  1. CLAIM, in one short transaction holding the monitor row (FOR UPDATE SKIP
 *     LOCKED, so replicas never pick the same monitor): check the monthly cap,
 *     insert the run row for this slot, move `next_run_at` to the next future
 *     slot. The run row is unique per (monitor, slot), so a second tick, a
 *     second replica or a restart that reaches the same slot inserts nothing
 *     and dispatches nothing. A run that would push the month past the cap is
 *     written as `skipped` and the monitor pauses — no call, no debit.
 *  2. DISPATCH outside any transaction: one ordinary POST /v1/do call
 *     (dispatch.ts) with Idempotency-Key `monitor:<id>:<slot>`. Billing is the
 *     wallet path's: charged only when the call completes.
 *  3. FINISH, in a second short transaction: record what the call answered,
 *     what it cost, which watched fields changed, and pause the monitor when
 *     the answer means further runs cannot succeed (no balance, key revoked,
 *     price above what the customer agreed to, tool withdrawn, input refused).
 *
 * A crash between 1 and 3 leaves the run `dispatching`. `recoverStaleRuns`
 * settles it from the transactions table by its Idempotency-Key — completed,
 * failed, or never started (then `abandoned`, unbilled) — and never re-sends
 * the call, so a missed slot can cost a check but never a second charge.
 *
 * Until monitors are launched, only the listed accounts' monitors are claimed
 * (scope.ts), whatever started the tick.
 *
 * No Date reaches a sql`` bind here: times are computed by Postgres (now(),
 * the stored columns) or passed as ISO strings cast to timestamptz
 * (DEC-20260504-A, the PR #43 encoder incident).
 */
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { monitors, transactions } from "../../db/schema.js";
import { log, logError, logWarn } from "../log.js";
import { changedFields, monitorableTool, runIdempotencyKey, type Snapshot } from "./config.js";
import { dispatchToolCall, loadActor, readOutcome, type DispatchResult } from "./dispatch.js";
import { deliverDueAlerts } from "./alerts.js";
import { monitorOwnerScope } from "./scope.js";
import type { CallbackFetch } from "../jobs/callbacks.js";

type Db = ReturnType<typeof getDb>;

function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : (result as { rows?: T[] })?.rows ?? []) as T[];
}

/** A `dispatching` run older than this is settled from the ledger instead of waited on. */
export const STALE_RUN_SECONDS = 20 * 60;

export type PauseReason =
  | "monthly_cap_reached"
  | "insufficient_balance"
  | "api_key_revoked"
  | "account_closed"
  | "key_total_cap_reached"
  | "price_changed"
  | "capability_unavailable"
  | "invalid_input";

export interface ClaimedRun {
  runId: string;
  monitorId: string;
  userId: string;
  apiKeyId: string | null;
  capabilitySlug: string;
  inputs: Record<string, unknown>;
  maxPriceCents: number;
  idempotencyKey: string;
}

export type ClaimResult =
  | { kind: "none" }
  | { kind: "claimed"; run: ClaimedRun }
  /** Slot already had a run (double tick): nothing dispatched. */
  | { kind: "duplicate"; monitorId: string }
  | { kind: "cap_reached"; monitorId: string };

// ─── 1. Claim ───────────────────────────────────────────────────────────────

/**
 * One line per finished run, so a monitor can be followed from the log alone.
 * The tool and field names are Strale's own; the monitor's name, input and
 * the watched values are the customer's and stay out.
 */
function logRun(run: {
  monitor_id: string; run_id: string; capability_slug: string; slot: string;
  state: string | null; outcome: string; billed_cents: number; changed_fields: string[]; paused: PauseReason | null;
}): void {
  log.info({ label: "monitor-run", ...run }, "monitor-run");
}

export async function claimNextDueRun(db: Db = getDb(), skipUsers: readonly string[] = []): Promise<ClaimResult> {
  const notSkipped = skipUsers.length
    ? sql`AND user_id NOT IN (${sql.join(skipUsers.map((u) => sql`${u}::uuid`), sql`, `)})`
    : sql``;
  let skipped: { monitor_id: string; run_id: string; capability_slug: string; slot: string } | null = null;
  const result = await db.transaction(async (tx) => {
    const due = rowsOf<{
      id: string; user_id: string; api_key_id: string | null; capability_slug: string;
      inputs: Record<string, unknown> | null; max_price_cents: number; monthly_cap_cents: number;
      webhook_url: string | null; slot_iso: string; slot_micros: string;
    }>(await tx.execute(sql`
      SELECT id, user_id, api_key_id, capability_slug, inputs, max_price_cents, monthly_cap_cents, webhook_url,
             to_char(next_run_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS slot_iso,
             (extract(epoch FROM next_run_at) * 1000000)::bigint::text AS slot_micros
      FROM monitors
      WHERE status = 'active' AND next_run_at <= now() ${notSkipped} ${monitorOwnerScope(sql`user_id`)}
      ORDER BY next_run_at
      LIMIT 1
      FOR UPDATE SKIP LOCKED
    `));
    const m = due[0];
    if (!m) return { kind: "none" as const };

    // Next future slot on the monitor's own grid; missed slots are not backfilled.
    await tx.execute(sql`
      UPDATE monitors
      SET next_run_at = next_run_at + make_interval(secs => interval_seconds *
            (floor(extract(epoch FROM (now() - next_run_at)) / interval_seconds) + 1)),
          last_run_at = now(), updated_at = now()
      WHERE id = ${m.id}
    `);

    const [spentRow] = rowsOf<{ spent: string }>(await tx.execute(sql`
      SELECT COALESCE(SUM(CASE WHEN state = 'dispatching' THEN reserved_cents ELSE billed_cents END), 0)::text AS spent
      FROM monitor_runs
      WHERE monitor_id = ${m.id}
        AND scheduled_for >= (date_trunc('month', ${m.slot_iso}::timestamptz AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
    `));
    const spent = Number(spentRow?.spent ?? 0);
    // Microseconds, the column's own precision: one key per slot, never shared.
    const key = runIdempotencyKey(m.id, m.slot_micros);

    if (spent + m.max_price_cents > m.monthly_cap_cents) {
      const inserted = rowsOf<{ id: string }>(await tx.execute(sql`
        INSERT INTO monitor_runs (monitor_id, user_id, scheduled_for, idempotency_key, state, outcome,
                                  finished_at, alert_event, alert_state, alert_next_attempt_at)
        VALUES (${m.id}, ${m.user_id}, ${m.slot_iso}::timestamptz, ${key}, 'skipped', 'monthly_cap_reached', now(),
                ${m.webhook_url ? "monitor.paused" : null}, ${m.webhook_url ? "pending" : "none"},
                ${m.webhook_url ? sql`now()` : sql`NULL`})
        ON CONFLICT (monitor_id, scheduled_for) DO NOTHING
        RETURNING id
      `));
      await pauseMonitor(tx, m.id, "monthly_cap_reached");
      if (inserted[0]) skipped = { monitor_id: m.id, run_id: inserted[0].id, capability_slug: m.capability_slug, slot: m.slot_iso.replace(/\.\d+Z$/, "Z") };
      return inserted.length ? { kind: "cap_reached" as const, monitorId: m.id } : { kind: "duplicate" as const, monitorId: m.id };
    }

    const inserted = rowsOf<{ id: string }>(await tx.execute(sql`
      INSERT INTO monitor_runs (monitor_id, user_id, scheduled_for, idempotency_key, state, reserved_cents)
      VALUES (${m.id}, ${m.user_id}, ${m.slot_iso}::timestamptz, ${key}, 'dispatching', ${m.max_price_cents})
      ON CONFLICT (monitor_id, scheduled_for) DO NOTHING
      RETURNING id
    `));
    if (!inserted[0]) return { kind: "duplicate" as const, monitorId: m.id };

    return {
      kind: "claimed" as const,
      run: {
        runId: inserted[0].id,
        monitorId: m.id,
        userId: m.user_id,
        apiKeyId: m.api_key_id,
        capabilitySlug: m.capability_slug,
        inputs: m.inputs ?? {},
        maxPriceCents: m.max_price_cents,
        idempotencyKey: key,
      },
    };
  });
  if (skipped) {
    logRun({ ...(skipped as { monitor_id: string; run_id: string; capability_slug: string; slot: string }),
      state: "skipped", outcome: "monthly_cap_reached", billed_cents: 0, changed_fields: [], paused: "monthly_cap_reached" });
  }
  return result;
}

async function pauseMonitor(tx: { execute: Db["execute"] }, monitorId: string, reason: PauseReason): Promise<void> {
  await tx.execute(sql`
    UPDATE monitors
    SET status = 'paused', pause_reason = ${reason}, paused_at = now(), updated_at = now()
    WHERE id = ${monitorId} AND status = 'active'
  `);
}

// ─── 2. What a /v1/do answer means for a run ───────────────────────────────

export interface RunDisposition {
  /** null: the call is still running elsewhere; leave the run for recovery. */
  state: "completed" | "failed" | "skipped" | null;
  outcome: string;
  billedCents: number;
  pause: PauseReason | null;
  output: Record<string, unknown> | null;
  transactionId: string | null;
}

export function dispositionFor(r: DispatchResult): RunDisposition {
  const o = readOutcome(r);
  const base = { billedCents: 0, pause: null, output: null, transactionId: o.transactionId };
  const s = r.httpStatus;
  if (s === 200) {
    if (o.status === "completed") {
      return { ...base, state: "completed", outcome: "ok", billedCents: o.priceCents, output: o.output };
    }
    return { ...base, state: "failed", outcome: o.status === "failed" ? "execution_failed" : `status_${o.status ?? "unknown"}` };
  }
  // Async path debits up front and refunds on failure; count it as charged.
  if (s === 202) return { ...base, state: "completed", outcome: "async_accepted", billedCents: o.priceCents };
  const code = o.errorCode ?? `http_${s}`;
  switch (code) {
    case "insufficient_balance": return { ...base, state: "skipped", outcome: code, pause: "insufficient_balance" };
    case "budget_exceeded": return { ...base, state: "skipped", outcome: code, pause: "price_changed" };
    case "unauthorized": return { ...base, state: "skipped", outcome: code, pause: "api_key_revoked" };
    case "key_total_cap_exceeded": return { ...base, state: "skipped", outcome: code, pause: "key_total_cap_reached" };
    case "no_matching_capability":
    case "not_found": return { ...base, state: "skipped", outcome: code, pause: "capability_unavailable" };
    case "invalid_request":
    case "invalid_input": return { ...base, state: "skipped", outcome: code, pause: "invalid_input" };
    // Transient: skip this slot, keep the monitor running.
    case "spend_cap_exceeded":
    case "key_hourly_cap_exceeded":
    case "rate_limited":
    case "capability_unavailable": return { ...base, state: "skipped", outcome: code };
    case "request_in_progress":
    // The answer does not say what the call cost; recovery reads it from the ledger.
    case "transaction_finalization_failed":
    case "internal_error": return { ...base, state: null, outcome: code };
    case "execution_failed":
    case "timeout_exceeded": return { ...base, state: "failed", outcome: code };
    default: return { ...base, state: "failed", outcome: code.slice(0, 48) };
  }
}

// ─── 3. Execute and finish ─────────────────────────────────────────────────

export async function executeClaimedRun(run: ClaimedRun, db: Db = getDb()): Promise<RunDisposition> {
  const [monitor] = await db
    .select({ status: monitors.status })
    .from(monitors)
    .where(eq(monitors.id, run.monitorId))
    .limit(1);
  // Paused or deleted after the claim: the run is dropped before any call.
  if (!monitor || monitor.status !== "active") {
    const d: RunDisposition = { state: "skipped", outcome: "monitor_not_active", billedCents: 0, pause: null, output: null, transactionId: null };
    await finishRun(db, run, d);
    return d;
  }

  const actor = await loadActor(run.userId, run.apiKeyId);
  if ("problem" in actor) {
    const d: RunDisposition = { state: "skipped", outcome: actor.problem, billedCents: 0, pause: actor.problem, output: null, transactionId: null };
    await finishRun(db, run, d);
    return d;
  }

  let result: DispatchResult;
  try {
    result = await dispatchToolCall(actor.user, {
      userId: run.userId,
      apiKeyId: run.apiKeyId,
      capabilitySlug: run.capabilitySlug,
      inputs: run.inputs,
      maxPriceCents: run.maxPriceCents,
      idempotencyKey: run.idempotencyKey,
    });
  } catch (err) {
    // An unexpected throw from the route (a DB error, not a tool failure) is a
    // 500 to a customer; dispatch.ts rethrows it instead of answering 500, so
    // it lands here and leaves the run `dispatching` (its reservation still
    // counts against the cap) for recovery, which reads the ledger and so
    // cannot mis-bill.
    logError("monitor-run-dispatch-threw", err, { monitor_id: run.monitorId, run_id: run.runId });
    return { state: null, outcome: "dispatch_threw", billedCents: 0, pause: null, output: null, transactionId: null };
  }
  const d = dispositionFor(result);
  if (d.state !== null) await finishRun(db, run, d, result.httpStatus);
  return d;
}

export async function finishRun(db: Db, run: Pick<ClaimedRun, "runId" | "monitorId" | "capabilitySlug">, d: RunDisposition, httpStatus?: number): Promise<void> {
  const settled = await db.transaction(async (tx) => {
    const [m] = rowsOf<{ last_snapshot: Snapshot | null; webhook_url: string | null; status: string }>(await tx.execute(sql`
      SELECT last_snapshot, webhook_url, status FROM monitors WHERE id = ${run.monitorId} FOR UPDATE
    `));

    let changed: string[] | null = null;
    let snapshot: Snapshot | null = null;
    const tool = monitorableTool(run.capabilitySlug);
    if (d.state === "completed" && d.output && tool) {
      snapshot = tool.watch(d.output);
      changed = changedFields(m?.last_snapshot ?? null, snapshot);
    }
    const willPause = d.pause !== null && m?.status === "active";
    const alertEvent = !m?.webhook_url
      ? null
      : willPause ? "monitor.paused" : changed && changed.length > 0 ? "monitor.changed" : null;

    const updated = rowsOf<{ slot: string }>(await tx.execute(sql`
      UPDATE monitor_runs
      SET state = ${d.state}, outcome = ${d.outcome}, transaction_id = ${d.transactionId},
          http_status = ${httpStatus ?? null}, billed_cents = ${d.billedCents}, reserved_cents = 0,
          changed_fields = ${changed ? JSON.stringify(changed) : null}::jsonb,
          alert_event = ${alertEvent}, alert_state = ${alertEvent ? "pending" : "none"},
          alert_next_attempt_at = ${alertEvent ? sql`now()` : sql`NULL`},
          finished_at = now()
      WHERE id = ${run.runId} AND state = 'dispatching'
      RETURNING to_char(scheduled_for AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS slot
    `));
    if (!updated[0]) return null; // already settled by recovery

    // A deleted monitor keeps no snapshot (its content was cleared on delete).
    if (snapshot && m && m.status !== "deleted") {
      await tx.execute(sql`
        UPDATE monitors SET last_snapshot = ${JSON.stringify(snapshot)}::jsonb, updated_at = now()
        WHERE id = ${run.monitorId}
      `);
    }
    if (d.pause) await pauseMonitor(tx, run.monitorId, d.pause);
    return { slot: updated[0].slot, changed: changed ?? [], paused: willPause ? d.pause : null };
  });
  if (settled) {
    logRun({ monitor_id: run.monitorId, run_id: run.runId, capability_slug: run.capabilitySlug, slot: settled.slot,
      state: d.state, outcome: d.outcome, billed_cents: d.billedCents, changed_fields: settled.changed, paused: settled.paused });
  }
}

// ─── Recovery ───────────────────────────────────────────────────────────────

/** Settle runs a crash left `dispatching`, from the ledger. Never re-sends a call. */
export async function recoverStaleRuns(db: Db = getDb(), limit = 20): Promise<number> {
  const stale = rowsOf<{ id: string; monitor_id: string; user_id: string; idempotency_key: string; capability_slug: string | null }>(await db.execute(sql`
    SELECT r.id, r.monitor_id, r.user_id, r.idempotency_key, m.capability_slug
    FROM monitor_runs r JOIN monitors m ON m.id = r.monitor_id
    WHERE r.state = 'dispatching' AND r.created_at < now() - make_interval(secs => ${STALE_RUN_SECONDS})
    ORDER BY r.created_at
    LIMIT ${limit}
  `));
  let settled = 0;
  for (const r of stale) {
    const [txn] = await db
      .select({ id: transactions.id, status: transactions.status, priceCents: transactions.priceCents, output: transactions.output })
      .from(transactions)
      .where(and(eq(transactions.userId, r.user_id), eq(transactions.idempotencyKey, r.idempotency_key)))
      .limit(1);
    if (txn?.status === "executing") continue; // the reservation reconciler will settle it
    const run = { runId: r.id, monitorId: r.monitor_id, capabilitySlug: r.capability_slug ?? "" };
    const d: RunDisposition = !txn
      ? { state: "skipped", outcome: "abandoned", billedCents: 0, pause: null, output: null, transactionId: null }
      : txn.status === "completed"
        ? { state: "completed", outcome: "ok_recovered", billedCents: txn.priceCents, pause: null,
            output: txn.output && typeof txn.output === "object" ? (txn.output as Record<string, unknown>) : null, transactionId: txn.id }
        : { state: "failed", outcome: "execution_failed", billedCents: 0, pause: null, output: null, transactionId: txn.id };
    await finishRun(db, run, d);
    settled++;
  }
  return settled;
}

// ─── The tick ───────────────────────────────────────────────────────────────

/** No new run starts once this much of the tick has passed. */
export const TICK_START_BUDGET_MS = 45_000;
export const MAX_RUNS_PER_TICK = 50;
/**
 * Runs per account per tick. A run is an ordinary call and shares the
 * account's per-key limit (10 a second) with its own traffic; an account with
 * many monitors due at once is spread over several ticks instead of having
 * its runs refused as rate_limited.
 */
export const MAX_RUNS_PER_USER_PER_TICK = 5;

export interface TickSummary {
  recovered: number;
  claimed: number;
  duplicates: number;
  capReached: number;
  outcomes: Record<string, number>;
  alerts: number;
}

export async function runMonitorTick(
  opts: { db?: Db; budgetMs?: number; maxRuns?: number; now?: () => number; alertFetch?: CallbackFetch } = {},
): Promise<TickSummary> {
  const db = opts.db ?? getDb();
  const now = opts.now ?? Date.now;
  const started = now();
  const budget = opts.budgetMs ?? TICK_START_BUDGET_MS;
  const maxRuns = opts.maxRuns ?? MAX_RUNS_PER_TICK;
  const summary: TickSummary = { recovered: 0, claimed: 0, duplicates: 0, capReached: 0, outcomes: {}, alerts: 0 };

  summary.recovered = await recoverStaleRuns(db);

  const perUser = new Map<string, number>();
  const full: string[] = [];
  for (let i = 0; i < maxRuns && now() - started < budget; i++) {
    const claim = await claimNextDueRun(db, full);
    if (claim.kind === "none") break;
    if (claim.kind === "duplicate") { summary.duplicates++; continue; }
    if (claim.kind === "cap_reached") { summary.capReached++; continue; }
    summary.claimed++;
    const n = (perUser.get(claim.run.userId) ?? 0) + 1;
    perUser.set(claim.run.userId, n);
    if (n >= MAX_RUNS_PER_USER_PER_TICK) full.push(claim.run.userId);
    try {
      const d = await executeClaimedRun(claim.run, db);
      summary.outcomes[d.outcome] = (summary.outcomes[d.outcome] ?? 0) + 1;
    } catch (err) {
      // finishRun failing leaves the run dispatching; recovery settles it.
      logError("monitor-run-failed", err, { monitor_id: claim.run.monitorId, run_id: claim.run.runId });
    }
  }

  try {
    summary.alerts = await deliverDueAlerts(db, { limit: 20, fetchImpl: opts.alertFetch });
  } catch (err) {
    logWarn("monitor-alerts-failed", "monitor alert delivery failed", { err: String(err) });
  }

  if (summary.recovered || summary.claimed || summary.duplicates || summary.capReached || summary.alerts) {
    log.info({ label: "monitor-tick", ...summary }, "monitor-tick");
  }
  return summary;
}
