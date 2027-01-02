/**
 * Puts new tools on sale the day they pass, and takes them off again when they
 * fail (DEC-20270102-B). The rule is lib/same-day-launch.ts; this reads the
 * evidence, makes the one real call and writes the outcome.
 *
 * Runs every 15 minutes. One instance at a time: an advisory lock, and every
 * write repeats its conditions, so a takedown by a person or by the quality
 * floor in between always wins. Armed by CAPABILITY_PROMOTION_ENFORCE, like the
 * older promotion job; without it nothing is called or changed.
 *
 * What it writes to health_monitor_events:
 *   tool_version          first_seen               when a new version of a hidden tool is first seen
 *   launch_call           passed | failed          the real call, with its transaction
 *   capability_promotion  promoted[_with_x402]     on sale, details.rule names the decision
 *   capability_promotion  taken_off_failed_tests   off sale again
 *   launch_hold           outage                   most tools get no answer together; only wrong answers take one off
 */
import { and, eq, isNull, sql as dsql } from "drizzle-orm";
import postgres from "postgres";
import { getDb } from "../db/index.js";
import { capabilities, healthMonitorEvents } from "../db/schema.js";
import { alertOnce } from "../lib/alert-once.js";
import { getDataAccess } from "../lib/data-access.js";
import { shouldExecuteAsync } from "../lib/execution-routing.js";
import { registerJobSync } from "../lib/job-coordinator.js";
import { makeLaunchCall, type LaunchCallResult } from "../lib/launch-call.js";
import { reviewForLaunch, type LaunchReview } from "../lib/launch-review.js";
import { logError, logWarn } from "../lib/log.js";
import {
  failedTwiceInARow,
  failingTogether,
  isNewTool,
  nextStep,
  outsideOutage,
  SAME_DAY_CONFIG,
  SAME_DAY_RULE,
  TAKEN_OFF,
  whyNotCovered,
  type ScheduledSuite,
  type ToolOnSale,
  type WaitingTool,
} from "../lib/same-day-launch.js";
import { toolVersion } from "../lib/tool-version.js";
import { sourceTermsFor } from "../lib/vendor-terms.js";
import { isEnforceMode, LISTING_EVENT_MATCH_SQL } from "./capability-promotion.js";
import { gotNoAnswer } from "./known-answer-streak.js";

const JOB = "same-day-launch";
const HOLD = "launch_hold";
const DAY_MS = 24 * 60 * 60 * 1000;
const INTERVAL_MS = 15 * 60 * 1000;
const STARTUP_DELAY_MS = 5 * 60 * 1000;
const ADVISORY_LOCK_ID = 20270102;
/** Enough to look past a run of results that were our own failures. */
const RESULTS_PER_TEST = 30;

/** Inside an UPDATE of capabilities. */
const LATEST_LISTING_EVENT_ID = `(
  SELECT e.id FROM health_monitor_events e
  WHERE e.capability_slug = capabilities.slug AND ${LISTING_EVENT_MATCH_SQL}
  ORDER BY e.created_at DESC LIMIT 1)`;

interface ToolRow {
  slug: string;
  created_at: Date | string;
  is_active: boolean;
  visible: boolean;
  lifecycle_state: string;
  deactivation_reason: string | null;
  marketplace_eligible: boolean | null;
  maintenance_class: string | null;
  price_cents: number;
  is_free_tier: boolean | null;
  has_x402_method: boolean;
  avg_latency_ms: number | null;
  breaker_state: string | null;
  last_event_id: string | null;
  last_event: string | null;
  last_event_at: Date | string | null;
  launched_by_rule: boolean;
}

