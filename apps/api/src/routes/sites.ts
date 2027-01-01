/**
 * /v1/sites: the websites an account has us look after (lib/site-care/).
 *
 * Part of a monthly plan and behind the same switch: 404 unless
 * STRALE_PLANS_ENABLED opens it. Any key of the account can read; adding,
 * changing and removing needs the primary key, because it decides what the
 * plan is used for.
 */
import { Hono, type Context } from "hono";
import { asc, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { careSites } from "../db/schema.js";
import { apiError } from "../lib/errors.js";
import { launchGate } from "../lib/launch-gate.js";
import { authMiddleware, requirePrimaryKey } from "../lib/middleware.js";
import { plansSwitch } from "../lib/plans/config.js";
import { planFor, type Entitlement } from "../lib/plans/entitlement.js";
import { rateLimitByKey } from "../lib/rate-limit.js";
import { dayIsFull, MAX_MAILS_A_DAY } from "../lib/site-care/alerts.js";
import { CODE_MINUTES, CODES_A_DAY, confirmCode, emailConfirmed, sendCode } from "../lib/site-care/confirm-email.js";
import { addSite, changeSite, readSettings, readSiteUrl, removeSite, type CareSite } from "../lib/site-care/sites.js";
import type { AppEnv, User } from "../types.js";

export const sitesRoute = new Hono<AppEnv>();

const gate = launchGate(plansSwitch, "sites");
sitesRoute.use("/sites", gate);
sitesRoute.use("/sites/*", gate);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADD_KEYS = new Set(["url", "name", "check_minutes", "alerts"]);
const CHANGE_KEYS = new Set(["name", "check_minutes", "alerts"]);

type State = "waiting" | "up" | "down" | "not_checked";
const label = (s: CareSite) => s.name || new URL(s.url).host;
const utc = (d: Date) => `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`;

/** The sites in the order a plan covers them: the oldest first (checks.ts claims by the same order). */
async function sitesOf(userId: string): Promise<CareSite[]> {
  return getDb().select().from(careSites).where(eq(careSites.userId, userId)).orderBy(asc(careSites.createdAt), asc(careSites.id));
}

function stateOf(site: CareSite, place: number, plan: Entitlement | null): State {
  if (!plan || place >= plan.limits.maxSites) return "not_checked";
  return site.status === "new" ? "waiting" : (site.status as State);
}

/** One sentence somebody can read out. */
function sentence(site: CareSite, state: State, plan: Entitlement | null): string {
  const name = label(site);
  if (state === "not_checked") {
    return plan ? `${name} is not checked: the plan covers ${plan.limits.maxSites} websites.` : `${name} is not checked: there is no paid plan.`;
  }
  if (site.problem) return `${name} could not be checked: ${site.problem}`;
  if (state !== "down" && site.failingSince) return `${name} failed its last check and is checked again before we call it down. ${site.lastReason ?? ""}`.trim();
  if (state === "waiting") return `${name} has not been checked yet.`;
  if (state === "up") return `${name} is up. Last checked ${utc(site.lastCheckedAt!)}.`;
  return `${name} is down since ${utc(site.statusSince!)}. ${site.lastReason ?? ""}`.trim();
}

function present(site: CareSite, place: number, plan: Entitlement | null) {
  const state = stateOf(site, place, plan);
  return {
    id: site.id,
    url: site.url,
    name: site.name,
    status: state,
    summary: sentence(site, state, plan),
    since: state === "up" || state === "down" ? site.statusSince?.toISOString() ?? null : null,
    last_checked_at: site.lastCheckedAt?.toISOString() ?? null,
    status_code: site.lastStatusCode,
    response_ms: site.lastResponseMs,
    check_minutes: Math.max(site.checkMinutes, plan?.limits.minCheckMinutes ?? 0),
    alerts: site.alerts,
    certificate_valid_to: site.certificateValidTo?.toISOString() ?? null,
    created_at: site.createdAt.toISOString(),
  };
}

async function readBody(c: Context<AppEnv>, allowed: Set<string>): Promise<{ body: Record<string, unknown> } | { problem: string }> {
  const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) return { problem: "Send a JSON object." };
  const unknown = Object.keys(body).filter((k) => !allowed.has(k));
  return unknown.length ? { problem: `Unknown field(s): ${unknown.join(", ").slice(0, 200)}.` } : { body };
}

