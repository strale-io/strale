/**
 * Monitor alerts: a signed webhook when a watched field changes or a monitor
 * pauses. Reuses the job-callback plumbing (lib/jobs/callbacks.ts): the same
 * per-account signing secret (GET /v1/jobs/webhook-secret), the same
 * `Strale-Signature: t=…,v1=…` scheme, the same SSRF-checked fetch with no
 * redirects, and the same bounded retry schedule. No new vendor.
 *
 * Like job callbacks, the body carries no tool output and no watched values,
 * only ids, the event, the names of the fields that changed and a URL to read
 * the run. The receiver authenticates to read anything more.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../../db/index.js";
import { safeFetch } from "../safe-fetch.js";
import { logWarn } from "../log.js";
import { monitorOwnerScope } from "./scope.js";
import {
  DELIVERY_TIMEOUT_MS,
  MAX_ATTEMPTS,
  RETRY_DELAYS_SECONDS,
  signCallback,
  webhookSecretFor,
  type CallbackFetch,
} from "../jobs/callbacks.js";

type Db = ReturnType<typeof getDb>;

/** A claimed alert comes back after this lease if the process dies mid-send. */
const CLAIM_LEASE_SECONDS = 300;

function rowsOf<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : (result as { rows?: T[] })?.rows ?? []) as T[];
}

interface ClaimedAlert {
  run_id: string;
  monitor_id: string;
  user_id: string;
  url: string;
  attempts: number;
  event: string;
  capability_slug: string;
  scheduled_for: string;
  outcome: string | null;
  changed_fields: string[] | null;
  pause_reason: string | null;
}

export function alertBody(a: ClaimedAlert): string {
  return JSON.stringify({
    event: a.event,
    monitor_id: a.monitor_id,
    run_id: a.run_id,
    capability_slug: a.capability_slug,
    scheduled_for: a.scheduled_for,
    changed_fields: a.event === "monitor.changed" ? a.changed_fields ?? [] : [],
    pause_reason: a.event === "monitor.paused" ? a.pause_reason : null,
    poll_url: `/v1/monitors/${a.monitor_id}/runs`,
  });
}

const defaultFetch: CallbackFetch = (url, init) =>
  safeFetch(url, { ...init, maxRedirects: 0, returnOnRedirectCap: true, timeoutMs: DELIVERY_TIMEOUT_MS });

/**
 * An alert not sent within a day of its run is dropped. The retries end after
 * about seven hours, so this only happens when the sender was not running for
 * the alert's owner (the switch was off, a long outage), and news that old
 * would read as a change that just happened. The run stays in the history.
 *
 * Except the alert of a pause that still lasts: it is still true, and without
 * it the owner never hears that monitoring stopped. It is sent on the normal
 * retry schedule and is no longer exempt once its attempts are used up, so a
 * sender that dies during the last one does not try for ever.
 */
export const ALERT_MAX_AGE_SECONDS = 24 * 3_600;

/**
 * Measured from the end of the run, not from its slot: after a pause in the
 * scheduler a new run fills an old slot. An alert another sender holds under
 * its lease has a future next attempt and is left alone. The runner ends the
 * run and pauses the monitor in one transaction, so the two times are equal
 * for that pause and for no later one.
 */
async function expireOldAlerts(db: Db): Promise<void> {
  const expired = rowsOf<{ id: string }>(await db.execute(sql`
    UPDATE monitor_runs r SET alert_state = 'expired', alert_next_attempt_at = NULL
    WHERE r.alert_state = 'pending' AND r.alert_next_attempt_at <= now()
      AND COALESCE(r.finished_at, r.created_at) < now() - make_interval(secs => ${ALERT_MAX_AGE_SECONDS})
      AND NOT EXISTS (
        SELECT 1 FROM monitors m
        WHERE m.id = r.monitor_id AND r.alert_event = 'monitor.paused' AND r.alert_attempts < ${MAX_ATTEMPTS}
          AND m.status = 'paused' AND m.paused_at = r.finished_at
      )
      ${monitorOwnerScope(sql`r.user_id`)}
    RETURNING r.id
  `));
  if (expired.length) logWarn("monitor-alerts-expired", "monitor alerts dropped unsent: too old", { count: expired.length });
}

/** No new alert is sent once this much of the alert phase has passed. */
export const ALERT_BUDGET_MS = 20_000;

export interface DeliverOptions {
  limit?: number;
  fetchImpl?: CallbackFetch;
  /** Alerts not reached stay pending for the next tick. One send can add DELIVERY_TIMEOUT_MS. */
  budgetMs?: number;
  now?: () => number;
}