/** Hidden tools, and the tools this rule has put on sale. */
const TOOLS_SQL = `
  SELECT c.slug, c.created_at, c.is_active, c.visible, c.lifecycle_state, c.deactivation_reason,
         c.marketplace_eligible, c.maintenance_class, c.price_cents, c.is_free_tier,
         (c.x402_method IS NOT NULL) AS has_x402_method, c.avg_latency_ms,
         h.state AS breaker_state,
         le.id AS last_event_id, le.action_taken AS last_event, le.created_at AS last_event_at,
         rule.launched AS launched_by_rule
  FROM capabilities c
  LEFT JOIN source_health h ON h.capability_slug = c.slug
  LEFT JOIN LATERAL (
    SELECT e.id, e.action_taken, e.created_at FROM health_monitor_events e
    WHERE e.capability_slug = c.slug AND ${LISTING_EVENT_MATCH_SQL}
    ORDER BY e.created_at DESC LIMIT 1
  ) le ON true
  CROSS JOIN LATERAL (
    SELECT EXISTS (
      SELECT 1 FROM health_monitor_events e
      WHERE e.capability_slug = c.slug AND e.event_type = 'capability_promotion'
        AND e.action_taken LIKE 'promoted%' AND e.details->>'rule' = '${SAME_DAY_RULE}'
    ) AS launched
  ) rule
  WHERE c.is_active = true AND (c.visible = false OR rule.launched)
  ORDER BY c.created_at, c.slug`;

const SUITES_SQL = `
  SELECT ts.id, ts.test_name, ts.test_type, r.passed, r.executed_at, r.failure_reason, r.failure_classification, r.lookup_failed
  FROM test_suites ts
  LEFT JOIN LATERAL (
    SELECT tr.passed, tr.executed_at, tr.failure_reason, tr.failure_classification,
           tr.actual_output->>'tier_2_status' = 'upstream_unavailable' AS lookup_failed
    FROM test_results tr WHERE tr.test_suite_id = ts.id
    ORDER BY tr.executed_at DESC LIMIT ${RESULTS_PER_TEST}
  ) r ON true
  WHERE ts.capability_slug = $1 AND ts.active = true
    AND ts.scheduled_testing_eligible = true AND ts.test_type <> 'piggyback'
  ORDER BY ts.id, r.executed_at DESC`;

export interface SameDayDeps {
  call: (slug: string) => Promise<LaunchCallResult>;
  version: (slug: string, priceCents: number) => string | null;
  review: (slug: string) => Promise<LaunchReview>;
}

export interface SameDayOutcome {
  outcome: string;
  launched: string[];
  takenOff: string[];
  held: Array<{ slug: string; reason: string }>;
}

