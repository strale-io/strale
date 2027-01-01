/** Founder revenue roadmap, week 1: private aggregate business reporting. */
import { eq, sql } from "drizzle-orm";
import { getDb, withDatabase } from "../db/index.js";
import { businessSummaryDeliveries } from "../db/schema.js";
import { discreteWeeks, growth, payerFacts, startOfIsoWeek, type DiscreteWeek } from "./metrics/commercial.js";
import { revenueCents, topSellers } from "./metrics/metrics.js";
import { collectPayerSources, type PayerSources, type PayerSourceWeek } from "./metrics/payer-sources.js";
import { externalCustomers } from "./metrics/populations.js";
import type { Window } from "./metrics/types.js";
import { collectMorningExtras, renderHeld, renderNeedsYou, renderOutageBlock, type MorningExtras } from "./morning-email.js";
import { isEmailConfigured, preparePrivateDigestEmail, sendPrivateDigestEmail, type PrivateDigestEnvelope } from "./digest-sender.js";
import { deliverToBus } from "./alert-bus.js";
import { logError, logWarn } from "./log.js";
import { registerJobSync } from "./job-coordinator.js";
import { classifyTransactionFailure, type TransactionFailureClass } from "./transaction-failure-taxonomy.js";

const DAY = 86_400_000;
const TZ = "Europe/Stockholm";

