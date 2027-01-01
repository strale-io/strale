/**
 * Looking after websites: the part of the 60-second monitors tick
 * (jobs/paid-monitors.ts) that checks the sites on paid plans.
 *
 * A check is not a paid call and writes no transaction. It updates the site's
 * one row in place, and a day's counters move to care_days when the day is
 * over, so a site costs one row a day however often it is checked. Everything
 * due is claimed and written in batches.
 *
 * The checks themselves are the tools customers already call (uptime-check,
 * ssl-certificate-chain, header-security-check, broken-link-check), run through
 * their own executors, so the address checks, the blocklist and robots.txt
 * hold here as they do there. A tool that is switched off in the catalogue is
 * not run here either.
 *
 * Claiming a check moves the site's `next_check_at`, and the result is written
 * only if that time is still the one the claim set. So two runners never check
 * the same slot, a runner that died costs one check, and a result that arrives
 * after a later claim changes nothing.
 *
 * No Date reaches a sql`` bind (DEC-20260504-A).
 */
import { sql, type SQL } from "drizzle-orm";
import { getExecutor } from "../../capabilities/index.js";
import { getDb } from "../../db/index.js";
import { alertOnce } from "../alert-once.js";
import { logError, logWarn } from "../log.js";
import { planInternalAccountIds, plansMode } from "../plans/config.js";
import { activePlans, type Entitlement } from "../plans/entitlement.js";
import { safeFetch, discardBody } from "../safe-fetch.js";
import { sendCareAlerts } from "./alerts.js";
import type { SendMail } from "./send-mail.js";
import { certificateStage, readUptime, readUptimeError, type Verdict } from "./verdict.js";