export async function runSameDayLaunchOnce(
  deps: SameDayDeps = { call: makeLaunchCall, version: toolVersion, review: (slug) => reviewForLaunch(getDb(), slug) },
): Promise<SameDayOutcome> {
  const result: SameDayOutcome = { outcome: "ok", launched: [], takenOff: [], held: [] };
  const connStr = process.env.DATABASE_URL;
  if (!connStr) return { ...result, outcome: "skipped-no-db" };
  if (!isEnforceMode()) return { ...result, outcome: "skipped-not-armed" };
  // Its own connection: the lock lives as long as the session does.
  const sql = postgres(connStr, { max: 1 });
  try {
    const [{ acquired }] = await sql<{ acquired: boolean }[]>`SELECT pg_try_advisory_lock(${ADVISORY_LOCK_ID}) AS acquired`;
    if (!acquired) return { ...result, outcome: "skipped-lock-busy" };
    try {
      const tools = await sql.unsafe<ToolRow[]>(TOOLS_SQL);
      const suitesOf = async (slug: string): Promise<ScheduledSuite[]> => {
        const rows = await sql.unsafe<Array<{
          id: string; test_name: string; test_type: string; passed: boolean | null; executed_at: Date | string | null;
          failure_reason: string | null; failure_classification: string | null; lookup_failed: boolean | null;
        }>>(SUITES_SQL, [slug]);
        const suites = new Map<string, ScheduledSuite>();
        for (const r of rows) {
          const suite = suites.get(r.id) ?? { id: r.id, name: r.test_name, type: r.test_type, results: [] };
          suites.set(r.id, suite);
          if (r.executed_at !== null) {
            suite.results.push({
              passed: r.passed === true,
              executedAt: new Date(r.executed_at),
              failureReason: r.failure_reason,
              failureClassification: r.failure_classification,
              noAnswer: r.passed !== true && gotNoAnswer({ ...r, passed: false }),
            });
          }
        }
        return [...suites.values()];
      };

      // Off sale first, so a broken tool never waits for a batch of launches.
      const [{ held_at }] = await sql.unsafe<Array<{ held_at: Date | string | null }>>(
        `SELECT MAX(created_at) AS held_at FROM health_monitor_events WHERE event_type = '${HOLD}'`);
      const onSale: Array<ToolOnSale & { tool: ToolRow }> = [];
      for (const tool of tools.filter((x) => x.visible && x.launched_by_rule)) {
        try {
          const suites = (await suitesOf(tool.slug)).map((s) => ({ ...s, results: outsideOutage(s.results, new Date(held_at ?? 0)) }));
          onSale.push({ tool, suites, since: new Date(tool.last_event_at ?? 0) });
        } catch (err) {
          logError("same-day-launch-tool-failed", err, { slug: tool.slug });
        }
      }
      const outage = failingTogether(onSale);
      if (outage) {
        // Failures without an answer so far stop counting, or tools would come off one by one as the rest recover.
        await getDb().insert(healthMonitorEvents).values({
          eventType: HOLD, tier: 2, actionTaken: "outage", details: { rule: SAME_DAY_RULE },
        });
      }
      for (const { tool, suites, since } of onSale) {
        try {
          const failed = suites
            .map((s) => outage ? { ...s, results: outsideOutage(s.results, new Date()) } : s)
            .filter((s) => failedTwiceInARow(s.results, since));
          if (failed.length > 0 && await takeOff(tool, failed)) result.takenOff.push(tool.slug);
        } catch (err) {
          logError("same-day-launch-tool-failed", err, { slug: tool.slug });
        }
      }
      await tellWhatHappened(sql);

      const [{ n }] = await sql.unsafe<Array<{ n: number }>>(`
        SELECT COUNT(*)::int AS n FROM health_monitor_events
        WHERE event_type = 'capability_promotion' AND action_taken LIKE 'promoted%'
          AND details->>'rule' = '${SAME_DAY_RULE}' AND created_at > NOW() - INTERVAL '24 hours'`);
      let left = SAME_DAY_CONFIG.maxLaunchesPerDay - n;

      for (const t of tools) {
        const tool = toWaitingTool(t);
        if (tool.visible || !isNewTool(tool)) continue;
        const notOurs = whyNotCovered(tool, new Date());
        if (notOurs !== null) {
          result.held.push({ slug: t.slug, reason: notOurs });
          continue;
        }
        try {
          const { problem: reviewProblem, tests } = await deps.review(t.slug);
          const running = deps.version(t.slug, t.price_cents);
          const version = running === null ? null : `${running}:${tests}`;
          const versionSince = version === null ? null : await firstSeen(sql, t.slug, version);
          const suites = await suitesOf(t.slug);
          const calls = (await sql.unsafe<Array<{ created_at: Date | string; action_taken: string }>>(`
            SELECT created_at, action_taken FROM health_monitor_events
            WHERE event_type = 'launch_call' AND capability_slug = $1
            ORDER BY created_at DESC LIMIT 20`, [t.slug]))
            .map((c) => ({ at: new Date(c.created_at), passed: c.action_taken === "passed" }));

          let step = nextStep(tool, { suites, reviewProblem, versionSince, calls }, new Date());
          if ((step.action === "call" || step.action === "launch") && left <= 0) {
            step = { action: "hold", reason: `${SAME_DAY_CONFIG.maxLaunchesPerDay} tools already went on sale in the last 24 hours` };
            await alertOnce(`${JOB}:brake`, DAY_MS, {
              severity: "warning",
              subject: "New tools are waiting: the daily limit for launches is reached",
              body: `${SAME_DAY_CONFIG.maxLaunchesPerDay} tools went on sale in 24 hours, which is the brake in ${SAME_DAY_RULE}. The rest go on sale as the day passes. If you did not expect that many, look at the capability_promotion events.`,
            });
          }
          if (step.action === "call") {
            const call = await deps.call(t.slug);
            const at = new Date();
            await getDb().insert(healthMonitorEvents).values({
              eventType: "launch_call",
              capabilitySlug: t.slug,
              tier: 1,
              actionTaken: call.passed ? "passed" : "failed",
              details: { rule: SAME_DAY_RULE, version, transaction_id: call.transactionId, reason: call.reason?.slice(0, 500) ?? null },
            });
            step = nextStep(tool, { suites, reviewProblem, versionSince, calls: [{ at, passed: call.passed }, ...calls] }, at);
          }
          if (step.action === "launch") {
            // The real call takes time, and a backfill may have changed the stored tests meanwhile.
            const again = await deps.review(t.slug);
            if (again.problem !== null || again.tests !== tests) step = { action: "hold", reason: again.problem ?? "its stored tests changed while it was being tried" };
          }
          if (step.action === "launch" && await putOnSale(t, step.reason, version)) {
            result.launched.push(t.slug);
            left--;
          } else if (step.action === "hold") {
            result.held.push({ slug: t.slug, reason: step.reason });
          }
        } catch (err) {
          // One tool's fault must not hold up the others.
          logError("same-day-launch-tool-failed", err, { slug: t.slug });
        }
      }
      logWarn("same-day-launch-tick", "new tools evaluated", { ...result });
      return result;
    } finally {
      await sql`SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID})`.catch((err) => logError("same-day-launch-unlock-failed", err));
    }
  } catch (err) {
    logError("same-day-launch-failed", err);
    return { ...result, outcome: "error" };
  } finally {
    await sql.end({ timeout: 5 }).catch((err) => logError("same-day-launch-sql-end-failed", err));
  }
}

