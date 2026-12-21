/**
 * The two extra sections of the one daily morning email (docs/operations/alert-routing.md):
 * "Needs you" and "Outside data sources". Revenue comes first in the email
 * (business-summary.ts); these follow it. Empty in ALERT_EMAIL_MODE=all, where
 * the outage summary is still its own email and nothing is folded in.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { alertEmailMode } from "./alerting.js";
import { busConfig } from "./alert-bus.js";
import {
  DIGEST_WINDOW_MS, loadProbeRows, renderOutageSections, summarizeExternalOutages,
} from "./external-outage-digest.js";
import { logError } from "./log.js";

export interface NeedsYouItem { kind: "founder" | "escalated"; subject: string; at: string }
export interface HeldItem { subject: string; count: number }
export interface MorningExtras { needsYou: NeedsYouItem[]; outageHtml: string; outageCount: number; held?: HeldItem[] }

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

type Rows = Array<{ event_type: string; subject: string | null; created_at: string | Date }>;
const rowsOf = (r: unknown): Rows => (Array.isArray(r) ? r : ((r as { rows?: Rows })?.rows ?? [])) as Rows;

/** Founder-audience alerts that were delivered, and escalations, in the last 24 hours. */
export async function loadNeedsYou(now: Date, db = getDb()): Promise<NeedsYouItem[]> {
  const since = new Date(now.getTime() - DIGEST_WINDOW_MS).toISOString();
  const result = await db.execute(sql`
    SELECT event_type, details->>'subject' AS subject, created_at
    FROM health_monitor_events
    WHERE created_at >= ${since}::timestamptz
      AND ((event_type = 'alert_sent' AND details->>'audience' = 'founder' AND (details->>'sent')::boolean)
           OR event_type = 'alert_escalated')
    ORDER BY created_at DESC
    LIMIT 50`);
  const seen = new Set<string>();
  const items: NeedsYouItem[] = [];
  for (const r of rowsOf(result)) {
    const subject = r.subject ?? "(no subject)";
    const kind = r.event_type === "alert_escalated" ? "escalated" : "founder";
    const k = `${kind}:${subject}`;
    if (seen.has(k)) continue;
    seen.add(k);
    items.push({ kind, subject, at: new Date(r.created_at).toISOString() });
  }
  return items;
}

/**
 * Bus-only signals that had nowhere to go in the last 24 hours. Only meaningful
 * while the bus is not set up: with a bus, a failed post retries and is not a
 * "held" signal. One line per key, no individual emails.
 */
export async function loadHeldForBus(now: Date, db = getDb()): Promise<HeldItem[]> {
  if (busConfig() !== null) return [];
  const since = new Date(now.getTime() - DIGEST_WINDOW_MS).toISOString();
  const result = await db.execute(sql`
    SELECT details->>'subject' AS subject, count(*)::int AS n
    FROM health_monitor_events
    WHERE event_type = 'alert_sent'
      AND created_at >= ${since}::timestamptz
      AND (details->>'bus_only')::boolean IS TRUE
      AND (details->>'sent')::boolean IS NOT TRUE
    GROUP BY details->>'alert_key', details->>'subject'
    ORDER BY n DESC
    LIMIT 30`);
  const rows = (Array.isArray(result) ? result : ((result as { rows?: unknown[] })?.rows ?? [])) as Array<{ subject: string | null; n: number | string }>;
  return rows.map((r) => ({ subject: r.subject ?? "(no subject)", count: Number(r.n) }));
}

export function renderHeld(items: HeldItem[]): string {
  if (items.length === 0) return "";
  return `<h2>Held for the bus (bus not set up)</h2><p>Signals meant for sessions, last 24 hours:</p><ul>${items.map((i) => `<li>${esc(i.subject)} (${i.count} attempts)</li>`).join("")}</ul>`;
}

export function renderNeedsYou(items: NeedsYouItem[]): string {
  if (items.length === 0) return `<h2>Needs you</h2><p><strong>Nothing needs you today.</strong></p>`;
  const li = (i: NeedsYouItem) =>
    `<li>${esc(i.subject)} <em>(${i.kind === "escalated" ? "no session fixed it" : "only you can fix it"})</em></li>`;
  return `<h2>Needs you</h2><p>From the last 24 hours:</p><ul>${items.map(li).join("")}</ul>`;
}

/** Null in ALERT_EMAIL_MODE=all. A failure here never blocks the revenue email. */
export async function collectMorningExtras(now: Date): Promise<MorningExtras | null> {
  if (alertEmailMode() === "all") return null;
  let needsYou: NeedsYouItem[] = [];
  let outageHtml = "";
  let outageCount = 0;
  try {
    needsYou = await loadNeedsYou(now);
  } catch (err) {
    logError("morning-email-needs-you-failed", err);
    // Said out loud rather than shown as an empty "Nothing needs you".
    return { needsYou: [{ kind: "founder", subject: "The list of what needs you could not be read this morning", at: now.toISOString() }], outageHtml, outageCount };
  }
  try {
    const start = new Date(now.getTime() - DIGEST_WINDOW_MS);
    const summaries = summarizeExternalOutages(await loadProbeRows(start, now), start, now);
    outageCount = summaries.length;
    outageHtml = summaries.length === 0 ? "" : renderOutageSections(summaries);
  } catch (err) {
    logError("morning-email-outages-failed", err);
    // The digest has already advanced its window, so say so rather than show a false "no outages".
    outageCount = 1;
    outageHtml = "<p>The list of outside-data-source outages could not be read this morning. Check the platform status page.</p>";
  }
  let held: HeldItem[] = [];
  try {
    held = await loadHeldForBus(now);
  } catch (err) {
    logError("morning-email-held-failed", err);
  }
  return { needsYou, outageHtml, outageCount, held };
}

export function renderOutageBlock(extras: MorningExtras): string {
  if (extras.outageCount === 0) return "";
  return `<h2>Outside data sources</h2><p>Services run by other organisations that some tools read from. Strale retries and pauses its own tests until they are back.</p>${extras.outageHtml}`;
}
