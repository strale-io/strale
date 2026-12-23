/**
 * /v1/internal/monitors-trial — start, read or stop the one-week monitors
 * trial (lib/monitors/trial.ts), called by .github/workflows/monitors-trial.yml.
 * Temporary: deleted with the trial.
 *
 * Same guard and body limit as the onboarding run route. The body can only
 * pick one of three actions; everything they do is fixed on the server. Two
 * helper addresses the trial's own monitors use sit beside it without a
 * secret: they take no input that changes anything and answer 404 unless a
 * trial is running.
 *
 * Mounted before the /v1/internal/* admin wall (app.ts); not in OpenAPI.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { webhookSecretFor } from "../lib/jobs/callbacks.js";
import { log, logError } from "../lib/log.js";
import { activeTrial, logTrialSummary, startTrial, stopTrial, trialSummary, type TrialRefusal } from "../lib/monitors/trial.js";
import { onboardingRunAuth } from "../lib/onboarding-run-auth.js";
import type { AppEnv } from "../types.js";

const REFUSALS: Record<TrialRefusal, string> = {
  account_missing: "The trial account does not exist, or has no wallet.",
  account_closed: "The trial account is closed.",
  balance_too_low: "The trial account's balance does not cover the trial's limit. Top it up first.",
  too_many_keys: "The trial account has the most active keys an account can have. Revoke an unused one first.",
  trial_ended: "The trial has already run and ended. It cannot be started again.",
};

const SIGNATURE = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/;
/** Older signatures are refused, so a captured delivery cannot be replayed later. */
const SIGNATURE_MAX_AGE_SECONDS = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Checked the way a customer would, from the documented header format, not with our own signer. */
export function validSignature(header: string | undefined, secret: string, body: string, nowSeconds: number): boolean {
  const m = SIGNATURE.exec(header ?? "");
  if (!m || Math.abs(nowSeconds - Number(m[1])) > SIGNATURE_MAX_AGE_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(`${m[1]}.${body}`).digest();
  return timingSafeEqual(expected, Buffer.from(m[2]!, "hex"));
}

export function createMonitorsTrialRoute(deps: { secret?: () => string | undefined } = {}) {
  const route = new Hono<AppEnv>();

  route.post("/", onboardingRunAuth(deps.secret), bodyLimit({ maxSize: 4096 }), async (c) => {
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const action = body && typeof body === "object" && Object.keys(body).length === 1 ? body.action : undefined;
    try {
      if (action === "status") return c.json({ action, summary: await trialSummary() });
      if (action === "stop") {
        const found = await stopTrial();
        if (!found) return c.json({ error: { code: "not_started", message: "No trial was ever started." } }, 409);
        return c.json({ action, summary: await trialSummary() });
      }
      if (action === "start") {
        const r = await startTrial();
        if ("refused" in r) return c.json({ error: { code: r.refused, message: REFUSALS[r.refused] } }, 409);
        return c.json({ action, ...r, summary: await logTrialSummary("started") });
      }
    } catch (err) {
      // The caller's output is public: the detail goes to the server log only.
      logError("monitors-trial-action-failed", err, { action });
      return c.json({ error: { code: "failed", message: "The action failed. The reason is in the server log." } }, 500);
    }
    return c.json({ error: { code: "invalid_body", message: "Send exactly one field: action, one of start, status, stop." } }, 400);
  });

  // The address the trial's url-health-check watches (HEAD, served by GET).
  route.get("/flip", async (c) => {
    const trial = await activeTrial();
    if (!trial) return c.body(null, 404);
    c.header("Cache-Control", "no-store");
    return c.body(null, trial.flipUp ? 200 : 503);
  });

  // Where the trial's alerts go. 204 only for a signature that verifies, so a
  // delivered alert is one that was received and checked.
  route.post("/webhook", bodyLimit({ maxSize: 4096 }), async (c) => {
    const trial = await activeTrial();
    if (!trial) return c.body(null, 404);
    const body = await c.req.text();
    if (!validSignature(c.req.header("Strale-Signature"), webhookSecretFor(trial.userId), body, Math.floor(Date.now() / 1000))) {
      return c.body(null, 401);
    }
    const eventId = c.req.header("Strale-Event-Id") ?? "";
    let event: unknown = null;
    try { event = (JSON.parse(body) as { event?: unknown } | null)?.event; } catch { /* signed by us, so never */ }
    log.info({
      label: "monitors-trial-webhook",
      event: event === "monitor.changed" || event === "monitor.paused" ? event : "unknown",
      event_id: UUID.test(eventId) ? eventId : null,
    }, "monitors-trial-webhook");
    return c.body(null, 204);
  });

  return route;
}

export const monitorsTrialRoute = createMonitorsTrialRoute();