export function businessReportDay(now: Date): string | null {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  if (Number(part("hour")) < 8) return null;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export interface PeriodSummary {
  from: string;
  to: string;
  revenue_cents: number | null;
  payers: number | null;
  top_share: number | null;
  other_identified_payers_cents: number | null;
  unattributed_cents: number | null;
  repeat_payers: number | null;
  repeat_payer_revenue_cents: number | null;
  identity_status: string;
}

export interface BusinessSummary {
  report_day: string;
  daily: PeriodSummary;
  last_completed_week: PeriodSummary;
  completed_weeks: DiscreteWeek[];
  growth: ReturnType<typeof growth>;
  daily_activity: {
    settled_x402_calls: number;
    settled_x402_revenue_cents: number;
    completed_paid_calls: number;
    failed_priced_attempts: number;
    anonymous_free_calls: number;
    anonymous_free_ip_hashes: number;
  };
  top_tools: { slug: string; calls: number; cents: number }[];
  failures_7d: FailureBreakdown;
}

/** Failed attempts at priced tools over seven days, by cause. Only tool slugs
 * and failure classes leave the collector, never the error text (it can quote
 * the caller's input). */
export interface FailureBreakdown {
  from: string;
  to: string;
  completed: number;
  failed: number;
  by_class: Partial<Record<TransactionFailureClass, number>>;
  /** Most failed first, at most `FAILURE_TOOLS`. */
  tools: { slug: string; completed: number; failed: number; top_class: TransactionFailureClass; top_class_failed: number }[];
}

const FAILURE_TOOLS = 8;

/** Rows: one per (tool, status, error text) with a count; `error` is null for completed calls. */
export function summarizeFailures(
  input: { slug: string; status: string; error: string | null; n: number }[],
  window: { from: string; to: string },
): FailureBreakdown {
  const byClass: Partial<Record<TransactionFailureClass, number>> = {};
  const tools = new Map<string, { completed: number; failed: number; classes: Map<TransactionFailureClass, number> }>();
  let completed = 0;
  let failed = 0;
  for (const r of input) {
    const n = Number(r.n);
    const tool = tools.get(r.slug) ?? { completed: 0, failed: 0, classes: new Map() };
    tools.set(r.slug, tool);
    if (r.status === "completed") {
      tool.completed += n;
      completed += n;
      continue;
    }
    const cls = classifyTransactionFailure(r.error);
    tool.failed += n;
    failed += n;
    tool.classes.set(cls, (tool.classes.get(cls) ?? 0) + n);
    byClass[cls] = (byClass[cls] ?? 0) + n;
  }
  const ranked = [...tools.entries()]
    .filter(([, t]) => t.failed > 0)
    .sort((a, b) => b[1].failed - a[1].failed || a[0].localeCompare(b[0]))
    .slice(0, FAILURE_TOOLS)
    .map(([slug, t]) => {
      const [topClass, topCount] = [...t.classes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]!;
      return { slug, completed: t.completed, failed: t.failed, top_class: topClass, top_class_failed: topCount };
    });
  return { ...window, completed, failed, by_class: byClass, tools: ranked };
}

async function summarizePeriod(window: Window): Promise<PeriodSummary> {
  const [revenue, population] = await Promise.all([revenueCents(window), payerFacts(window)]);
  const facts = population.status === "unavailable" ? null : population.value;
  const sorted = [...(facts?.payers ?? [])].sort((a, b) => b.cents - a.cents);
  const total = revenue.status === "unavailable" ? null : revenue.value;
  const identified = sorted.reduce((sum, p) => sum + p.cents, 0);
  return {
    from: window.from.toISOString(), to: window.to.toISOString(), revenue_cents: total,
    payers: facts ? sorted.length : total === 0 ? 0 : null,
    top_share: facts && population.status === "observed" && total !== null && total > 0 ? sorted[0]!.cents / total : null,
    other_identified_payers_cents: facts ? identified - (sorted[0]?.cents ?? 0) : total === 0 ? 0 : null,
    unattributed_cents: facts ? facts.unattributedCents : total,
    repeat_payers: facts ? sorted.filter((p) => p.activeDays > 1).length : total === 0 ? 0 : null,
    repeat_payer_revenue_cents: facts ? sorted.filter((p) => p.activeDays > 1).reduce((sum, p) => sum + p.cents, 0) : total === 0 ? 0 : null,
    identity_status: population.status,
  };
}

/** Same complete UTC ISO week and metric functions as commercial-brief.ts.
 * Payer keys, inputs, outputs and source-tag strings never leave this collector. */
export async function collectBusinessSummary(reportDay: string): Promise<BusinessSummary> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDay)) throw new Error("Invalid business report date");
  const end = new Date(`${reportDay}T00:00:00.000Z`);
  if (!Number.isFinite(end.getTime()) || end.toISOString().slice(0, 10) !== reportDay) throw new Error("Invalid business report date");
  const from = new Date(end.getTime() - DAY);
  const dailyWindow = { from, to: new Date(end.getTime() - 1), label: "previous complete UTC day" };
  const weekEnd = startOfIsoWeek(end);
  const weeklyWindow = { from: new Date(weekEnd.getTime() - 7 * DAY), to: new Date(weekEnd.getTime() - 1), label: "last completed UTC ISO week" };
  const failFrom = new Date(end.getTime() - 7 * DAY);
  const [daily, weekly, weeks, sellers, activity, failureRows] = await Promise.all([
    summarizePeriod(dailyWindow), summarizePeriod(weeklyWindow), discreteWeeks(6, end), topSellers(dailyWindow),
    getDb().execute(sql`
      SELECT
        COUNT(*) FILTER (WHERE t.status = 'completed' AND t.x402_settlement_id IS NOT NULL)::int AS settled_x402_calls,
        COALESCE(SUM(t.price_cents) FILTER (WHERE t.status = 'completed' AND t.x402_settlement_id IS NOT NULL), 0)::int AS settled_x402_revenue_cents,
        COUNT(*) FILTER (WHERE t.status = 'completed' AND t.price_cents > 0)::int AS completed_paid_calls,
        COUNT(*) FILTER (WHERE t.status = 'failed' AND t.price_cents > 0)::int AS failed_priced_attempts,
        COUNT(*) FILTER (WHERE t.status = 'completed' AND t.is_free_tier = true AND t.user_id IS NULL)::int AS anonymous_free_calls,
        COUNT(DISTINCT t.client_ip_hash) FILTER (WHERE t.status = 'completed' AND t.is_free_tier = true AND t.user_id IS NULL)::int AS anonymous_free_ip_hashes
      FROM transactions t
      WHERE t.created_at >= ${from.toISOString()} AND t.created_at < ${end.toISOString()}
        AND ${externalCustomers("t")}`),
    getDb().execute(sql`
      SELECT COALESCE(c.slug, t.solution_slug, 'unknown') AS slug, t.status,
        CASE WHEN t.status = 'failed' THEN t.error END AS error, COUNT(*)::int AS n
      FROM transactions t LEFT JOIN capabilities c ON c.id = t.capability_id
      WHERE t.status IN ('completed', 'failed') AND t.price_cents > 0
        AND t.created_at >= ${failFrom.toISOString()} AND t.created_at < ${end.toISOString()}
        AND ${externalCustomers("t")}
      GROUP BY 1, 2, 3`),
  ]);
  const completed = weeks.status === "unavailable" ? [] : weeks.value.filter((w) => !w.partial);
  const a = (activity as unknown as BusinessSummary["daily_activity"][])[0]!;
  return {
    report_day: reportDay, daily, last_completed_week: weekly, completed_weeks: completed,
    // Week-to-week reads cash, like the GOALS rungs (DEC-20261220-A).
    growth: growth(completed.map((w) => ({ ...w, cents: w.cashCents }))),
    daily_activity: a,
    top_tools: sellers.status === "unavailable" ? [] : sellers.value.map(({ slug, calls, cents }) => ({ slug, calls, cents })),
    failures_7d: summarizeFailures(
      failureRows as unknown as { slug: string; status: string; error: string | null; n: number }[],
      { from: failFrom.toISOString(), to: new Date(end.getTime() - 1).toISOString() },
    ),
  };
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const euro = (c: number | null) => c === null ? "Unavailable" : `€${(c / 100).toFixed(2)}`;
const count = (n: number | null) => n === null ? "Unavailable" : String(n);
const percent = (n: number | null) => n === null ? "Unavailable" : `${(n * 100).toFixed(1)}%`;
function localTime(value: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

const FAILURE_CLASS_TEXT: Record<TransactionFailureClass, string> = {
  caller_input: "the caller's input was wrong or not found",
  target_blocked: "the target site blocked automated access",
  policy_blocked: "stopped by our own access rules",
  config: "a missing key or setting on our side",
  timeout: "timed out",
  upstream: "the data source failed or was unavailable",
  own_account: "our own AI account (credit or key)",
  internal: "a defect in our code",
  unclassified: "cause not recognised yet",
};

function renderFailures(f: FailureBreakdown): string {
  const attempts = f.completed + f.failed;
  const share = (failed: number, of: number) => (of > 0 ? ` (${((failed / of) * 100).toFixed(1)}%)` : "");
  const classes = (Object.entries(f.by_class) as [TransactionFailureClass, number][])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([cls, n]) => `<li>${n}: ${escape(FAILURE_CLASS_TEXT[cls])}</li>`).join("");
  const tools = f.tools
    .map((t) => `<li>${escape(t.slug)}: ${t.failed} failed of ${t.completed + t.failed}${share(t.failed, t.completed + t.failed)}; most often ${escape(FAILURE_CLASS_TEXT[t.top_class])} (${t.top_class_failed})</li>`)
    .join("");
  return `<h2>Failed attempts at priced tools, last 7 days</h2><p>${escape(localTime(f.from))} to ${escape(localTime(f.to))}: ${f.failed} failed of ${attempts} attempts${share(f.failed, attempts)}. Failed attempts are not charged.</p>${
    f.failed > 0 ? `<p>By cause:</p><ul>${classes}</ul><p>Tools with the most failures:</p><ul>${tools}</ul>` : ""
  }<p>Causes come from the error text, which is not included here.</p>`;
}

