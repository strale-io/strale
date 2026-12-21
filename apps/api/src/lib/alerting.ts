/**
 * Shared email alerting via Resend.
 *
 * Cert-audit C12: alerts fan out to a comma-separated list from
 * ALERT_RECIPIENTS so a downed inbox doesn't lose every page. Default
 * stays at petter@strale.io for parity with the prior single-inbox
 * behaviour. Production should set ALERT_RECIPIENTS to at least two
 * independent endpoints (e.g. primary email + secondary email +
 * dedicated PagerDuty / Better Stack incident webhook address).
 *
 * Cert-audit C11: a startup check (assertAlertingConfigured) lets
 * index.ts fail-loud when production lacks the Better Stack log sink
 * AND the alerting backend, so we don't silently route critical pages
 * into stdout-only.
 */

import { Resend } from "resend";
import { log, logError, logWarn } from "./log.js";
import { deliverToBus, deliverToBusInBackground } from "./alert-bus.js";

let _resend: Resend | null = null;

function getResend(): Resend | null {
  if (!_resend) {
    const key = process.env.RESEND_API_KEY;
    if (!key) return null;
    _resend = new Resend(key);
  }
  return _resend;
}

const DEFAULT_RECIPIENTS = ["petter@strale.io"];

function getRecipients(): string[] {
  const raw = process.env.ALERT_RECIPIENTS;
  if (!raw || !raw.trim()) return DEFAULT_RECIPIENTS;
  const parsed = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && /@/.test(s));
  return parsed.length > 0 ? parsed : DEFAULT_RECIPIENTS;
}

/**
 * Cert-audit C11: production fail-loud when neither logging-sink nor
 * email-alerting is wired. Called from index.ts at boot. Doesn't throw —
 * just emits a CRITICAL-level log line that triggers human attention.
 */
export function assertAlertingConfigured(): void {
  const isProd = (process.env.NODE_ENV ?? "").toLowerCase() === "production";
  if (!isProd) return;
  const hasResend = !!process.env.RESEND_API_KEY;
  // Both vars are needed to ship (log-sink.ts); log.ts announces the sink state itself.
  const hasBetterStack = !!process.env.BETTERSTACK_SOURCE_TOKEN && !!process.env.BETTERSTACK_INGEST_HOST;
  if (!hasResend && !hasBetterStack) {
    log.error(
      {
        label: "alerting.unconfigured",
        severity: "critical",
        hint:
          "Production deploy has neither RESEND_API_KEY (email alerts) nor BETTERSTACK_SOURCE_TOKEN " +
          "with BETTERSTACK_INGEST_HOST (log shipping). Critical events will only land in stdout. Set both before relying on alerts.",
      },
      "alerting.unconfigured",
    );
  } else if (!hasResend) {
    logWarn("alerting.no-email-backend", "RESEND_API_KEY unset — email alerts disabled in production");
  }
}

/**
 * Returns true only when Resend accepted the email. Resend reports most
 * failures IN-BAND as `{ error }` on a resolved promise (invalid key,
 * quota exhausted, unverified sender domain) rather than by throwing —
 * ignoring that field logs "alerting-sent" for emails that never left.
 * Callers that page on this (fatal startup) rely on the distinction.
 */
/**
 * Is this process a test runner?
 *
 * ONLY the VITEST signal, which the runner sets in every worker and which
 * nothing else sets.
 *
 * An earlier revision also treated `NODE_ENV === "test"` as a test runner, and
 * that was a footgun of exactly the kind this file exists to prevent: a
 * production deploy with NODE_ENV mis-set to "test" would have suppressed EVERY
 * page — including the x402 settlement-volume-drop alert that exists to catch a
 * total revenue stoppage — while logging only an info line, and
 * `assertAlertingConfigured` would have stayed quiet too because it returns
 * early when NODE_ENV is not "production". A silent alerting channel is the one
 * failure this module must never produce by accident.
 *
 * For a non-vitest process that deliberately wants silence (a dry-run of a job,
 * a local replay), set ALERT_SUPPRESS=true explicitly. Suppression is now
 * always something someone asked for, never something inferred.
 */
export function isTestRunner(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.VITEST === "true" || env.VITEST === "1";
}

/** Deliberate, explicit silence for a non-test process. */
function suppressionRequested(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ALERT_SUPPRESS === "true";
}

/**
 * Why this call would be silenced, or null to send. Exported and env-injectable
 * so the rules can be asserted in-process.
 *
 * The alternative was a child process per environment permutation. Sixteen
 * `tsx` spawns across this package's new tests loaded the machine enough that
 * `admin-apply-migrations.test.ts` hit its 30s registry-bootstrap hookTimeout in
 * a serial run — a test failing three directories away because of how another
 * one was written. A pure predicate takes microseconds; one child process still
 * proves the wiring end to end.
 */
