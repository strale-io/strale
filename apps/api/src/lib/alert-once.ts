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
import { sendAlertDetailed, sendEscalationEmail, type AlertAudience, type AlertDelivery } from "./alerting.js";
import { log, logError } from "./log.js";

const EVENT_TYPE = "alert_sent";
const ESCALATED_EVENT_TYPE = "alert_escalated";

/** An alert still firing this long after its first bus delivery gets one email to Petter. */
export const ESCALATE_AFTER_MS = 4 * 60 * 60 * 1000;
/** Two firings further apart than max(2 x cooldown, this) are separate episodes. */
const MIN_EPISODE_GAP_MS = 8 * 60 * 60 * 1000;

/** A failed send is retried after this long, at most FAILED_SEND_LIMIT times per cooldown window. */
export const FAILED_SEND_RETRY_MS = 30 * 60 * 1000;
export const FAILED_SEND_LIMIT = 3;

/**
 * Should this alert key be held back? Yes when it was delivered inside the
 * cooldown window, when a send failed in the last FAILED_SEND_RETRY_MS, or
 * when FAILED_SEND_LIMIT sends have failed inside the window. Rows written
 * before 2026-12-20 have no `sent` flag and count as delivered.
 */
async function recentlyAlerted(key: string, cooldownMs: number, db: Database | undefined, signal?: AbortSignal, retryForever = false): Promise<boolean> {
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
    return Number(row.delivered) > 0 || Number(row.failed_recent) > 0 || (!retryForever && Number(row.failed) >= FAILED_SEND_LIMIT);
  } catch (err) {
    signal?.throwIfAborted();
    // Fail open — see the module note.
    logError("alert-once-cooldown-check-failed", err, { alert_key: key });
    return false;
  }
}

async function recordAlert(
  key: string,
  subject: string,
  severity: string,
  sent: boolean,
  db: Database | undefined,
  channel: AlertDelivery["channel"] = "email",
  audience: AlertAudience = "agent",
  busOnly = false,
): Promise<void> {
  try {
    await (db ?? getDb()).execute(sql`
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
      VALUES (
        ${EVENT_TYPE},
        NULL,
        0,
        ${`${sent ? "alert sent" : "alert send failed"}: ${subject}`.slice(0, 500)},
        ${JSON.stringify({ alert_key: key, severity, subject, sent, channel, audience, ...(busOnly ? { bus_only: true } : {}) })}::jsonb
      )
    `);
  } catch (err) {
    logError("alert-once-record-failed", err, { alert_key: key });
  }
}

/**
 * Since when has this key been firing, if it has been firing long enough to
 * need Petter? Null when it has not, when it was never delivered to the bus
 * (rows written before 2026-12-21 carry no channel and do not count), or when
 * this episode was already escalated.
 *
 * An episode is a run of delivered firings of the key, each within
 * max(2 x cooldown, 8h) of the next. It starts at the oldest bus delivery in
 * that run. The ledger is the only state: no new table.
 */
export async function findEscalationSince(
  key: string,
  cooldownMs: number,
  db: Database | undefined,
  nowMs: number = Date.now(),
): Promise<Date | null> {
  try {
    // The latest escalation is read on its own, with no row limit, so a busy
    // key cannot push it out of view and re-escalate.
    const esc = (await (db ?? getDb()).execute(sql`
      SELECT max(created_at) AS at FROM health_monitor_events
       WHERE event_type = ${ESCALATED_EVENT_TYPE} AND details->>'alert_key' = ${key}
    `)) as unknown as Array<{ at: Date | string | null }>;
    const escalatedAt = esc[0]?.at ? new Date(esc[0].at).getTime() : null;
    const rows = (await (db ?? getDb()).execute(sql`
      SELECT created_at, details->>'channel' AS channel,
             COALESCE((details->>'sent')::boolean, true) AS sent
        FROM health_monitor_events
       WHERE event_type = ${EVENT_TYPE}
         AND details->>'alert_key' = ${key}
         AND created_at > ${new Date(escalatedAt ?? nowMs - 14 * 24 * 3_600_000).toISOString()}::timestamptz
       ORDER BY created_at DESC
       LIMIT 5000
    `)) as unknown as Array<{ created_at: Date | string; channel: string | null; sent: boolean }>;
    const gapMs = Math.max(2 * cooldownMs, MIN_EPISODE_GAP_MS);
    let newer = nowMs;
    let firstBus: number | null = null;
    let brokeOnGap = false;
    for (const r of rows) {
      const at = new Date(r.created_at).getTime();
      if (newer - at > gapMs) { brokeOnGap = true; break; } // a quiet spell ends the episode
      newer = at;
      if (r.sent && r.channel === "bus") firstBus = at;
    }
    // The run of firings reaches back to an escalation: Petter was already told.
    if (escalatedAt !== null && !brokeOnGap && newer - escalatedAt <= gapMs) return null;
    if (firstBus === null || nowMs - firstBus < ESCALATE_AFTER_MS) return null;
    return new Date(firstBus);
  } catch (err) {
    // Fail quiet: a missed escalation is a smaller failure than an email storm,
    // and the alert itself was already delivered to the bus.
    logError("alert-once-escalation-check-failed", err, { alert_key: key });
    return null;
  }
}