/** The weekly "where payers come from" section. Aggregates and fixed source names only. */
export function renderPayerSources({ last, before }: PayerSources): string {
  const share = (part: number | null, of: number) => (part === null || of === 0 ? "" : ` (${((part / of) * 100).toFixed(1)}%)`);
  const th = (...cells: string[]) => `<tr>${cells.map((c) => `<th align="left">${escape(c)}</th>`).join("")}</tr>`;
  const tr = (label: string, ...cells: string[]) => `<tr><th align="left">${escape(label)}</th>${cells.map((c) => `<td>${escape(c)}</td>`).join("")}</tr>`;
  const line = (label: string, value: (w: PayerSourceWeek) => string) => tr(label, value(last), value(before));
  const head = (w: PayerSourceWeek) => `Week of ${w.from.slice(0, 10)}`;
  // Rows of either week, in the last week's order.
  const names = <T extends { source: string }>(a: T[], b: T[]) => [...new Set([...a, ...b].map((r) => r.source))];
  const payers = (r: { payers: number; new_payers: number | null } | undefined) =>
    !r ? "0" : `${r.payers}${r.new_payers === null ? "" : ` (${r.new_payers} new)`}`;
  const sources = names(last.sources, before.sources).map((name) => {
    const [a, b] = [last, before].map((w) => w.sources.find((r) => r.source === name));
    return tr(name, payers(a), euro(a?.cents ?? 0), payers(b), euro(b?.cents ?? 0));
  }).join("");
  const signups = names(last.signup_sources, before.signup_sources).map((name) => {
    const [a, b] = [last, before].map((w) => w.signup_sources.find((r) => r.source === name));
    return tr(name, ...[a, b].flatMap((r) => [count(r?.signups ?? 0), count(r?.payers ?? 0), euro(r?.cents ?? 0)]));
  }).join("");
  const firstCall = (w: PayerSourceWeek) => {
    const tooNew = w.signups - w.signups_judged;
    return `${w.signups_called} of ${w.signups_judged}${share(w.signups_called, w.signups_judged)}${tooNew > 0 ? `; ${tooNew} too new to count` : ""}`;
  };
  return `<h2>Where paying buyers come from, by week</h2><p>Last full week: ${escape(localTime(last.from))} to ${escape(localTime(last.to))} (Stockholm time; UTC accounting boundary). Money here is cash: x402 payments, and the part of wallet calls that top-ups paid for.</p><table>${
    th("", head(last), head(before)) +
    line("Revenue in cash", (w) => euro(w.cash_cents)) +
    line("Revenue without the largest payer", (w) => euro(w.cash_without_top_cents)) +
    line("Largest payer's share", (w) => (w.top_share === null ? "None" : percent(w.top_share))) +
    line("Paying buyers", (w) => count(w.payers)) +
    line("New (never paid before)", (w) => count(w.new_payers)) +
    line("Repeat (also paid in an earlier week)", (w) => count(w.returning_payers)) +
    line("Revenue from repeat buyers", (w) => euro(w.returning_cents) + share(w.returning_cents, w.cash_cents)) +
    line("Revenue no buyer could be tied to", (w) => euro(w.unattributed_cents)) +
    line("Billed, including given credit", (w) => euro(w.billed_cents)) +
    line("Sign-ups", (w) => count(w.signups)) +
    line("Sign-ups with a completed call within 24 hours", firstCall) +
    line("Paid attempts that failed on our side", (w) => `${w.failed_our_side} of ${w.attempts}${share(w.failed_our_side, w.attempts)}`) +
    line("Paid attempts that failed, cause not recognised", (w) => `${w.failed_unclassified} of ${w.attempts}${share(w.failed_unclassified, w.attempts)}`)
  }</table><h3>Buyers and revenue by source</h3>${sources ? `<table>${
    th("Source", "Buyers", "Revenue", "Buyers, week before", "Revenue, week before") + sources
  }</table>` : "<p>No cash revenue in either week.</p>"}<p>A buyer who used two sources is counted in both rows; the revenue rows add up to the total. "Our side" includes data sources that failed or timed out. A name after "Direct API" is the mark on the address the call used, or else where the account signed up. "Unknown" and "not recorded" mean we got nothing we recognise; "other tag" is a mark that is not one of ours.</p><h3>Accounts by sign-up source</h3>${signups ? `<table>${
    th("Sign-up source", "Sign-ups", "Buyers", "Revenue", "Sign-ups, week before", "Buyers, week before", "Revenue, week before") + signups
  }</table><p>Buyers and revenue here are accounts that paid in the week, whenever they signed up. Wallets paying over x402 have no account and are not in this table.</p>` : "<p>No sign-ups or paying accounts in either week.</p>"}`;
}