function toWaitingTool(t: ToolRow): WaitingTool {
  return {
    slug: t.slug,
    createdAt: new Date(t.created_at),
    isActive: t.is_active,
    visible: t.visible,
    lifecycleState: t.lifecycle_state,
    deactivationReason: t.deactivation_reason,
    marketplaceEligible: t.marketplace_eligible === true,
    maintenanceClass: t.maintenance_class,
    sourceTerms: sourceTermsFor(t.slug, getDataAccess(t.slug)?.lane),
    breakerState: t.breaker_state,
    lastListingEvent: t.last_event,
    lastListingEventAt: t.last_event_at === null ? null : new Date(t.last_event_at),
  };
}

/** When the running version was first seen. Records it when the last one seen was another. */
async function firstSeen(sql: postgres.Sql, slug: string, version: string): Promise<Date> {
  const [last] = await sql.unsafe<Array<{ version: string; created_at: Date | string }>>(`
    SELECT details->>'version' AS version, created_at FROM health_monitor_events
    WHERE event_type = 'tool_version' AND capability_slug = $1
    ORDER BY created_at DESC LIMIT 1`, [slug]);
  if (last?.version === version) return new Date(last.created_at);
  const [row] = await getDb().insert(healthMonitorEvents).values({
    eventType: "tool_version",
    capabilitySlug: slug,
    tier: 1,
    actionTaken: "first_seen",
    details: { rule: SAME_DAY_RULE, version },
  }).returning({ createdAt: healthMonitorEvents.createdAt });
  return row.createdAt;
}

const sameListingEvent = (t: ToolRow) =>
  dsql`${dsql.raw(LATEST_LISTING_EVENT_ID)} IS NOT DISTINCT FROM ${t.last_event_id}::uuid`;

const changedOne = (res: unknown): boolean =>
  ((res as { count?: number }).count ?? (res as { rowCount?: number }).rowCount ?? 0) === 1;