/** What decides whether an alert is emailed, with every answer about the sites: a confirmed address, and the day's limit. */
async function alertsEmail(userId: string) {
  const db = getDb();
  const [confirmed, full] = await Promise.all([emailConfirmed(db, userId), dayIsFull(db, userId)]);
  const notice = !confirmed ? "No alert is emailed yet: the account's email address must be confirmed first. POST /v1/sites/email sends a code to it."
    : full ? `Today's ${MAX_MAILS_A_DAY} alert emails have been sent. News after that waits until midnight UTC and then comes in one email.`
    : null;
  return { email_confirmed: confirmed, max_alert_emails_a_day: MAX_MAILS_A_DAY, ...(notice ? { notice } : {}) };
}

const refuse = (c: Context<AppEnv>, message: string) => c.json(apiError("invalid_request", message), 400);
const missing = (c: Context<AppEnv>) => c.json(apiError("not_found", "Website not found."), 404);
const needsPlan = (c: Context<AppEnv>) => c.json(apiError("invalid_request", "Looking after websites needs a monthly plan.", {
  fix: "See GET /v1/plans for the plans, then POST /v1/plans/checkout.", retryable: false,
}), 403);

sitesRoute.post("/sites", authMiddleware, requirePrimaryKey, rateLimitByKey(5, 1000), async (c) => {
  const user = c.get("user") as User;
  const read = await readBody(c, ADD_KEYS);
  if ("problem" in read) return refuse(c, read.problem);
  const plan = await planFor(getDb(), user.id);
  if (!plan) return needsPlan(c);
  const wanted = readSettings(read.body, plan);
  if ("problem" in wanted) return refuse(c, wanted.problem);
  const address = await readSiteUrl(read.body.url);
  if ("problem" in address) return refuse(c, address.problem);

  const result = await addSite(user.id, plan, address.url, wanted.settings);
  if (result.kind === "full") {
    return c.json(apiError("invalid_request", `This plan covers ${plan.limits.maxSites} websites.`, {
      fix: "Remove a website with DELETE /v1/sites/{id}, or change the plan with POST /v1/plans/portal.", retryable: false,
    }), 409);
  }
  const place = (await sitesOf(user.id)).findIndex((s) => s.id === result.site.id);
  return c.json({ site: present(result.site, place, plan), ...(await alertsEmail(user.id)) }, result.kind === "added" ? 201 : 200);
});

const CONFIRMED = { email_confirmed: true, message: `The account's email address is confirmed. Alerts are sent to it, at most ${MAX_MAILS_A_DAY} emails a day.` };

sitesRoute.post("/sites/email", authMiddleware, requirePrimaryKey, rateLimitByKey(5, 1000), async (c) => {
  const user = c.get("user") as User;
  const db = getDb();
  if (!(await planFor(db, user.id))) return needsPlan(c);
  switch (await sendCode(db, user)) {
    case "already_confirmed":
      return c.json(CONFIRMED);
    case "sent":
      return c.json({
        email_confirmed: false, expires_in_minutes: CODE_MINUTES,
        message: "A code was sent to the account's email address. Confirm it with POST /v1/sites/email/confirm { code }.",
      });
    case "too_many":
      return c.json(apiError("rate_limited", `At most ${CODES_A_DAY} codes are sent a day.`, {
        fix: `The last code works for ${CODE_MINUTES} minutes. You can ask for a new one after midnight UTC.`, retryable: false,
      }), 429);
    case "not_sent":
      return c.json(apiError("capability_unavailable", "The code could not be sent.", { next_step: "Try again in a few minutes. If the email arrives after all, its code works." }), 503);
  }
});

sitesRoute.post("/sites/email/confirm", authMiddleware, requirePrimaryKey, rateLimitByKey(5, 1000), async (c) => {
  const user = c.get("user") as User;
  const db = getDb();
  const body = (await c.req.json().catch(() => null)) as { code?: unknown } | null;
  if (typeof body?.code !== "string" || !body.code.trim()) return refuse(c, "'code' (from the email) is required.");
  if ((await confirmCode(db, user.id, body.code)) || (await emailConfirmed(db, user.id))) return c.json(CONFIRMED);
  return c.json(apiError("invalid_request", "That code is wrong or has expired.", { fix: "Ask for a new one with POST /v1/sites/email." }), 400);
});