type Db = ReturnType<typeof getDb>;
export type RunTool = (slug: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;

export interface CareDeps {
  db?: Db;
  run?: RunTool;
  /** Is our own network fine? Asked only when no site in a batch answered. */
  online?: () => Promise<boolean>;
  sendMail?: SendMail;
  budgetMs?: number;
  slowBudgetMs?: number;
}

/** No new batch is started after this; the last one can add a check's own time limit. */
const CHECK_BUDGET_MS = 20_000;
/** The same for the certificates, and again for the weekly checks: sites that do not answer cannot use it up. */
const SLOW_BUDGET_MS = 5_000;
/**
 * Each lane claims a batch, checks it and writes it, then takes the next: a
 * site that answers slowly holds up its own lane and not the others.
 */
const LANES = 4;
const BATCH = 25;
/** Sites waiting this long past their time mean there are more than a tick can check. */
const BEHIND = sql`interval '5 minutes'`;
const CHECK_TIMEOUT_MS = 10_000;
/** A failed check counts as the first of two only if the site was looked at this recently. */
const SECOND_CHECK_WITHIN = sql`interval '15 minutes'`;
const SECOND_CHECK_AFTER = sql`interval '45 seconds'`;
const MAX_DOWN_ALERTS_A_DAY = 10;
const HEALTH_BATCH = 5;
const KEEP_DAYS = 400;
/** Longest gap between two checks that still counts as watched time. */
const MAX_GAP_SECONDS = 3_600;
const TODAY = sql`(now() AT TIME ZONE 'UTC')::date`;

/** For the owner of `s` (confirm-email.ts). */
const ADDRESS_CONFIRMED = sql`EXISTS (SELECT 1 FROM care_accounts c WHERE c.user_id = s.user_id AND c.email_confirmed_at IS NOT NULL)`;

const rows = <T>(result: unknown) => result as T[];
const list = (ids: readonly string[]) => sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
/** A JSON string bound as text, so the driver does not encode it a second time. */
const json = (value: unknown) => sql`${JSON.stringify(value)}::text::jsonb`;

const runTool: RunTool = async (slug, input) => {
  const executor = getExecutor(slug);
  if (!executor) throw new Error(`no executor for ${slug}`);
  return (await executor(input)).output;
};

/** Two addresses that do not share a host with each other; one answer is enough. */
const CONTROL_URLS = ["https://strale.io/", "https://one.one.one.one/"];
async function weAreOnline(): Promise<boolean> {
  for (const url of CONTROL_URLS) {
    try {
      await discardBody(await safeFetch(url, { purpose: "availability_probe", method: "HEAD", maxRedirects: 0, returnOnRedirectCap: true, signal: AbortSignal.timeout(5_000) }), "site-care: control address");
      return true;
    } catch {
      // degraded-ok: no answer from this control address; the next one is asked, and none answering means false.
    }
  }
  return false;
}

/** The plans whose sites may be checked now, under the launch switch. */
async function plansInScope(db: Db): Promise<Entitlement[]> {
  const mode = plansMode();
  if (mode === "off") return [];
  const plans = [...(await activePlans(db)).values()];
  if (mode === "on") return plans;
  const listed = planInternalAccountIds();
  return plans.filter((p) => listed.includes(p.userId));
}

export async function runSiteCareTick(deps: CareDeps = {}): Promise<void> {
  if (plansMode() === "off") return;
  const db = deps.db ?? getDb();
  const run = deps.run ?? runTool;
  const slowBudget = deps.slowBudgetMs ?? SLOW_BUDGET_MS;

  const plans = await plansInScope(db);
  if (plans.length) {
    const usable = await usableTools(db);
    if (usable.has("uptime-check")) await checkUptime(db, plans, run, deps.online ?? weAreOnline, budget(deps.budgetMs ?? CHECK_BUDGET_MS));
    else logWarn("site-care-tool-off", "uptime-check is switched off in the catalogue, so no site is checked");
    // Before the slower checks: neither their time nor a fault in them holds up the news that a site is down.
    await sendCareAlerts(db, deps.sendMail);
    try {
      if (usable.has("ssl-certificate-chain")) await checkCertificates(db, plans, run, budget(slowBudget));
      await checkHealth(db, plans, run, usable, budget(slowBudget));
    } catch (err) {
      logError("site-care-slow-checks-failed", err);
    }
  }
  await sendCareAlerts(db, deps.sendMail);
}

/** Always true at first, so each kind of check gets at least one batch a tick. */
function budget(ms: number): () => boolean {
  let end: number | null = null;
  return () => {
    end ??= Date.now() + ms;
    return Date.now() < end;
  };
}

async function usableTools(db: Db): Promise<Set<string>> {
  const found = rows<{ slug: string }>(await db.execute(sql`
    SELECT slug FROM capabilities
     WHERE is_active AND slug IN ('uptime-check', 'ssl-certificate-chain', 'header-security-check', 'broken-link-check')`));
  return new Set(found.map((r) => r.slug));
}

interface ClaimedSite { id: string; url: string; token: string }

/** The sites a plan covers: the oldest ones when an account has more than its plan allows. */
function covered(plans: Entitlement[]): SQL {
  const allowed = plans.map((p) => ({ user_id: p.userId, max_sites: p.limits.maxSites, min_minutes: p.limits.minCheckMinutes }));
  return sql`covered AS (
      SELECT id, minutes FROM (
        SELECT s.id, GREATEST(s.check_minutes, p.min_minutes) AS minutes, p.max_sites,
               row_number() OVER (PARTITION BY s.user_id ORDER BY s.created_at, s.id) AS place
          FROM care_sites s
          JOIN jsonb_to_recordset(${json(allowed)}) AS p(user_id uuid, max_sites int, min_minutes int) ON p.user_id = s.user_id
      ) placed WHERE place <= max_sites
    )`;
}

/**
 * Take the covered sites that are due, and move each to its next time.
 *
 * Accounts take turns: every account's longest waiting site comes before any
 * account's second, so a hundred slow sites of one customer do not keep
 * another customer's from being checked.
 */
async function claim(db: Db, plans: Entitlement[], column: SQL, next: SQL, limit: number, only: SQL = sql``): Promise<ClaimedSite[]> {
  return rows<ClaimedSite>(await db.execute(sql`
    WITH ${covered(plans)}, waiting AS (
      SELECT s.id, c.minutes, row_number() OVER (PARTITION BY s.user_id ORDER BY s.${column}, s.id) AS turn
        FROM care_sites s JOIN covered c ON c.id = s.id
       WHERE s.${column} <= now() ${only}
    ), due AS MATERIALIZED (
      SELECT s.id, w.minutes
        FROM care_sites s JOIN waiting w ON w.id = s.id
       WHERE s.${column} <= now()
       ORDER BY w.turn, s.${column}
       LIMIT ${limit}
       FOR UPDATE OF s SKIP LOCKED
    )
    UPDATE care_sites s SET ${column} = ${next}
      FROM due WHERE s.id = due.id
    RETURNING s.id, s.url, s.${column}::text AS token
  `));
}

// ─── Every few minutes: does it answer? ─────────────────────────────────────

/** The next time on the site's own grid; times that were missed are not made up for. */
const NEXT_CHECK = sql`s.next_check_at + make_interval(mins => due.minutes * (floor(extract(epoch FROM now() - s.next_check_at) / (due.minutes * 60)) + 1)::int)`;

async function checkUptime(db: Db, plans: Entitlement[], run: RunTool, online: () => Promise<boolean>, timeLeft: () => boolean): Promise<void> {
  // The lanes claim one after the other: at the same moment they would see the same sites due and split them unevenly.
  let claiming: Promise<unknown> = Promise.resolve();
  const next = (): Promise<ClaimedSite[]> => {
    const mine = claiming.then(() => claim(db, plans, sql.raw("next_check_at"), NEXT_CHECK, BATCH));
    claiming = mine;
    return mine;
  };
  const lanes = await Promise.allSettled(Array.from({ length: LANES }, () => uptimeLane(db, next, run, online, timeLeft)));
  const failed = lanes.find((lane) => lane.status === "rejected");
  if (failed) throw failed.reason;
  if (!timeLeft()) await reportBehind(db, plans);
}

/** The budget ran out. That is fine now and then; sites that wait for long mean the job has outgrown it. */
async function reportBehind(db: Db, plans: Entitlement[]): Promise<void> {
  const [{ waiting }] = rows<{ waiting: number }>(await db.execute(sql`
    WITH ${covered(plans)}
    SELECT count(*)::int AS waiting FROM care_sites s JOIN covered c ON c.id = s.id WHERE s.next_check_at < now() - ${BEHIND}`)) as [{ waiting: number }];
  if (!waiting) return;
  logWarn("site-care-behind", "websites are checked later than promised", { waiting, plans: plans.length });
  await alertOnce("site-care-behind", 24 * 60 * 60 * 1000, {
    subject: "Website checks are running late",
    severity: "warning",
    body: `${waiting} websites on a monthly plan have waited more than 5 minutes past the time of their check.\n\nThe job checks as many as it can in 20 seconds of every minute. More customers or a slow network both cause this. LANES and CHECK_BUDGET_MS in apps/api/src/lib/site-care/checks.ts set how much it does.`,
  }).catch((err: unknown) => logError("site-care-behind-alert-failed", err));
}

async function uptimeLane(db: Db, next: () => Promise<ClaimedSite[]>, run: RunTool, online: () => Promise<boolean>, timeLeft: () => boolean): Promise<void> {
  while (timeLeft()) {
    const sites = await next();
    if (!sites.length) return;
    let verdicts = await Promise.all(sites.map(async (site): Promise<Verdict> => {
      try {
        return readUptime(await run("uptime-check", { url: site.url, timeout_ms: CHECK_TIMEOUT_MS }));
      } catch (err) {
        return readUptimeError(err);
      }
    }));
    const unproven = (v: Verdict) => v.kind === "down" && v.needsProof;
    const somebodyAnswered = verdicts.some((v) => v.kind === "up" || (v.kind === "down" && !v.needsProof));
    if (verdicts.some(unproven) && !somebodyAnswered && !(await online())) {
      logWarn("site-care-we-are-offline", "no site and no control address answered, so nothing is recorded", { sites: sites.length });
      verdicts = verdicts.map((v) => (unproven(v) ? { kind: "unknown", problem: null } : v));
    }
    await recordChecks(db, sites, verdicts);
    if (sites.length < BATCH) return;
  }
}

/** Write a batch of results, close days that are over, and put the alerts that follow in the queue: all or nothing. */
async function recordChecks(db: Db, sites: ClaimedSite[], verdicts: Verdict[]): Promise<void> {
  const results = sites.map((site, i) => {
    const v = verdicts[i]!;
    return {
      id: site.id, token: site.token, kind: v.kind,
      code: v.kind === "unknown" ? null : v.code,
      ms: v.kind === "unknown" ? null : v.ms,
      reason: v.kind === "down" ? v.reason : null,
      problem: v.kind === "unknown" ? v.problem?.slice(0, 300) ?? null : null,
    };
  });
  await db.transaction(async (tx) => {
    const ours = rows<{ id: string }>(await tx.execute(sql`
      SELECT s.id FROM care_sites s
        JOIN jsonb_to_recordset(${json(results)}) AS r(id uuid, token text) ON r.id = s.id
       WHERE s.next_check_at = r.token::timestamptz
       ORDER BY s.id FOR UPDATE OF s`)).map((r) => r.id);
    if (!ours.length) return;

    const closed = rows<{ site_id: string }>(await tx.execute(sql`
      INSERT INTO care_days (site_id, day, checks, watched_seconds, down_seconds)
      SELECT id, day, day_checks, day_watched_seconds, day_down_seconds FROM care_sites
       WHERE id IN (${list(ours)}) AND day < ${TODAY} AND day_checks > 0
      ON CONFLICT (site_id, day) DO NOTHING
      RETURNING site_id`)).map((r) => r.site_id);
    // Whatever the new day's first answer is, the counters start again with it.
    await tx.execute(sql`
      UPDATE care_sites SET day = ${TODAY}, day_checks = 0, day_watched_seconds = 0, day_down_seconds = 0
       WHERE id IN (${list(ours)}) AND day < ${TODAY}`);
    if (closed.length) {
      await tx.execute(sql`DELETE FROM care_days WHERE site_id IN (${list(closed)}) AND day < ${TODAY} - ${KEEP_DAYS}::int`);
      await tx.execute(sql`DELETE FROM care_alerts WHERE site_id IN (${list(closed)}) AND created_at < now() - make_interval(days => ${KEEP_DAYS})`);
    }

    await tx.execute(sql`
      WITH result AS (
        SELECT * FROM jsonb_to_recordset(${json(results)})
          AS r(id uuid, kind text, code int, ms int, reason text, problem text)
         WHERE r.id IN (${list(ours)})
      ), before AS (
        SELECT s.id, s.status, s.failing_since,
               s.failing_since IS NOT NULL AND s.last_checked_at > now() - ${SECOND_CHECK_WITHIN} AS failed_just_now,
               LEAST(COALESCE(extract(epoch FROM now() - s.last_checked_at), 0), ${MAX_GAP_SECONDS})::int AS passed
          FROM care_sites s JOIN result r ON r.id = s.id
      ), after AS (
        SELECT b.*, r.kind, r.code, r.ms, r.reason,
               CASE WHEN r.kind = 'up' THEN 'up'
                    WHEN b.status = 'down' OR (b.failed_just_now AND b.failing_since <= now() - ${SECOND_CHECK_AFTER}) THEN 'down'
                    ELSE b.status END AS new_status,
               CASE WHEN r.kind = 'up' THEN NULL
                    WHEN b.status = 'down' OR b.failed_just_now THEN b.failing_since
                    ELSE now() END AS new_failing_since
          FROM before b JOIN result r ON r.id = b.id
         WHERE r.kind <> 'unknown'
      )
      UPDATE care_sites s SET
        status = a.new_status,
        status_since = CASE WHEN a.new_status = s.status THEN s.status_since
                            WHEN a.new_status = 'down' THEN a.new_failing_since ELSE now() END,
        failing_since = a.new_failing_since,
        last_checked_at = now(), last_status_code = a.code, last_response_ms = a.ms, last_reason = a.reason, problem = NULL,
        -- A first failure is looked at again at the next tick, whatever the site's own interval.
        -- Due a little before it: a whole minute from now is just after the tick, and waits for the one that follows.
        next_check_at = CASE WHEN a.kind = 'down' AND a.new_status <> 'down' THEN LEAST(s.next_check_at, now() + ${SECOND_CHECK_AFTER}) ELSE s.next_check_at END,
        day_checks = s.day_checks + 1,
        day_watched_seconds = s.day_watched_seconds + a.passed,
        day_down_seconds = s.day_down_seconds + CASE WHEN a.status = 'down' OR a.new_status = 'down' THEN a.passed ELSE 0 END
      FROM after a WHERE s.id = a.id`);
    // Not an answer about the site: what we know about it stays as it was.
    const unknown = results.filter((r) => r.kind === "unknown" && ours.includes(r.id));
    if (unknown.length) {
      await tx.execute(sql`
        UPDATE care_sites s SET problem = r.problem
          FROM jsonb_to_recordset(${json(unknown)}) AS r(id uuid, problem text)
         WHERE s.id = r.id AND s.problem IS DISTINCT FROM r.problem`);
    }
    await queueDownAndUp(tx, ours);
  });
}

/**
 * Alerts follow the state, not the moment it changed: a site is told about
 * when it is down and its owner has not heard so. That way a mail held back by
 * the limits goes out later if it is still true, and not at all if it is not.
 * The same while the account's address is not confirmed: nothing waits for it.
 */
async function queueDownAndUp(tx: Pick<Db, "execute">, ids: string[]): Promise<void> {
  await tx.execute(sql`
    WITH told AS (
      UPDATE care_sites s SET told_down = true, down_told_at = now()
       WHERE s.id IN (${list(ids)}) AND s.alerts AND s.status = 'down' AND NOT s.told_down AND ${ADDRESS_CONFIRMED}
         AND (s.down_told_at IS NULL OR s.down_told_at < now() - interval '30 minutes')
         AND (SELECT count(*) FROM care_alerts a
               WHERE a.site_id = s.id AND a.kind = 'down' AND a.created_at > now() - interval '1 day') < ${MAX_DOWN_ALERTS_A_DAY}
      RETURNING s.id, s.user_id, s.last_reason, s.status_since
    )
    INSERT INTO care_alerts (site_id, user_id, kind, detail)
    SELECT id, user_id, 'down', jsonb_build_object('reason', last_reason, 'since', status_since) FROM told`);
  await tx.execute(sql`
    WITH told AS (
      UPDATE care_sites s SET told_down = false
       WHERE s.id IN (${list(ids)}) AND s.status = 'up' AND s.told_down
      RETURNING s.id, s.user_id, s.status_since
    )
    INSERT INTO care_alerts (site_id, user_id, kind, detail)
    SELECT t.id, t.user_id, 'up', jsonb_build_object('until', t.status_since, 'since',
             (SELECT a.detail->'since' FROM care_alerts a WHERE a.site_id = t.id AND a.kind = 'down' ORDER BY a.created_at DESC LIMIT 1))
      FROM told t`);
}

// ─── Every day: the certificate ─────────────────────────────────────────────

async function checkCertificates(db: Db, plans: Entitlement[], run: RunTool, timeLeft: () => boolean): Promise<void> {
  while (timeLeft()) {
    const sites = await claim(db, plans, sql.raw("next_certificate_at"), sql`now() + interval '1 day'`, BATCH, sql`AND s.url LIKE 'https:%'`);
    await Promise.all(sites.map(async (site) => {
      const { hostname, port } = new URL(site.url);
      let leaf: { valid_from?: unknown; valid_to?: unknown } | undefined;
      try {
        leaf = (await run("ssl-certificate-chain", { host: hostname, port: Number(port || 443) })).leaf_certificate as typeof leaf;
      } catch {
        // degraded-ok: no certificate was read, which the retry in an hour below handles; a site that does not answer is the uptime check's to report.
      }
      const from = new Date(String(leaf?.valid_from));
      const to = new Date(String(leaf?.valid_to));
      if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
        await db.execute(sql`UPDATE care_sites SET next_certificate_at = now() + interval '1 hour' WHERE id = ${site.id}::uuid`);
        return;
      }
      await recordCertificate(db, site.id, to.toISOString(), certificateStage(from, to, new Date()));
    }));
    if (sites.length < BATCH) return;
  }
}

