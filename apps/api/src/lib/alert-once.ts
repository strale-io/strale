/**
 * Deduplicated alerting with a cooldown that survives process restarts.
 *
 * Incident 2026-08-14: the x402 settlement tripwire fired five identical
 * CRITICAL emails in ninety minutes. Its cooldown was a module-level
 * `lastAlertAt` timestamp, and every Railway redeploy reset it — so during a
 * deploy-heavy morning the cooldown was effectively absent. Repeated
 * identical pages are worse than none: they train the reader to filter the
 * alert that matters.
 *
 * The cooldown therefore lives in the database, keyed by an alert identity
 * string. `health_monitor_events` is reused as the ledger (capability_slug is
 * nullable for platform-level events) so every page is also an audit record
 * of when the platform noticed something.
 *
 * The DB check is best-effort: if it fails, the alert is still sent. A
 * duplicate page is a smaller failure than a silent one.
 */

import { sql } from "drizzle-orm";
import { getDb, type Database } from "../db/index.js";
import { sendAlert } from "./alerting.js";
import { log, logError } from "./log.js";

const EVENT_TYPE = "alert_sent";

/** A failed send is retried after this long, at most FAILED_SEND_LIMIT times per cooldown window. */
export const FAILED_SEND_RETRY_MS = 30 * 60 * 1000;
export const FAILED_SEND_LIMIT = 3;

/**
 * Should this alert key be held back? Yes when it was delivered inside the
 * cooldown window, when a send failed in the last FAILED_SEND_RETRY_MS, or
 * when FAILED_SEND_LIMIT sends have failed inside the window. Rows written
 * before 2026-12-20 have no `sent` flag and count as delivered.
 */
async function recentlyAlerted(key: string, cooldownMs: number, db: Database | undefined, signal?: AbortSignal): Promise<boolean> {
  try {
    const seconds = Math.max(1, Math.round(cooldownMs / 1000));
    const retrySeconds = Math.max(1, Math.round(Math.min(FAILED_SEND_RETRY_MS, cooldownMs) / 1000));
    const rows = (await (db ?? getDb()).execute(sql`
      SELECT
        count(*) FILTER (WHERE COALESCE((details->>'sent')::boolean, true))::int AS delivered,
        count(*) FILTER (WHERE NOT COALESCE((details->>'sent')::boolean, true)
                           AND created_at > now() - make_interval(secs => ${retrySeconds}))::int AS failed_recent,
        count(*) FILTER (WHERE NOT COALESCE((details->>'sent')::boolean, true))::int AS failed
        FROM health_monitor_events
       WHERE event_type = ${EVENT_TYPE}
         AND details->>'alert_key' = ${key}
         AND created_at > now() - make_interval(secs => ${seconds})
    `)) as unknown as Array<{ delivered: number; failed_recent: number; failed: number }>;
    const row = rows[0];
    if (!row) return false;
    return Number(row.delivered) > 0 || Number(row.failed_recent) > 0 || Number(row.failed) >= FAILED_SEND_LIMIT;
  } catch (err) {
    signal?.throwIfAborted();
    // Fail open — see the module note.
    logError("alert-once-cooldown-check-failed", err, { alert_key: key });
    return false;
  }
}

async function recordAlert(key: string, subject: string, severity: string, sent: boolean, db: Database | undefined): Promise<void> {
  try {
    await (db ?? getDb()).execute(sql`
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
      VALUES (
        ${EVENT_TYPE},
        NULL,
        0,
        ${`${sent ? "alert sent" : "alert send failed"}: ${subject}`.slice(0, 500)},
        ${JSON.stringify({ alert_key: key, severity, subject, sent })}::jsonb
      )
    `);
  } catch (err) {
    logError("alert-once-record-failed", err, { alert_key: key });
  }
}

/**
 * Send an alert at most once per cooldown window, across restarts and replicas.
 *
 * @param key - stable identity for this alert condition (not the message text,
 *   which usually carries changing numbers). Same key = same condition.
 * @returns true if an alert was sent, false if suppressed or send failed.
 */
export async function alertOnce(
  key: string,
  cooldownMs: number,
  opts: { subject: string; body: string; severity: "info" | "warning" | "critical"; db?: Database; signal?: AbortSignal },
): Promise<boolean> {
  opts.signal?.throwIfAborted();
  const db = opts.db;
  if (await recentlyAlerted(key, cooldownMs, db, opts.signal)) {
    log.info(
      { label: "alert-suppressed-cooldown", alert_key: key, severity: opts.severity },
      "alert-suppressed-cooldown",
    );
    return false;
  }

  opts.signal?.throwIfAborted();
  const sent = await sendAlert({ subject: opts.subject, body: opts.body, severity: opts.severity });
  opts.signal?.throwIfAborted();
  // Every attempt is recorded with its result. A delivered alert holds the key
  // for the whole cooldown; a failed one only for FAILED_SEND_RETRY_MS, so a
  // short email outage no longer swallows the alert for 6-24 hours, and after
  // FAILED_SEND_LIMIT failures the key waits out the window instead of
  // retrying every tick (and re-paging in a burst once email recovers).
  await recordAlert(key, opts.subject, opts.severity, sent, db);
  return sent;
}