export function renderBusinessSummary(
  summary: BusinessSummary, extras: MorningExtras | null = null,
  /** Given once a week; "failed" when it was due and could not be made. */
  sources: PayerSources | "failed" | null = null,
): { subject: string; html: string } {
  const row = (label: string, value: string) => `<tr><th align="left">${escape(label)}</th><td>${escape(value)}</td></tr>`;
  const period = (title: string, p: PeriodSummary, repeats: boolean) => `<h2>${title}</h2><p>${escape(localTime(p.from))} to ${escape(localTime(p.to))} (Stockholm time; UTC accounting boundary).</p><table>${
    row("Revenue from completed calls", euro(p.revenue_cents)) + row("Distinct paying identities", count(p.payers)) +
    row("Largest payer's revenue share", percent(p.top_share)) + row("Revenue from other identified payers", euro(p.other_identified_payers_cents)) +
    row("Revenue without a payer identity", euro(p.unattributed_cents)) +
    (repeats ? row("Payers active on more than one day", count(p.repeat_payers)) + row("Revenue from those repeat payers", euro(p.repeat_payer_revenue_cents)) : "")
  }</table><p>Identity measurement: ${escape(p.identity_status)}. A wallet or account is not necessarily one person.</p>`;
  const a = summary.daily_activity;
  const [latest, prior] = summary.completed_weeks;
  // Weeks compare cash (DEC-20261220-A). Billed usage also includes calls
  // paid for with the top-up bonus, welcome or operator credit; show it
  // whenever it differs.
  const billedNote = (w: DiscreteWeek) => (w.cashCents === w.cents ? "" : ` (${euro(w.cents)} billed, including given credit: bonus, welcome or operator)`);
  const trend = summary.growth.kind === "not_comparable" || !latest || !prior
    ? "Fewer than two complete weeks are available; no week-to-week comparison."
    : `Completed week starting ${latest.startsOn}: ${euro(latest.cashCents)} paid in cash${billedNote(latest)}, compared with ${euro(prior.cashCents)} in cash${billedNote(prior)} for the week starting ${prior.startsOn}. ` +
      (summary.growth.kind === "flat" ? "Cash revenue was unchanged." : `Cash revenue ${summary.growth.kind === "rising" ? "increased" : "decreased"} compared with the prior completed week.`);
  return {
    subject: `Strale business summary — ${summary.report_day}: ${euro(summary.daily.revenue_cents)}` +
      (extras && extras.needsYou.length > 0 ? ` — ${extras.needsYou.length} need${extras.needsYou.length === 1 ? "s" : ""} you` : ""),
    html: `<main><h1>Strale daily business summary</h1>${period("Previous complete day", summary.daily, false)}${period("Last completed week", summary.last_completed_week, true)}<p>${escape(trend)} The current partial week is excluded.</p>${
      sources === "failed" ? "<h2>Where paying buyers come from, by week</h2><p>This week's table could not be made today. It is tried again tomorrow.</p>" : sources ? renderPayerSources(sources) : ""
    }${extras ? renderNeedsYou(extras.needsYou) : ""}<h2>Previous day's activity</h2><table>${
      row("Completed paid calls", String(a.completed_paid_calls)) + row("Failed attempts at a priced tool", String(a.failed_priced_attempts)) +
      row("Completed calls with x402 settlement", String(a.settled_x402_calls)) + row("Revenue on those x402 calls", euro(a.settled_x402_revenue_cents)) +
      row("Completed anonymous free calls", String(a.anonymous_free_calls)) + row("Distinct anonymous free IP hashes", String(a.anonymous_free_ip_hashes))
    }</table><p>Failed priced attempts are not charges and may include caller-input errors. Free IP hashes are not people; shared networks and missing hashes limit this count. Internal accounts and health probes are excluded.</p><h2>Top tools by daily revenue</h2><ul>${summary.top_tools.map((t) => `<li>${escape(t.slug)}: ${euro(t.cents)}, ${t.calls} paid calls</li>`).join("") || "<li>No recorded paid tool sales.</li>"}</ul>${renderFailures(summary.failures_7d)}${extras ? renderOutageBlock(extras) + renderHeld(extras.held ?? []) : ""}<p>Revenue is completed-call revenue in EUR, not deposits, profit or a currency conversion. No customer identities or tool inputs appear in this summary.</p></main>`,
  };
}