async function recordCertificate(db: Db, siteId: string, validTo: string, stage: number | null): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`UPDATE care_sites SET certificate_valid_to = ${validTo}::timestamptz, certificate_checked_at = now() WHERE id = ${siteId}::uuid`);
    if (stage === null) return;
    await tx.execute(sql`
      WITH told AS (
        UPDATE care_sites s SET certificate_told_to = certificate_valid_to, certificate_told_stage = ${stage}::int
         WHERE id = ${siteId}::uuid AND alerts AND ${ADDRESS_CONFIRMED}
           AND (certificate_told_to IS DISTINCT FROM certificate_valid_to OR certificate_told_stage > ${stage}::int)
        RETURNING id, user_id, certificate_valid_to
      )
      INSERT INTO care_alerts (site_id, user_id, kind, detail)
      SELECT id, user_id, 'certificate', jsonb_build_object('valid_to', certificate_valid_to) FROM told`);
  });
}

// ─── Every week: dead links and security settings of the page ───────────────

export interface WeeklyCheck {
  checked_at: string;
  links: { checked: number; broken: number; broken_links: Array<{ url: string; detail: string }> } | null;
  security: { grade: string; missing: string[] } | null;
  /** Why a part is missing, in the tool's own words. */
  problems: string[];
}

async function checkHealth(db: Db, plans: Entitlement[], run: RunTool, usable: Set<string>, timeLeft: () => boolean): Promise<void> {
  const tools = ["broken-link-check", "header-security-check"].filter((slug) => usable.has(slug));
  while (tools.length && timeLeft()) {
    const sites = await claim(db, plans, sql.raw("next_health_at"), sql`now() + interval '7 days'`, HEALTH_BATCH);
    await Promise.all(sites.map(async (site) => {
      const result: WeeklyCheck = { checked_at: new Date().toISOString(), links: null, security: null, problems: [] };
      for (const slug of tools) {
        try {
          const o = (await run(slug, { url: site.url })) as any;
          if (slug === "broken-link-check") {
            result.links = {
              checked: o.checked_count, broken: o.broken_count,
              broken_links: (o.broken_links as any[]).slice(0, 20).map((l) => ({ url: String(l.url).slice(0, 500), detail: l.detail })),
            };
          } else {
            result.security = { grade: o.grade, missing: (o.missing as any[]).map((m) => m.header) };
          }
        } catch (err) {
          result.problems.push((err instanceof Error ? err.message : String(err)).slice(0, 300));
        }
      }
      const again = result.links || result.security ? sql`` : sql`, next_health_at = now() + interval '1 day'`;
      await db.execute(sql`UPDATE care_sites SET health = ${json(result)} ${again} WHERE id = ${site.id}::uuid`);
    }));
    if (sites.length < HEALTH_BATCH) return;
  }
}