function stockholm(d: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm", dateStyle: "short", timeStyle: "short" }).format(d);
}

/** One "[Strale NEEDS YOU]" email for a key that has stayed open, recorded so it is never sent twice per episode. */
async function escalate(
  key: string,
  since: Date,
  opts: { subject: string; body: string },
  db: Database | undefined,
): Promise<void> {
  const hours = Math.floor((Date.now() - since.getTime()) / 3_600_000);
  const body =
    `This has been going on since ${stockholm(since)} (Stockholm time), about ${hours} hours. ` +
    `It was posted to the agent bus when it started and is still firing, so no session has fixed it.\n\n` +
    `What is wrong: ${opts.subject}\n\n${opts.body}`;
  const emailed = await sendEscalationEmail({ subject: opts.subject, body });
  if (!emailed) return; // not recorded, so the next firing tries again
  try {
    await (db ?? getDb()).execute(sql`
      INSERT INTO health_monitor_events (event_type, capability_slug, tier, action_taken, details)
      VALUES (${ESCALATED_EVENT_TYPE}, NULL, 0, ${`alert escalated to the founder: ${opts.subject}`.slice(0, 500)},
              ${JSON.stringify({ alert_key: key, subject: opts.subject, since: since.toISOString() })}::jsonb)
    `);
  } catch (err) {
    logError("alert-once-escalation-record-failed", err, { alert_key: key });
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
  opts: {
    subject: string;
    body: string;
    severity: "info" | "warning" | "critical";
    /** See sendAlert. "founder" alerts go straight to email and never escalate. */
    audience?: AlertAudience;
    /** Signal for sessions only: never emailed, never escalated. See sendAlert. */
    busOnly?: boolean;
    db?: Database;
    signal?: AbortSignal;
  },
): Promise<boolean> {
  opts.signal?.throwIfAborted();
  const db = opts.db;
  // A bus-only signal costs nothing to retry (no email), and it must not be
  // dropped because the bus was down for a while, so it keeps retrying every
  // FAILED_SEND_RETRY_MS instead of stopping at FAILED_SEND_LIMIT.
  if (await recentlyAlerted(key, cooldownMs, db, opts.signal, opts.busOnly === true)) {
    log.info(
      { label: "alert-suppressed-cooldown", alert_key: key, severity: opts.severity },
      "alert-suppressed-cooldown",
    );
    return false;
  }

  opts.signal?.throwIfAborted();
  const delivery = await sendAlertDetailed({
    subject: opts.subject,
    body: opts.body,
    severity: opts.severity,
    audience: opts.audience,
    busOnly: opts.busOnly,
  });
  const sent = delivery.delivered;
  opts.signal?.throwIfAborted();
  // Looked up only for a firing that went to the bus only, and before this
  // firing is recorded, so "first bus delivery" is an earlier row.
  const escalationSince =
    delivery.channel === "bus" && !delivery.emailed &&
    opts.severity !== "info" && opts.audience !== "founder" && !opts.busOnly
      ? await findEscalationSince(key, cooldownMs, db)
      : null;
  // Every attempt is recorded with its result. A delivered alert holds the key
  // for the whole cooldown; a failed one only for FAILED_SEND_RETRY_MS, so a
  // short email outage no longer swallows the alert for 6-24 hours, and after
  // FAILED_SEND_LIMIT failures the key waits out the window instead of
  // retrying every tick (and re-paging in a burst once email recovers).
  await recordAlert(key, opts.subject, opts.severity, sent, db, delivery.channel, opts.audience ?? "agent", opts.busOnly === true);
  // Only when this firing went to the bus: a firing that fell back to email
  // already reached Petter.
  if (escalationSince) {
    await escalate(key, escalationSince, opts, db);
  }
  return sent;
}