export function suppressionReason(
  env: NodeJS.ProcessEnv = process.env,
): "test_runner" | "alert_suppress_requested" | null {
  if (isTestRunner(env) && env.ALERT_ALLOW_IN_TEST !== "true") {
    return "test_runner";
  }
  if (suppressionRequested(env)) return "alert_suppress_requested";
  return null;
}

/**
 * Who can act on an alert (2026-12-21 routing).
 *
 * - `agent` (default): a Claude session can fix it, or at least read it. Goes
 *   to the agent bus first; email only as the fallback and, if it stays
 *   unfixed, as one escalation (see alert-once.ts).
 * - `founder`: only Petter can act (an unpaid vendor invoice, a spend cap that
 *   needs new money, a legal or terms notice). Straight to email.
 */
export type AlertAudience = "agent" | "founder";

/** `bus_first` (default) or `all` (every warning and critical is also emailed, as before 2026-12-21). */
export function alertEmailMode(env: NodeJS.ProcessEnv = process.env): "bus_first" | "all" {
  const raw = env === process.env ? process.env.ALERT_EMAIL_MODE : env.ALERT_EMAIL_MODE;
  const mode = raw?.trim().toLowerCase();
  if (mode && mode !== "all" && mode !== "bus_first") {
    logWarn("alert-email-mode-unknown", `ALERT_EMAIL_MODE="${mode.slice(0, 20)}" is not bus_first or all; using all (the safe side)`);
    return "all"; // a mistyped kill switch must fail towards more email, never less
  }
  return mode === "all" ? "all" : "bus_first";
}

export type AlertDelivery = {
  /** True when the alert reached the bus or an inbox. */
  delivered: boolean;
  channel: "bus" | "email" | "none";
  busPosted: boolean;
  emailed: boolean;
};

export async function sendAlert(opts: AlertOptions): Promise<boolean> {
  return (await sendAlertDetailed(opts)).delivered;
}

export type AlertOptions = {
  subject: string;
  body: string;
  severity: "info" | "warning" | "critical";
  /** Default "agent". */
  audience?: AlertAudience;
  /**
   * Signal for sessions only: posted to the bus and never emailed (unless
   * ALERT_EMAIL_MODE=all). If the bus is off or fails it is logged, not
   * emailed; it is a signal, not something Petter acts on.
   */
  busOnly?: boolean;
};

/** Send the email itself. Returns true only when Resend accepted it. */
async function emailAlert(fullSubject: string, body: string, meta: Record<string, unknown>): Promise<boolean> {
  const resend = getResend();
  if (!resend) {
    logWarn("alerting-no-api-key", "RESEND_API_KEY missing; would have sent alert", meta);
    return false;
  }
  const recipients = getRecipients();
  try {
    const { error } = await resend.emails.send({
      from: "Strale Alerts <noreply@strale.io>",
      to: recipients,
      subject: fullSubject,
      text: body,
    });
    if (error) {
      logError(
        "alerting-send-failed",
        new Error(`Resend rejected the email: ${error.message ?? JSON.stringify(error)}`),
        { ...meta, recipients_count: recipients.length, resend_error_name: error.name },
      );
      return false;
    }
    log.info({ label: "alerting-sent", ...meta, recipients_count: recipients.length }, "alerting-sent");
    return true;
  } catch (err) {
    logError("alerting-send-failed", err, { ...meta, recipients_count: recipients.length });
    return false;
  }
}

/**
 * The one email that tells Petter an alert has been open for hours with no
 * session fixing it. Same isolation gates as sendAlert. Returns whether it left.
 */
export async function sendEscalationEmail(opts: { subject: string; body: string }): Promise<boolean> {
  const reason = suppressionReason();
  if (reason) {
    log.info({ label: "alerting-suppressed", severity: "critical", subject: opts.subject, reason }, "alerting-suppressed");
    return false;
  }
  return emailAlert(`[Strale NEEDS YOU] ${opts.subject}`, opts.body, { severity: "critical", subject: opts.subject, escalation: true });
}

