/**
 * POST /v1/internal/account-notice: check, test or send the notice in
 * lib/account-notice.ts. Called by .github/workflows/account-notice.yml, whose
 * log is public: an answer holds a fixed word and never a figure, an address
 * or a reason from the mail service. The one number is the line of a faulty text.
 *
 * Same guard as the onboarding run route. Mounted before the /v1/internal/*
 * admin wall (app.ts); not in OpenAPI.
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getDb } from "../db/index.js";
import {
  checkCode, figures, liveDeps, parseCutoff, parseText, sendNotice, sendTest, type Deps,
} from "../lib/account-notice.js";
import { log, logError } from "../lib/log.js";
import { onboardingRunAuth } from "../lib/onboarding-run-auth.js";
import { trackBackgroundTask } from "../lib/shutdown.js";
import type { AppEnv } from "../types.js";

export function createAccountNoticeRoute(options: { secret?: () => string | undefined; deps?: () => Deps } = {}) {
  const route = new Hono<AppEnv>();
  const secretOf = options.secret ?? (() => process.env.ONBOARDING_RUN_SECRET);
  // The API runs as one replica. Two at once would still not send twice: see the claim and the idempotency key.
  let running = false;

  route.post("/", onboardingRunAuth(secretOf), bodyLimit({ maxSize: 65_536 }), async (c) => {
    const refuse = (code: string, status: 400 | 409 | 500 | 502 | 503) =>
      c.json({ error: { code, message: "See docs/operations/account-notice.md." } }, status);
    const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
    const action = body && typeof body === "object" ? body.action : undefined;
    if (action !== "check" && action !== "test" && action !== "send") return refuse("invalid_body", 400);
    const cutoff = parseCutoff(body!.cutoff);
    if (!cutoff) return refuse("date_invalid", 400);
    if (typeof body!.text !== "string" || !body!.text.trim()) return refuse("text_missing", 400);
    const text = parseText(body!.text);
    if ("cause" in text) return c.json({ error: { code: "text_invalid", ...text } }, 400);
    if (!options.deps && !process.env.RESEND_API_KEY) return refuse("mail_not_configured", 503);
    if (running) return refuse("busy", 409);

    running = true;
    let inBackground = false;
    try {
      const deps = options.deps?.() ?? liveDeps(getDb() as unknown as Deps["db"]);
      const f = await figures(deps, cutoff, text.sha256);
      // The server log is private; the caller's log is not.
      log.info({ label: "account-notice", action, cutoff, ...f, text_sha256: text.sha256 }, "account-notice");
      if (action === "check") return c.json({ action, state: "ready" });
      if (action === "test") {
        return (await sendTest(deps, cutoff, text)) ? c.json({ action, state: "sent_to_petter" }) : refuse("mail_refused", 502);
      }
      const problem = await checkCode(deps, body!.code, cutoff, text.sha256, f.accounts);
      if (problem) return refuse(problem, 409);
      inBackground = true;
      trackBackgroundTask("account-notice", sendNotice(deps, cutoff, text))
        .catch((err) => logError("account-notice-failed", err))
        .finally(() => { running = false; });
      // Answered at once: how long a run takes would tell how many it wrote to.
      return c.json({ action, state: "started" }, 202);
    } catch (err) {
      logError("account-notice-action-failed", err, { action });
      return refuse("failed", 500);
    } finally {
      if (!inBackground) running = false;
    }
  });

  return route;
}

export const accountNoticeRoute = createAccountNoticeRoute();