/** Repeats every condition of the row, and writes the event with the change or not at all. */
async function putOnSale(t: ToolRow, reason: string, version: string | null): Promise<boolean> {
  const x402 = t.has_x402_method && t.is_free_tier !== true && !shouldExecuteAsync(t.avg_latency_ms, t.slug);
  return getDb().transaction(async (tx) => {
    const res = await tx.update(capabilities)
      .set({ lifecycleState: "active", visible: true, x402Enabled: x402, updatedAt: new Date() })
      .where(and(
        eq(capabilities.slug, t.slug),
        eq(capabilities.isActive, true),
        eq(capabilities.visible, false),
        eq(capabilities.marketplaceEligible, true),
        eq(capabilities.lifecycleState, t.lifecycle_state),
        eq(capabilities.priceCents, t.price_cents),
        isNull(capabilities.deactivationReason),
        dsql`${capabilities.maintenanceClass} IS NOT DISTINCT FROM ${t.maintenance_class}`,
        dsql`NOT EXISTS (SELECT 1 FROM source_health h WHERE h.capability_slug = ${t.slug} AND h.state <> 'closed')`,
        sameListingEvent(t),
      ));
    if (!changedOne(res)) {
      logWarn("same-day-launch-raced", "the tool changed while it was being evaluated; left hidden", { slug: t.slug });
      return false;
    }
    await tx.insert(healthMonitorEvents).values({
      eventType: "capability_promotion",
      capabilitySlug: t.slug,
      tier: 2,
      actionTaken: x402 ? "promoted_with_x402" : "promoted",
      details: { mode: "enforce", rule: SAME_DAY_RULE, dec: SAME_DAY_RULE, version, enable_x402: x402, reason, again: t.last_event === TAKEN_OFF },
    });
    return true;
  });
}

async function takeOff(t: ToolRow, failed: ScheduledSuite[]): Promise<boolean> {
  const why = failed[0].results.find((r) => !r.passed)?.failureReason?.slice(0, 300) ?? "no reason recorded";
  return getDb().transaction(async (tx) => {
    const res = await tx.update(capabilities)
      .set({ visible: false, x402Enabled: false, updatedAt: new Date() })
      .where(and(eq(capabilities.slug, t.slug), eq(capabilities.visible, true), sameListingEvent(t)));
    if (!changedOne(res)) return false;
    await tx.insert(healthMonitorEvents).values({
      eventType: "capability_promotion",
      capabilitySlug: t.slug,
      tier: 2,
      actionTaken: TAKEN_OFF,
      details: { mode: "enforce", rule: SAME_DAY_RULE, dec: SAME_DAY_RULE, tests: failed.map((s) => s.name), reason: why },
    });
    return true;
  });
}

/**
 * Tells about every recent takedown and outage. Every tick goes over them
 * again: alertOnce lets each through once, and a send that failed is tried
 * again. One alert per takedown, one a day for outages. An event leaves this
 * list (23 hours) before alertOnce forgets that it was told (a day).
 */
async function tellWhatHappened(sql: postgres.Sql): Promise<void> {
  const events = await sql.unsafe<Array<{ id: string; event_type: string; capability_slug: string; details: { tests: string[]; reason: string } }>>(`
    SELECT id, event_type, capability_slug, details FROM health_monitor_events
    WHERE (event_type = '${HOLD}' OR (event_type = 'capability_promotion' AND action_taken = '${TAKEN_OFF}'))
      AND created_at > NOW() - INTERVAL '23 hours'
    ORDER BY created_at`);
  for (const e of events) {
    const outage = e.event_type === HOLD;
    await alertOnce(`${JOB}:${outage ? "outage" : e.id}`, DAY_MS, outage ? {
      severity: "critical",
      subject: "Most new tools on sale fail their tests together, without an answer: they stay on sale",
      body: `This looks like a fault of ours (outgoing network, name lookup or a deploy), not of each tool, so their failures so far do not count. A tool that gives wrong answers still comes off. If they all keep failing, they stay on sale: find the fault, or unpublish by hand.`,
    } : {
      severity: "warning",
      subject: `${e.capability_slug} was taken off sale: a test failed twice in a row`,
      body: `Failed twice in a row: ${e.details.tests.join(", ")}.\nLast reason: ${e.details.reason}\n\nIt is hidden from the API, x402 and search. It goes back on sale by itself once every test has passed three times in a row and one real call has succeeded (${SAME_DAY_RULE}).`,
    }).catch((err) => logError("same-day-launch-alert-failed", err, { event: e.id }));
  }
}

export function startSameDayLaunch(): void {
  registerJobSync({
    name: JOB,
    intervalMs: INTERVAL_MS,
    startupDelayMs: STARTUP_DELAY_MS,
    // A batch of 15 real calls, each at most about a minute.
    leaseMs: 30 * 60 * 1000,
    handler: () => runSameDayLaunchOnce(),
  });
}