export async function sendAlertDetailed(opts: AlertOptions): Promise<AlertDelivery> {
  const { subject, body, severity } = opts;
  const none: AlertDelivery = { delivered: false, channel: "none", busPosted: false, emailed: false };

  // ── Alert isolation (incident 2026-08-22: STARVE-SET-1) ───────────────────
  //
  // A test run emailed the production alert inbox. The body read "Settlement
  // STARVE-SET-1 (slug=real-cap, 99 cents) moved USDC and lost its transaction
  // row" — a fabricated settlement id, a capability slug that does not exist in
  // the 340-capability catalogue, and a price never charged on the x402 rail.
  // It read as a real customer losing real money. Hours went into establishing
  // that no such settlement had ever existed, and a production money-path
  // remediation was applied against the wrong incident on the strength of it.
  //
  // Every condition needed for that was in place and none of them was checked:
  //
  //   - This function had NO environment gate. Only `severity === "info"` was
  //     filtered; the recovered-settlement alert is "warning".
  //   - `test-env-setup.ts` set three placeholder secrets and left
  //     RESEND_API_KEY alone, so a worker that acquired one kept it.
  //   - ~30 modules run `dotenv.config()` at import time against the repo-root
  //     .env, which holds a live RESEND_API_KEY. Any test transitively
  //     importing one of them (index.ts, jobs/daily-digest.ts, …) inherits it.
  //     This exact leak was identified for DATABASE_URL and fixed in ONE module
  //     (db/solution-catalogue.ts, 2026-08-16); the alerting boundary was never
  //     given the same treatment.
  //   - `alertOnce`'s cooldown fails OPEN by design, and reads whatever
  //     database the test points at, so dedup suppressed nothing. Under
  //     `scripts/mutation-test.mjs` — which re-runs the suite per mutant with
  //     the ambient environment inherited — one alerting call site becomes one
  //     email per mutant.
  //
  // So the gate lives HERE, at the boundary, not in each of 198 test files. Of
  // those, exactly one (guarded-executor.test.ts) mocks this module today; a
  // convention that has to be remembered 198 times is not a control.
  //
  // Escape hatch for deliberately exercising real delivery. It is opt-in and
  // per-process; nothing in the suite sets it.
  const reason = suppressionReason();
  if (reason) {
    log.info(
      { label: "alerting-suppressed", severity, subject, reason },
      "alerting-suppressed (set ALERT_ALLOW_IN_TEST=true, or unset ALERT_SUPPRESS, to send)",
    );
    return none;
  }

  // Alert fatigue (incident 2026-08-14): a CRITICAL "x402 settlement volume
  // dropped" page — a full revenue stoppage — arrived in an inbox interleaved
  // with routine INFO notices like "greek-company-data reached 30% of daily
  // test budget", and was missed for hours. Informational alerts are not
  // things to act on at 2am; they belong in the daily digest, which already
  // reports budget consumption. INFO is therefore logged, not emailed.
  // Set ALERT_INFO_EMAIL=true to restore the old behaviour.
  if (severity === "info" && process.env.ALERT_INFO_EMAIL !== "true") {
    log.info(
      { label: "alerting-info-suppressed", severity, subject },
      "alerting-info-suppressed (logged, not emailed — see daily digest)",
    );
    return none;
  }

  // Routing (2026-12-21). The bus is the account-agnostic route to whichever
  // Claude session holds the lease, so a warning or critical goes there first
  // and Petter's inbox only gets what a session cannot fix. A failed bus never
  // means a lost alert: off, misconfigured, failed or timed out all fall back
  // to email. The post is awaited (bounded by the bus timeout) so the answer
  // decides the route; deliverToBus never throws.
  // It sits after both gates above, so tests never reach it, and INFO is
  // email-only even when ALERT_INFO_EMAIL restores it.
  const meta = { severity, subject };
  const audience: AlertAudience = opts.audience ?? "agent";
  const modeAll = alertEmailMode() === "all";

  if (severity === "info") {
    const emailed = await emailAlert(`[Strale ${severity.toUpperCase()}] ${subject}`, body, meta);
    return { delivered: emailed, channel: emailed ? "email" : "none", busPosted: false, emailed };
  }

  // Founder-only alerts go straight to email. They are still posted to the bus
  // in the background so a session can see them, but nothing waits on it.
  if (audience === "founder") {
    deliverToBusInBackground({ subject, body, severity });
    const emailed = await emailAlert(`[Strale ${severity.toUpperCase()}] ${subject}`, body, meta);
    return { delivered: emailed, channel: emailed ? "email" : "none", busPosted: false, emailed };
  }

  const busPosted = await deliverToBus({ subject, body, severity });
  if (busPosted && !modeAll) {
    return { delivered: true, channel: "bus", busPosted: true, emailed: false };
  }
  if (!busPosted && opts.busOnly && !modeAll) {
    logWarn("alert-bus-only-undelivered", "bus-only alert was not delivered to the bus and is not emailed", meta);
    return none;
  }
  const emailed = await emailAlert(`[Strale ${severity.toUpperCase()}] ${subject}`, body, meta);
  if (emailed) return { delivered: true, channel: busPosted ? "bus" : "email", busPosted, emailed: true };
  return { delivered: busPosted, channel: busPosted ? "bus" : "none", busPosted, emailed: false };
}