/** Redact anything address-shaped. The summary is aggregates only; the bus repository is private, and this is a second lock so no address-shaped text ever leaves the private DB row. */
export function scrubForBus(text: string): string {
  return text
    .replace(/[^\s<>()"']+@[^\s<>()"']+/g, "[redacted]")
    .replace(/\b0x[0-9a-fA-F]{6,}\b/g, "[redacted]");
}

/** Plain-text daily summary for the agent bus. Aggregates only: no payer, wallet, address or tool input. */
export function renderBusinessSummaryText(summary: BusinessSummary, reportDay: string): { subject: string; body: string } {
  const period = (title: string, p: PeriodSummary, repeats: boolean) => [
    `${title} (${localTime(p.from)} to ${localTime(p.to)}, Stockholm time)`,
    `- Revenue from completed calls: ${euro(p.revenue_cents)}`,
    `- Distinct paying identities: ${count(p.payers)}`,
    `- Largest payer's revenue share: ${percent(p.top_share)}`,
    ...(repeats ? [`- Payers active on more than one day: ${count(p.repeat_payers)}`] : []),
  ].join("\n");
  const f = summary.failures_7d;
  const attempts = f.completed + f.failed;
  const classes = (Object.entries(f.by_class) as [TransactionFailureClass, number][])
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([cls, n]) => `- ${n}: ${FAILURE_CLASS_TEXT[cls]}`);
  const tools = f.tools.map((t) => `- ${t.slug}: ${t.failed} failed of ${t.completed + t.failed}; most often ${FAILURE_CLASS_TEXT[t.top_class]} (${t.top_class_failed})`);
  const body = [
    `Daily business summary ${reportDay}`,
    "",
    period("Previous complete day", summary.daily, false),
    "",
    period("Last completed week", summary.last_completed_week, true),
    "",
    `Top tools by daily revenue:`,
    ...(summary.top_tools.length ? summary.top_tools.map((t) => `- ${t.slug}: ${euro(t.cents)}, ${t.calls} paid calls`) : ["- No recorded paid tool sales."]),
    "",
    `Failed attempts at priced tools, last 7 days: ${f.failed} failed of ${attempts}. Failed attempts are not charged.`,
    ...(f.failed > 0 ? ["By cause:", ...classes, "Tools with the most failures:", ...tools] : []),
    "",
    "Aggregates only. Revenue is completed-call revenue in EUR, not deposits or profit.",
  ].join("\n");
  return { subject: `Business summary ${reportDay}`, body: scrubForBus(body) };
}

type PreparedPayload = { message: PrivateDigestEnvelope; prepared_at: string; bus_text?: { subject: string; body: string }; bus_posted_at?: string; weekly_sources?: boolean };

/**
 * The payer-source table, in the first summary of each ISO week that is
 * actually delivered (a Monday that failed moves it to Tuesday). It goes in the
 * private email only, not in the text for the agent bus.
 */
async function weeklySources(day: string, now: Date): Promise<PayerSources | "failed" | null> {
  const weekEnd = startOfIsoWeek(new Date(`${day}T00:00:00.000Z`));
  const sent = await getDb().execute(sql`
    SELECT 1 FROM business_summary_deliveries
    WHERE report_day >= ${weekEnd.toISOString().slice(0, 10)}::date AND report_day < ${day}::date
      AND sent_at IS NOT NULL AND payload->>'weekly_sources' = 'true' LIMIT 1`);
  if ((sent as unknown as unknown[]).length > 0) return null;
  try {
    // A savepoint: a failure here must not cost the day's email.
    return await getDb().transaction((db) => withDatabase(db, () => collectPayerSources(weekEnd, now)));
  } catch (err) {
    logError("business-summary-payer-sources-failed", err);
    return "failed";
  }
}

/** Persist the immutable email before delivery. Retrying after a provider
 * success and DB failure must use the identical body and idempotency key. */
async function preparedEmail(day: string, now: Date): Promise<{ payload: PreparedPayload; sent: boolean }> {
  return getDb().transaction(async (db) => {
    // Short transaction only; never holds a transaction across email delivery.
    await db.execute(sql`SELECT pg_advisory_xact_lock(19661110)`);
    const existing = await db.execute(sql`
      SELECT payload, sent_at FROM business_summary_deliveries WHERE report_day = ${day}::date`);
    const prepared = (existing as unknown as { payload: PreparedPayload; sent_at: string | null }[])[0];
    if (prepared) return { payload: prepared.payload, sent: Boolean(prepared.sent_at) };
    const summary = await withDatabase(db, () => collectBusinessSummary(day));
    const sources = await withDatabase(db, () => weeklySources(day, now));
    const rendered = renderBusinessSummary(summary, await collectMorningExtras(now), sources);
    const email: PreparedPayload = {
      ...(sources && sources !== "failed" ? { weekly_sources: true } : {}),
      message: preparePrivateDigestEmail(rendered.html, rendered.subject), prepared_at: now.toISOString(), bus_text: renderBusinessSummaryText(summary, day),
    };
    await db.insert(businessSummaryDeliveries).values({ reportDay: day, payload: email });
    return { payload: email, sent: false };
  });
}

/** Once per report day: the first tick whose post the bus accepts records bus_posted_at; later ticks skip. */
async function postSummaryToBus(day: string, payload: PreparedPayload): Promise<void> {
  try {
    if (payload.bus_posted_at || !payload.bus_text) return;
    const ok = await deliverToBus({ subject: payload.bus_text.subject, body: payload.bus_text.body, severity: "info" });
    if (!ok) return;
    await getDb().execute(sql`
      UPDATE business_summary_deliveries
      SET payload = jsonb_set(payload, '{bus_posted_at}', to_jsonb(${new Date().toISOString()}::text))
      WHERE report_day = ${day}::date AND payload->>'bus_posted_at' IS NULL`);
  } catch (err) {
    logWarn("business-summary-bus-failed", `business summary bus post bookkeeping failed: ${(err as Error).message}`);
  }
}

export async function sendBusinessSummary(now = new Date()): Promise<{ outcome: "completed" | "not_due" | "already_sent" }> {
  const day = businessReportDay(now);
  if (!day) return { outcome: "not_due" };
  // Financial reports must have an explicitly configured private recipient.
  if (!isEmailConfigured() || !process.env.HEALTH_DIGEST_EMAIL) throw new Error("Business summary email is not configured");
  const prepared = await preparedEmail(day, now);
  // Posted to the agent bus once per report day, whatever the email does. It can
  // never throw, block or alter the email, and the row records that it was posted.
  await postSummaryToBus(day, prepared.payload);
  if (prepared.sent) return { outcome: "already_sent" };
  const email = prepared.payload;
  if (now.getTime() - new Date(email.prepared_at).getTime() >= DAY) throw new Error("Business summary delivery needs reconciliation");
  await sendPrivateDigestEmail(email.message, `strale-business-summary-${day}`);
  // Dedicated private table: health_monitor_events is publicly readable.
  // Propagate a receipt-write failure so the coordinator retries the same email.
  // Commit acceptance and its original success timestamp atomically. A later
  // coordinator failure must not leave a delivered report without a heartbeat.
  const acceptedAt = new Date();
  await getDb().transaction(async (db) => {
    await db.update(businessSummaryDeliveries).set({ sentAt: acceptedAt }).where(eq(businessSummaryDeliveries.reportDay, day));
    await db.execute(sql`
      INSERT INTO job_schedule (job_name, interval_ms, next_run_at, last_finished_at, last_outcome)
      VALUES ('heartbeat:business-summary', ${DAY}, now(), ${acceptedAt.toISOString()}::timestamptz, 'ok')
      ON CONFLICT (job_name) DO UPDATE SET
        last_finished_at = GREATEST(job_schedule.last_finished_at, EXCLUDED.last_finished_at), last_outcome = 'ok'`);
  });
  return { outcome: "completed" };
}

export function startBusinessSummary(): void {
  registerJobSync({ name: "business-summary", intervalMs: 60 * 60 * 1000, startupDelayMs: 60_000, handler: () => sendBusinessSummary() });
}