/**
 * Send due alerts, one at a time: each is claimed right before its send, so
 * the claim's checks (alert still pending, monitor not deleted, webhook URL
 * set) are read at send time, and an account closed or a monitor deleted
 * while an earlier alert was being sent is not called. The one gap left is
 * between the claim's commit and the HTTP request itself; closing it would
 * mean holding the row lock across a call to the customer's endpoint (up to
 * DELIVERY_TIMEOUT_MS), which this does not do. Every settle is guarded on
 * `alert_state = 'pending'`, so a cancel that lands during a send stays
 * cancelled, and on the claim's own `alert_attempts`, so a stalled sender
 * whose lease ran out cannot overwrite the result of a newer claim.
 */
export async function deliverDueAlerts(db: Db = getDb(), opts: DeliverOptions = {}): Promise<number> {
  const limit = opts.limit ?? 20;
  const fetchImpl = opts.fetchImpl ?? defaultFetch;
  const budget = opts.budgetMs ?? ALERT_BUDGET_MS;
  const now = opts.now ?? Date.now;
  const started = now();
  let attempted = 0;

  await expireOldAlerts(db);
  while (attempted < limit && now() - started < budget) {
    // Picked in a CTE, which runs once. As a subquery in FROM it can run again for
    // every row of the join, and each run skips the row already updated and takes the next.
    const [a] = rowsOf<ClaimedAlert>(await db.execute(sql`
      WITH due AS MATERIALIZED (
        SELECT r2.id, m.webhook_url, m.capability_slug, m.pause_reason
        FROM monitor_runs r2 JOIN monitors m ON m.id = r2.monitor_id
        WHERE r2.alert_state = 'pending' AND r2.alert_next_attempt_at <= now()
          AND m.status <> 'deleted' AND m.webhook_url IS NOT NULL ${monitorOwnerScope(sql`m.user_id`)}
        ORDER BY r2.alert_next_attempt_at
        LIMIT 1
        FOR UPDATE OF r2 SKIP LOCKED
      )
      UPDATE monitor_runs r
      SET alert_attempts = r.alert_attempts + 1,
          alert_next_attempt_at = now() + make_interval(secs => ${CLAIM_LEASE_SECONDS})
      FROM due
      WHERE r.id = due.id
      RETURNING r.id AS run_id, r.monitor_id, r.user_id, due.webhook_url AS url, r.alert_attempts AS attempts,
                r.alert_event AS event, due.capability_slug, due.pause_reason,
                to_char(r.scheduled_for AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS scheduled_for,
                r.outcome, r.changed_fields
    `));
    if (!a) break;
    attempted++;

    const body = alertBody(a);
    const t = Math.floor(Date.now() / 1000);
    let statusCode: number | null = null;
    let error: string | null = null;
    try {
      const res = await fetchImpl(a.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Strale-Webhooks/1",
          "Strale-Event-Id": a.run_id,
          "Strale-Signature": signCallback(webhookSecretFor(a.user_id), t, body),
        },
        body,
      });
      statusCode = res.status;
      await res.body?.cancel().catch(() => undefined);
      if (res.status < 200 || res.status >= 300) error = `HTTP ${res.status}`;
    } catch (err) {
      error = err instanceof Error ? err.message.slice(0, 300) : "delivery failed";
    }

    if (!error) {
      await db.execute(sql`
        UPDATE monitor_runs SET alert_state = 'delivered', alert_next_attempt_at = NULL,
          alert_last_status_code = ${statusCode}, alert_last_error = NULL
        WHERE id = ${a.run_id} AND alert_state = 'pending' AND alert_attempts = ${a.attempts}
      `);
    } else if (a.attempts >= MAX_ATTEMPTS) {
      await db.execute(sql`
        UPDATE monitor_runs SET alert_state = 'failed', alert_next_attempt_at = NULL,
          alert_last_status_code = ${statusCode}, alert_last_error = ${error}
        WHERE id = ${a.run_id} AND alert_state = 'pending' AND alert_attempts = ${a.attempts}
      `);
      logWarn("monitor-alert-gave-up", "monitor alert not delivered after the last attempt", {
        monitor_id: a.monitor_id, run_id: a.run_id, last_status_code: statusCode,
      });
    } else {
      const delay = RETRY_DELAYS_SECONDS[Math.min(a.attempts, RETRY_DELAYS_SECONDS.length) - 1];
      await db.execute(sql`
        UPDATE monitor_runs SET alert_next_attempt_at = now() + make_interval(secs => ${delay}),
          alert_last_status_code = ${statusCode}, alert_last_error = ${error}
        WHERE id = ${a.run_id} AND alert_state = 'pending' AND alert_attempts = ${a.attempts}
      `);
    }
  }
  return attempted;
}