sitesRoute.get("/sites", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const user = c.get("user") as User;
  const [sites, plan, email] = await Promise.all([sitesOf(user.id), planFor(getDb(), user.id), alertsEmail(user.id)]);
  const shown = sites.map((s, i) => present(s, i, plan));
  const count = (state: State) => shown.filter((s) => s.status === state).length;
  const down = shown.filter((s) => s.status === "down");
  const summary = !shown.length ? "No websites have been added."
    : [`${count("up")} of ${shown.length} ${shown.length === 1 ? "website is" : "websites are"} up.`, ...down.slice(0, 10).map((s) => s.summary)].join(" ");
  return c.json({ summary, counts: { up: count("up"), down: down.length, waiting: count("waiting"), not_checked: count("not_checked") }, ...email, sites: shown });
});

sitesRoute.get("/sites/:id", authMiddleware, rateLimitByKey(5, 1000), async (c) => {
  const user = c.get("user") as User;
  const db = getDb();
  const sites = await sitesOf(user.id);
  const place = sites.findIndex((s) => s.id === c.req.param("id"));
  const site = sites[place];
  if (!site) return missing(c);
  const plan = await planFor(db, user.id);
  const [[month], alerts] = await Promise.all([
    db.execute(sql`
      SELECT COALESCE(sum(watched), 0)::int AS watched, COALESCE(sum(down), 0)::int AS down, COALESCE(sum(checks), 0)::int AS checks FROM (
        SELECT watched_seconds AS watched, down_seconds AS down, checks FROM care_days
         WHERE site_id = ${site.id}::uuid AND day > (now() AT TIME ZONE 'UTC')::date - 30
        UNION ALL
        SELECT day_watched_seconds, day_down_seconds, day_checks FROM care_sites
         WHERE id = ${site.id}::uuid AND day > (now() AT TIME ZONE 'UTC')::date - 30
      ) d`) as unknown as Promise<Array<{ watched: number; down: number; checks: number }>>,
    db.execute(sql`
      SELECT kind, state, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS at, detail
        FROM care_alerts WHERE site_id = ${site.id}::uuid ORDER BY created_at DESC, id LIMIT 20`) as unknown as Promise<Array<{ kind: string; state: string; at: string; detail: unknown }>>,
  ]);
  return c.json({
    site: {
      ...present(site, place, plan),
      last_30_days: {
        checks: month!.checks,
        down_minutes: Math.round(month!.down / 60),
        /** Rounded down, so a site that was down never shows 100. Null before there is anything to measure. */
        up_percent: month!.watched > 0 ? Math.floor((1 - month!.down / month!.watched) * 100_000) / 1000 : null,
      },
      weekly_check: site.health,
      recent_alerts: alerts.map((a) => ({ kind: a.kind, at: a.at, email: a.state, ...(a.detail as object) })),
    },
    ...(await alertsEmail(user.id)),
  });
});

sitesRoute.patch("/sites/:id", authMiddleware, requirePrimaryKey, rateLimitByKey(5, 1000), async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id") ?? "";
  const read = await readBody(c, CHANGE_KEYS);
  if ("problem" in read) return refuse(c, read.problem);
  if (!Object.keys(read.body).length) return refuse(c, `Send at least one of: ${[...CHANGE_KEYS].join(", ")}.`);
  const plan = await planFor(getDb(), user.id);
  const wanted = readSettings(read.body, plan);
  if ("problem" in wanted) return refuse(c, wanted.problem);
  const changed = UUID.test(id) ? await changeSite(user.id, id, wanted.settings) : null;
  if (!changed) return missing(c);
  const place = (await sitesOf(user.id)).findIndex((s) => s.id === id);
  return c.json({ site: present(changed, place, plan), ...(await alertsEmail(user.id)) });
});

sitesRoute.delete("/sites/:id", authMiddleware, requirePrimaryKey, rateLimitByKey(5, 1000), async (c) => {
  const user = c.get("user") as User;
  const id = c.req.param("id") ?? "";
  if (!UUID.test(id) || !(await removeSite(user.id, id))) return missing(c);
  return c.json({ id, deleted: true });
});
