import { noteJobFailure } from "../lib/job-run-context.js";
/**
 * Self-Healing Invariant Checker
 *
 * Detects data inconsistencies in the trust/SQS pipeline and either
 * auto-heals them (Tier 1) or logs alerts (Tier 2).
 *
 * Runs every 2 hours + once 60s after startup.
 *
 * Tier 1 (auto-heal): re-persists scores when test results exist but DB columns are stale
 * Tier 2 (alert only): flags structural issues that need human attention
 *
 * Rate limit: max 20 items processed per check per run.
 */

import { sql, eq, and, or, inArray, asc, isNull, isNotNull, desc } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities, solutions, solutionSteps, testResults, testSuites, sourceHealth, healthMonitorEvents } from "../db/schema.js";
import { logHealthEvent } from "../lib/health-monitor.js";
import { sendAlert } from "../lib/alerting.js";
import { alertOnce } from "../lib/alert-once.js";
import { randomUUID } from "node:crypto";
import { log, logError, logWarn } from "../lib/log.js";
import { registerJobSync } from "../lib/job-coordinator.js";
import {
  classifyTransactionFailure,
  type TransactionFailureClass,
} from "../lib/transaction-failure-taxonomy.js";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { load as loadYaml } from "js-yaml";
import { findFixtureDrift, type ManifestFixture, type SuiteRow } from "../lib/fixture-drift.js";
import { classifyDriftCause } from "../lib/drift-cause.js";

const CHECK_INTERVAL_MS = 2 * 60 * 60 * 1000; // 2 hours
const STARTUP_DELAY_MS = 60_000; // 60 seconds
const MAX_ITEMS_PER_CHECK = 20;

let _running = false;

// ─── Main entry point ───────────────────────────────────────────────────────

/** Tier-1 invariant findings page a person at most this often per finding. */
const INVARIANT_PAGE_COOLDOWN_MS = 24 * 60 * 60 * 1000;

export async function runInvariantChecks(): Promise<void> {
  const start = Date.now();
  const runId = randomUUID();
  const jobLog = log.child({ job: "invariant-checker", job_run_id: runId });
  let healed = 0;
  let alerts = 0;
  let checked = 0;

  // Fetch provider health once at the start — used by Check 5 to distinguish
  // provider outages from code bugs (avoids N false "CODE BUG" alerts when
  // a single provider like Browserless goes down)
  let unhealthyCapabilities = new Set<string>();
  try {
    const { runDependencyHealthChecks } = await import("../lib/dependency-health.js");
    const { getActiveProviders } = await import("../lib/dependency-manifest.js");
    const providerHealth = await runDependencyHealthChecks();
    for (const provider of getActiveProviders()) {
      const health = providerHealth[provider.name];
      if (health && !health.healthy) {
        for (const cap of provider.capabilities) {
          unhealthyCapabilities.add(cap);
        }
      }
    }
  } catch (err) {
    noteJobFailure();
    jobLog.warn(
      { label: "invariant-provider-health-fetch-failed", err: err instanceof Error ? err.message : String(err) },
      "invariant-provider-health-fetch-failed",
    );
  }

  // Checks 1, 2, 4 retired with the SQS engine (DEC-20260503-B): score
  // persistence drift, solution score sanity, and freshness decay drift
  // all keyed on the dual-profile/matrix substrate. Check 3 (orphaned
  // solution steps) is retained but its matrix_sqs criterion is removed.

  try {
    const r3 = await checkOrphanedSolutionSteps();
    alerts += r3.alerts;
    checked += r3.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-3-failed", check: "orphaned-steps", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-3-failed");
  }

  try {
    const r6 = await checkPartialQuarantineState(jobLog);
    alerts += r6.alerts;
    checked += r6.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-6-failed", check: "partial-quarantine", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-6-failed");
  }

  // Correlated failure detection deferred (lived inside the CHECK 4 block
  // that was retired with the SQS engine; the function definition went
  // with it). Re-implement as part of the source_health build-out (PR2+).

  try {
    const r5 = await checkAlgorithmicCorrectnessFloor(unhealthyCapabilities);
    alerts += r5.alerts;
    checked += r5.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-5-failed", check: "algorithmic-correctness-floor", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-5-failed");
  }

  try {
    const r6 = await checkBrokenSolutions();
    alerts += r6.alerts;
    checked += r6.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-6-failed", check: "broken-solution-integrity", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-6-failed");
  }

  try {
    const r7 = await checkMigrationCompleteness();
    alerts += r7.alerts;
    checked += r7.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-7-failed", check: "migration-completeness", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-7-failed");
  }

  try {
    const r8 = await checkDataSourceCompleteness();
    alerts += r8.alerts;
    checked += r8.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-8-failed", check: "data-source-completeness", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-8-failed");
  }

  try {
    const r9 = await checkFreeTierCircuitBreakers();
    alerts += r9.alerts;
    checked += r9.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-9-failed", check: "free-tier-breakers", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-9-failed");
  }

  try {
    const r10 = await checkSuspendedCapabilityTTL();
    healed += r10.healed;
    alerts += r10.alerts;
    checked += r10.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-10-failed", check: "suspended-ttl", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-10-failed");
  }

  try {
    const r11 = await checkFixtureQuality();
    alerts += r11.alerts;
    checked += r11.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-11-failed", check: "fixture-quality", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-11-failed");
  }

  try {
    const r12 = await checkComplianceProfileCompleteness();
    alerts += r12.alerts;
    checked += r12.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-12-failed", check: "compliance-profile-completeness", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-12-failed");
  }

  try {
    const r13 = await checkLyingBreakers();
    alerts += r13.alerts;
    checked += r13.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-13-failed", check: "lying-breakers", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-13-failed");
  }

  try {
    const r14 = await checkFixtureInputDrift();
    alerts += r14.alerts;
    checked += r14.checked;
  } catch (err) {
    noteJobFailure();
    jobLog.error({ label: "invariant-check-14-failed", check: "fixture-input-drift", err: err instanceof Error ? { message: err.message, stack: err.stack } : err }, "invariant-check-14-failed");
  }

  // Log provider outage summary if any capabilities were skipped
  if (unhealthyCapabilities.size > 0) {
    try {
      const { getActiveProviders } = await import("../lib/dependency-manifest.js");
      const { runDependencyHealthChecks: _ } = await import("../lib/dependency-health.js");
      const affectedProviders = getActiveProviders()
        .filter((p) => p.capabilities.some((c) => unhealthyCapabilities.has(c)))
        .map((p) => `${p.displayName} (${p.capabilities.length} capabilities)`)
        .join(", ");
      jobLog.warn(
        { label: "invariant-check-5-skipped", skipped_count: unhealthyCapabilities.size, affected_providers: affectedProviders },
        "invariant-check-5-skipped",
      );
    } catch {}
  }

  const elapsed = ((Date.now() - start) / 1000).toFixed(1);

  jobLog.info(
    { label: "invariant-run-complete", healed, alerts, checked, elapsed_sec: Number(elapsed) },
    "invariant-run-complete",
  );
}

export function startInvariantChecker(): void {
  if (_running) return;
  _running = true;

  log.info(
    { label: "invariant-started", interval_ms: CHECK_INTERVAL_MS, startup_delay_ms: STARTUP_DELAY_MS },
    "invariant-started",
  );

  // WP10 (CR-08): cadence moved into `job_schedule`. This job holds no
  // advisory lock, so before WP10 two overlapping processes could both run it;
  // the coordinator's lease now provides the exclusion as a side effect.
  registerJobSync({
    name: "invariant-checker",
    intervalMs: CHECK_INTERVAL_MS,
    startupDelayMs: STARTUP_DELAY_MS,
    handler: runInvariantChecks,
  });

}



// ─── CHECK 3: Orphaned solution steps (Tier 2 — ALERT ONLY) ─────────────────

async function checkOrphanedSolutionSteps(): Promise<{ alerts: number; checked: number }> {
  const db = getDb();

  // Find solution steps where the capability is missing or inactive.
  // The matrix_sqs criterion was removed with the SQS engine (DEC-20260503-B).
  const orphaned = await db.execute(sql`
    SELECT ss.solution_id,
           s.slug AS solution_slug,
           ss.capability_slug,
           c.is_active,
           c.lifecycle_state
    FROM solution_steps ss
    INNER JOIN solutions s ON s.id = ss.solution_id AND s.is_active = true
    LEFT JOIN capabilities c ON c.slug = ss.capability_slug
    WHERE c.slug IS NULL
       OR c.is_active = false
    LIMIT ${MAX_ITEMS_PER_CHECK}
  `);

  const rows = (Array.isArray(orphaned) ? orphaned : (orphaned as any)?.rows ?? []) as Array<{
    solution_slug: string;
    capability_slug: string;
    is_active: boolean | null;
    lifecycle_state: string | null;
  }>;

  if (rows.length === 0) return { alerts: 0, checked: 1 };

  // Group by solution for cleaner logging
  const bySolution = new Map<string, string[]>();
  for (const r of rows) {
    const list = bySolution.get(r.solution_slug) ?? [];
    list.push(r.capability_slug);
    bySolution.set(r.solution_slug, list);
  }

  for (const [solSlug, capSlugs] of bySolution) {
    await logHealthEvent({
      eventType: "invariant_alert",
      tier: 2,
      actionTaken: `Solution ${solSlug} has ${capSlugs.length} orphaned/unscored step(s): ${capSlugs.join(", ")}`,
      details: {
        check: "orphaned_solution_steps",
        solutionSlug: solSlug,
        orphanedSlugs: capSlugs,
      },
    });
  }

  // Also check for inactive solutions where all steps are now active (reactivation candidates)
  const reactivationCandidates = await db.execute(sql`
    SELECT DISTINCT s.slug, s.name,
      COUNT(ss.id)::text AS step_count,
      COUNT(*) FILTER (WHERE c.is_active = true)::text AS active_step_count
    FROM solutions s
    INNER JOIN solution_steps ss ON ss.solution_id = s.id
    LEFT JOIN capabilities c ON c.slug = ss.capability_slug
    WHERE s.is_active = false
    GROUP BY s.slug, s.name
    HAVING COUNT(*) FILTER (WHERE c.is_active = true) = COUNT(ss.id)
  `);

  const reactivationRows = (Array.isArray(reactivationCandidates)
    ? reactivationCandidates
    : (reactivationCandidates as any)?.rows ?? []) as Array<{
    slug: string;
    name: string;
    step_count: string;
    active_step_count: string;
  }>;

  if (reactivationRows.length > 0) {
    const slugs = reactivationRows.map((r) => r.slug);
    log.info(
      { label: "invariant-check-3-reactivation-candidates", count: slugs.length, slugs },
      "invariant-check-3-reactivation-candidates",
    );
    await logHealthEvent({
      eventType: "invariant_alert",
      tier: 3,
      actionTaken: `${slugs.length} inactive solution(s) have all steps active — candidates for reactivation via onCapabilityReactivated`,
      details: {
        check: "reactivation_candidates",
        solutions: reactivationRows.map((r) => ({ slug: r.slug, name: r.name, steps: parseInt(r.step_count, 10) })),
      },
    });
  }

  return { alerts: bySolution.size + (reactivationRows.length > 0 ? 1 : 0), checked: 1 };
}

// ─── CHECK 5: Algorithmic correctness floor (Tier 1 — CRITICAL ALERT) ───────
// A capability's known-answer suite failing is a code defect — but only when
// the failures are the capability's own doing.
//
// The original premise here was "pure algorithmic capabilities have zero
// environmental variability, so correctness below 85% is definitionally a code
// defect". That is false, and 2026-08-17 measured the cost: ten capabilities
// were reported at "correctness 0%" every ~36 minutes for over 24 hours —
// roughly 400 Tier-1 alerts a day — while every one of them answered correctly
// in production when called directly. `transparency_tag = 'algorithmic'`
// describes how an answer is DERIVED (deterministically, not by an LLM); it
// says nothing about whether the capability makes a network call.
// `swedish-company-data` is algorithmic and calls a Swedish registry;
// `us-court-search` is algorithmic and calls CourtListener.
//
// So the failures being counted included: a test-budget guard whose own
// message says "Customer traffic is unaffected", an expired vendor token
// (HTTP 403), upstream 5xx from the Gazette and PageSpeed APIs, GDELT 429s,
// and plain timeouts. None of those is a correctness signal, and burying the
// real ones under 400 daily false alarms is how a genuine break goes unseen.
//
// The fix: environmental failures leave the denominator entirely, and are
// reported separately (Tier 2) rather than silently dropped — the signal moves,
// it does not disappear. Failures that ARE the capability's own — a missing
// guaranteed field, an all-null response, a wrong value — still count in full,
// which is why this change silences six capabilities and keeps seven.
//
// Classification reuses lib/transaction-failure-taxonomy.ts rather than growing
// a third parallel list of error strings. That module is pure string
// classification with no transaction coupling, and it answers exactly the
// question asked here: is this failure ours, or the world's?

/** One known-answer result, as the correctness check reads it. */
export interface CorrectnessTestRow {
  test_name: string;
  passed: boolean;
  failure_reason: string | null;
}

/**
 * Failure classes that are the world's doing, not the capability's, and so
 * cannot be evidence about its correctness.
 *
 * - `upstream` — vendor 5xx/429, and the test-budget guard, whose message says
 *   in as many words that customer traffic is unaffected.
 * - `config`   — a credential of ours is missing or rejected. Real, and a
 *   different problem with a different owner; the dependency-health check is
 *   where it belongs.
 * - `timeout`  — a deadline, not a wrong answer.
 *
 * `caller_input`, `target_blocked` and `policy_blocked` are deliberately absent: a known-answer
 * fixture is our own input, so "the caller sent something bad" means we wrote
 * a bad fixture. That is ours to fix and it keeps counting.
 */
export const ENVIRONMENTAL_FAILURE_CLASSES: ReadonlySet<TransactionFailureClass> = new Set<
  TransactionFailureClass
>(["upstream", "config", "own_account", "timeout"]);

export function isEnvironmentalFailure(reason: string | null | undefined): boolean {
  // The cost-control gate refused to run a paid tool for a test, so the tool
  // never executed. Not a class of its own: cost-control-refusal-accounting.test.ts
  // pins the taxonomy result on purpose. On 2026-10-31 one test run raised
  // "correctness 0%" twelve times across two working search tools this way.
  if (reason?.includes("refuses invocation from context kind")) return true;
  return ENVIRONMENTAL_FAILURE_CLASSES.has(classifyTransactionFailure(reason));
}

/**
 * Split a window of known-answer results into what it says about the
 * capability and what it says about the world.
 *
 * The rate's denominator is `passed + attributable` — environmental results
 * leave entirely rather than counting as passes. Counting them as passes would
 * be worse than the bug being fixed: a capability that is genuinely broken
 * while its upstream is also flaky would be flattered into looking fine.
 */
export function scoreCorrectness(rows: readonly CorrectnessTestRow[]): {
  passed: number;
  attributableFailures: CorrectnessTestRow[];
  environmentalFailures: CorrectnessTestRow[];
  /** 0–100, or null when nothing in the window was judgeable. */
  correctnessRate: number;
} {
  const passed = rows.filter((r) => r.passed).length;
  const failures = rows.filter((r) => !r.passed);
  const environmentalFailures = failures.filter((r) => isEnvironmentalFailure(r.failure_reason));
  const attributableFailures = failures.filter((r) => !isEnvironmentalFailure(r.failure_reason));
  const denominator = passed + attributableFailures.length;
  return {
    passed,
    attributableFailures,
    environmentalFailures,
    correctnessRate: denominator === 0 ? 100 : Math.round((passed / denominator) * 100),
  };
}

function describeFailures(rows: readonly CorrectnessTestRow[], limit = 5): string[] {
  return rows
    .map((r) => `"${r.test_name}": ${r.failure_reason ?? "no reason recorded"}`)
    .slice(0, limit);
}

/**
 * Whether any environmental failure in the window is newer than the last
 * time this capability's environmental-only finding was reported.
 *
 * The check runs every 2 hours over a 12-hour window, so without this one
 * failure is re-reported up to six times. Measured 2026-10-26 over the
 * preceding week: ~104 such alerts across five capabilities, almost every one
 * a single timeout or 429 re-raised every run, with no customer behind any of
 * them — the steady low-rate noise in which a real one goes unread. A new
 * failure still reports, so a continuing outage keeps saying so.
 */
export function hasUnreportedFailure(
  failureTimes: readonly (string | Date)[],
  lastReportedAt: string | Date | null,
): boolean {
  if (failureTimes.length === 0) return false;
  if (lastReportedAt == null) return true;
  const last = new Date(lastReportedAt).getTime();
  // An unreadable timestamp must not silence a capability for good.
  if (Number.isNaN(last)) return true;
  return failureTimes.some((t) => new Date(t).getTime() > last);
}

/**
 * Every failure in the window was environmental. Report it at Tier 2 so the
 * signal moves rather than disappearing — a capability whose upstream has been
 * down for twelve hours is still something an operator should see, just not
 * under a heading that says its code is wrong. Each failure is reported once
 * (`hasUnreportedFailure`), not once per run that can still see it.
 */
async function reportEnvironmentalOnly(
  cap: { slug: string; name: string },
  environmentalFailures: readonly (CorrectnessTestRow & { executed_at: string | Date })[],
  windowHours: number,
): Promise<void> {
  if (environmentalFailures.length === 0) return;
  // A failed lookup reports anyway: the signal moves, it does not disappear,
  // and one capability's lookup must not abort the check for the rest.
  let lastReportedAt: string | Date | null = null;
  try {
    const lastReport = (await getDb().execute(sql`
      SELECT MAX(created_at) AS last_reported_at
        FROM health_monitor_events
       WHERE capability_slug = ${cap.slug}
         AND event_type = 'invariant_alert'
         AND details->>'check' = 'algorithmic_correctness_environmental_only'
    `)) as unknown as Array<{ last_reported_at: string | Date | null }>;
    lastReportedAt = (Array.isArray(lastReport) ? lastReport : (lastReport as any)?.rows ?? [])[0]
      ?.last_reported_at ?? null;
  } catch {
    lastReportedAt = null;
  }
  if (!hasUnreportedFailure(environmentalFailures.map((r) => r.executed_at), lastReportedAt)) return;
  logWarn(
    "invariant-check-5-environmental-only",
    `All known-answer failures for ${cap.slug} in the last ${windowHours}h were environmental; no correctness evidence`,
    { capability_slug: cap.slug, excluded_count: environmentalFailures.length },
  );
  await logHealthEvent({
    eventType: "invariant_alert",
    capabilitySlug: cap.slug,
    tier: 2,
    actionTaken: `${cap.slug}: all ${environmentalFailures.length} known-answer failure(s) in the last ${windowHours}h were environmental (upstream, credential, or timeout) — no correctness evidence either way`,
    details: {
      check: "algorithmic_correctness_environmental_only",
      capability_slug: cap.slug,
      capability_name: cap.name,
      excluded_count: environmentalFailures.length,
      excluded_examples: describeFailures(environmentalFailures, 3),
      window_hours: windowHours,
    },
  });
}

export async function checkAlgorithmicCorrectnessFloor(
  unhealthyCapabilities: Set<string>,
): Promise<{ alerts: number; checked: number }> {
  const db = getDb();
  const CORRECTNESS_FLOOR = 85;
  const ROLLING_WINDOW_HOURS = 12;
  const cutoff = new Date(Date.now() - ROLLING_WINDOW_HOURS * 60 * 60 * 1000).toISOString();

  const algorithmicCaps = await db
    .select({ slug: capabilities.slug, name: capabilities.name })
    .from(capabilities)
    .where(
      and(
        eq(capabilities.isActive, true),
        eq(capabilities.transparencyTag, "algorithmic"),
      ),
    );

  if (algorithmicCaps.length === 0) return { alerts: 0, checked: 0 };

  let alerts = 0;
  const violations: string[] = [];

  for (const cap of algorithmicCaps) {
    const recentResults = await db.execute(sql`
      SELECT
        ts.test_name,
        tr.passed,
        tr.failure_reason,
        tr.executed_at
      FROM test_results tr
      INNER JOIN test_suites ts ON ts.id = tr.test_suite_id
      WHERE tr.capability_slug = ${cap.slug}
        AND ts.test_type = 'known_answer'
        AND tr.executed_at >= ${cutoff}::timestamptz
      ORDER BY tr.executed_at DESC
      LIMIT 20
    `);

    const rows = (Array.isArray(recentResults)
      ? recentResults
      : (recentResults as any)?.rows ?? []) as Array<{
      test_name: string;
      passed: boolean;
      failure_reason: string | null;
      executed_at: string;
    }>;

    if (rows.length === 0) continue;

    const { passed, attributableFailures, environmentalFailures, correctnessRate } =
      scoreCorrectness(rows);

    // Every failure in the window was the world's fault, not ours. There is no
    // correctness evidence to judge — say so at Tier 2 and move on, rather than
    // either crying code-bug or going quiet.
    if (passed + attributableFailures.length === 0) {
      await reportEnvironmentalOnly(
        cap,
        environmentalFailures as typeof rows,
        ROLLING_WINDOW_HOURS,
      );
      continue;
    }

    if (correctnessRate < CORRECTNESS_FLOOR) {
      // Check if failures are explained by a known provider outage
      if (unhealthyCapabilities.has(cap.slug)) {
        log.info(
          {
            label: "invariant-check-5-skipped-unhealthy",
            capability_slug: cap.slug,
            correctness_rate_pct: correctnessRate,
          },
          "invariant-check-5-skipped-unhealthy",
        );
        continue;
      }

      // Check for potential ground truth contamination before classifying as code bug.
      // If the capability was modified after an auto-generated test was created, the
      // test's ground truth may be stale (captured before the fix).
      const contaminatedTests = await db.execute(sql`
        SELECT ts.test_name
        FROM test_suites ts
        JOIN capabilities c ON c.slug = ts.capability_slug
        WHERE ts.capability_slug = ${cap.slug}
          AND ts.test_type = 'known_answer'
          AND ts.generation_capability_updated_at IS NOT NULL
          AND ts.ground_truth_verified_at IS NULL
          AND c.updated_at > ts.generation_capability_updated_at
      `);

      const contamRows = (Array.isArray(contaminatedTests)
        ? contaminatedTests
        : (contaminatedTests as any)?.rows ?? []) as Array<{ test_name: string }>;

      if (contamRows.length > 0) {
        const testNames = contamRows.map((r) => r.test_name).join(", ");
        logWarn(
          "invariant-check-5-contamination-risk",
          "Auto-generated tests may have contaminated ground truth; suppressing CODE BUG alert",
          {
            capability_slug: cap.slug,
            contaminated_count: contamRows.length,
            test_names: contamRows.map((r) => r.test_name),
          },
        );

        await logHealthEvent({
          eventType: "ground_truth_contamination_risk",
          capabilitySlug: cap.slug,
          tier: 2,
          actionTaken: `Auto-generated tests for ${cap.slug} may have contaminated ground truth: ${testNames}`,
          details: {
            check: "ground_truth_contamination",
            capabilitySlug: cap.slug,
            contaminatedTests: contamRows.map((r) => r.test_name),
            actionRequired: "Run the capability manually to verify ground truth is still correct",
          },
        });
        continue; // Skip CODE BUG alert for this capability
      }

      // Only capability-attributable failures are quoted. Listing an upstream
      // 500 under "ALGORITHMIC CORRECTNESS VIOLATION" is what sent three
      // separate sessions looking for a bug in working code.
      const failingTests = describeFailures(attributableFailures);

      logError(
        "invariant-algorithmic-correctness-violation",
        new Error(`Correctness rate ${correctnessRate}% < floor ${CORRECTNESS_FLOOR}%`),
        {
          capability_slug: cap.slug,
          correctness_rate_pct: correctnessRate,
          floor_pct: CORRECTNESS_FLOOR,
          tests_checked: passed + attributableFailures.length,
          tests_passed: passed,
          tests_failed: attributableFailures.length,
          tests_excluded_environmental: environmentalFailures.length,
          failing_tests: failingTests,
        },
      );
      alerts++;
      violations.push(`${cap.slug} (${correctnessRate}%)`);

      await logHealthEvent({
        eventType: "invariant_violation",
        capabilitySlug: cap.slug,
        tier: 1,
        actionTaken: `ALGORITHMIC CORRECTNESS VIOLATION: ${cap.slug} — correctness ${correctnessRate}% < floor ${CORRECTNESS_FLOOR}%`,
        details: {
          check: "algorithmic_correctness_floor",
          capability_slug: cap.slug,
          capability_name: cap.name,
          correctness_rate: correctnessRate,
          floor: CORRECTNESS_FLOOR,
          failing_tests: failingTests,
          // Denominator provenance: whoever reads this event can see how many
          // results were judged and how many were set aside as the world's
          // fault, without re-querying.
          tests_judged: passed + attributableFailures.length,
          tests_excluded_environmental: environmentalFailures.length,
          excluded_examples: describeFailures(environmentalFailures, 3),
          window_hours: ROLLING_WINDOW_HOURS,
          provider_health: "verified_healthy",
        },
      });
    }
  }

  // Until 2026-12-20 this tier-1 finding was only logged and written to
  // health_monitor_events; it now reaches a person, once a day at most.
  if (violations.length > 0) {
    await alertOnce("invariant-correctness-floor", INVARIANT_PAGE_COOLDOWN_MS, {
      subject: `${violations.length} algorithmic capability(ies) below the ${CORRECTNESS_FLOOR}% correctness floor`,
      body:
        `${violations.join(", ")}. Over the last ${ROLLING_WINDOW_HOURS} hours these capabilities failed ` +
        `tests that the provider's health does not explain, so the cause is likely in Strale's code or ` +
        `fixtures. Details are in health_monitor_events (event_type invariant_violation).`,
      severity: "critical",
    });
  }

  return { alerts, checked: algorithmicCaps.length };
}

// ─── CHECK 6: Broken solution integrity (Tier 1 — CRITICAL ALERT) ───────────
// Detects active solutions where one or more step capabilities are missing or
// inactive. This is the sole ongoing enforcement layer — the lifecycle hooks
// (onCapabilityDeactivated) prevent new broken states, but this check catches
// anything that slipped through or was caused by direct DB changes.

export async function checkBrokenSolutions(): Promise<{ alerts: number; checked: number }> {
  const db = getDb();

  const brokenRows = await db.execute(sql`
    SELECT
      s.slug AS solution_slug,
      s.name AS solution_name,
      ss.capability_slug,
      CASE
        WHEN c.slug IS NULL THEN 'missing'
        WHEN c.is_active = false THEN 'inactive'
        ELSE 'ok'
      END AS step_status
    FROM solutions s
    INNER JOIN solution_steps ss ON ss.solution_id = s.id
    LEFT JOIN capabilities c ON c.slug = ss.capability_slug
    WHERE s.is_active = true
      AND (c.slug IS NULL OR c.is_active = false)
    ORDER BY s.slug
    LIMIT ${MAX_ITEMS_PER_CHECK}
  `);

  const rows = (Array.isArray(brokenRows)
    ? brokenRows
    : (brokenRows as any)?.rows ?? []) as Array<{
    solution_slug: string;
    solution_name: string;
    capability_slug: string;
    step_status: "missing" | "inactive";
  }>;

  if (rows.length === 0) return { alerts: 0, checked: 1 };

  // Group by solution for cleaner reporting
  const bySolution = new Map<
    string,
    { name: string; brokenSteps: Array<{ slug: string; status: string }> }
  >();

  for (const row of rows) {
    if (!bySolution.has(row.solution_slug)) {
      bySolution.set(row.solution_slug, { name: row.solution_name, brokenSteps: [] });
    }
    bySolution.get(row.solution_slug)!.brokenSteps.push({
      slug: row.capability_slug,
      status: row.step_status,
    });
  }

  let alerts = 0;

  for (const [solutionSlug, { name, brokenSteps }] of bySolution) {
    const stepDescriptions = brokenSteps
      .map((s) => `${s.slug} (${s.status})`)
      .join(", ");

    alerts++;

    await logHealthEvent({
      eventType: "invariant_violation",
      tier: 1,
      actionTaken: `BROKEN SOLUTION: '${solutionSlug}' (${name}) is active but has broken steps: ${stepDescriptions}. ` +
        `Deactivate solution or repair broken capability steps. ` +
        `Call onCapabilityDeactivated for each inactive capability.`,
      details: {
        check: "broken_solution_integrity",
        solutionSlug,
        solutionName: name,
        brokenSteps,
        actionRequired: "Deactivate solution or repair broken capability steps",
      },
    });

    logError(
      "invariant-check-6-broken-solution",
      new Error(`Active solution '${solutionSlug}' has broken steps`),
      { solution_slug: solutionSlug, broken_steps: stepDescriptions },
    );
  }

  // A bundle customers can buy with a missing or inactive step: page a person
  // (once a day at most) rather than only logging it.
  await alertOnce("invariant-broken-solutions", INVARIANT_PAGE_COOLDOWN_MS, {
    subject: `${bySolution.size} active solution(s) have missing or inactive steps`,
    body:
      [...bySolution].map(([slug, { brokenSteps }]) =>
        `${slug}: ${brokenSteps.map((s) => `${s.slug} (${s.status})`).join(", ")}`).join("\n") +
      `\n\nDeactivate each solution or repair its steps.`,
    severity: "critical",
  });

  return { alerts, checked: 1 };
}

// ─── CHECK 7: Migration completeness (Tier 2 — ALERT) ──────────────────────
// Verifies that retired providers have no remaining references in capability
// files. Catches incomplete migrations (e.g. leftover OpenSanctions URLs).

async function checkMigrationCompleteness(): Promise<{ alerts: number; checked: number }> {
  const { getRetiredProviders } = await import("../lib/dependency-manifest.js");
  const retired = getRetiredProviders();

  if (retired.length === 0) return { alerts: 0, checked: 0 };

  // F-0-008: walk capability files via fs instead of shelling out to grep.
  // The retired-provider manifest is trusted (hardcoded), so the old
  // `execSync("grep -rl ${provider.baseUrl} ...")` had no live injection
  // surface today, but the shape invited one the moment the manifest ever
  // becomes DB-driven. Node-native walk eliminates it structurally.
  const { readdir, readFile } = await import("node:fs/promises");
  const { join } = await import("node:path");

  async function walkTsFiles(dir: string): Promise<string[]> {
    const out: string[] = [];
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        out.push(...(await walkTsFiles(full)));
      } else if (entry.isFile() && entry.name.endsWith(".ts")) {
        out.push(full);
      }
    }
    return out;
  }

  const capabilitiesDir = join(process.cwd(), "apps/api/src/capabilities");
  let tsFiles: string[];
  try {
    tsFiles = await walkTsFiles(capabilitiesDir);
  } catch {
    // capabilities dir unavailable (e.g. packaged deploy) — skip silently
    return { alerts: 0, checked: retired.length };
  }

  let alerts = 0;

  for (const provider of retired) {
    if (!provider.baseUrl) continue;

    const files: string[] = [];
    for (const filePath of tsFiles) {
      try {
        const content = await readFile(filePath, "utf-8");
        if (content.includes(provider.baseUrl)) {
          files.push(filePath);
        }
      } catch {
        // unreadable file — skip
      }
    }

    if (files.length > 0) {
      alerts++;

      await logHealthEvent({
        eventType: "invariant_alert",
        tier: 2,
        actionTaken: `INCOMPLETE MIGRATION: Retired provider '${provider.name}' (${provider.baseUrl}) still referenced in ${files.length} file(s): ${files.join(", ")}`,
        details: {
          check: "migration_completeness",
          retiredProvider: provider.name,
          retiredBaseUrl: provider.baseUrl,
          replacedBy: provider.replacedFrom ? undefined : provider.name,
          filesWithReferences: files,
        },
      });

      logError(
        "invariant-check-7-retired-provider-referenced",
        new Error(`Retired provider '${provider.name}' still referenced`),
        { provider: provider.name, base_url: provider.baseUrl, files },
      );
    }
  }

  return { alerts, checked: retired.length };
}

// ─── CHECK 8: data_source completeness (Tier 2 — WARNING) ──────────────────
// Every active capability must have a non-null, non-empty data_source.
// A missing data_source means the frontend can't show where data comes from,
// violating the transparency promise. This is a warning, not a hard failure —
// the capability still works, it just lacks provenance labeling.

async function checkDataSourceCompleteness(): Promise<{ alerts: number; checked: number }> {
  const db = getDb();

  const capsWithoutSource = await db
    .select({ slug: capabilities.slug, name: capabilities.name })
    .from(capabilities)
    .where(
      and(
        eq(capabilities.isActive, true),
        or(
          isNull(capabilities.dataSource),
          eq(capabilities.dataSource, ""),
        ),
      ),
    );

  if (capsWithoutSource.length > 0) {
    const slugList = capsWithoutSource.map((c) => c.slug).join(", ");
    logWarn(
      "invariant-check-8-missing-data-source",
      "capabilities missing data_source",
      { count: capsWithoutSource.length, slugs: capsWithoutSource.map((c) => c.slug) },
    );

    await logHealthEvent({
      eventType: "invariant_alert",
      tier: 2,
      actionTaken: `${capsWithoutSource.length} active capability(s) have no data_source: ${slugList}`,
      details: {
        check: "data_source_completeness",
        missingCount: capsWithoutSource.length,
        slugs: capsWithoutSource.map((c) => c.slug),
      },
    });

    return { alerts: 1, checked: capsWithoutSource.length };
  }

  return { alerts: 0, checked: 1 };
}

// ─── CHECK 9: Free-tier circuit breaker monitor (Tier 2 — ALERT + EMAIL) ─────

async function checkFreeTierCircuitBreakers(): Promise<{ alerts: number; checked: number }> {
  const db = getDb();

  // Find free-tier capabilities with open/half_open circuit breakers
  const degraded = await db
    .select({
      slug: capabilities.slug,
      state: sourceHealth.state,
      consecutiveFailures: sourceHealth.consecutiveFailures,
      openedAt: sourceHealth.openedAt,
      nextRetryAt: sourceHealth.nextRetryAt,
    })
    .from(capabilities)
    .innerJoin(sourceHealth, eq(sourceHealth.capabilitySlug, capabilities.slug))
    .where(
      and(
        eq(capabilities.isActive, true),
        eq(capabilities.isFreeTier, true),
        or(eq(sourceHealth.state, "open"), eq(sourceHealth.state, "half_open")),
      ),
    );

  if (degraded.length === 0) return { alerts: 0, checked: 1 };

  const slugs = degraded.map((d) => d.slug);
  logWarn(
    "invariant-check-9-free-tier-breakers",
    "free-tier capabilities have open circuit breakers",
    { count: degraded.length, slugs },
  );

  await logHealthEvent({
    eventType: "invariant_alert",
    tier: 2,
    actionTaken: `Free-tier circuit breaker open: ${slugs.join(", ")}`,
    details: {
      check: "free_tier_circuit_breaker",
      degraded: degraded.map((d) => ({
        slug: d.slug,
        state: d.state,
        consecutive_failures: d.consecutiveFailures,
        opened_at: d.openedAt?.toISOString() ?? null,
        next_retry_at: d.nextRetryAt?.toISOString() ?? null,
      })),
    },
  });

  // Send email alert
  const details = degraded
    .map((d) =>
      `  - ${d.slug}: state=${d.state}, failures=${d.consecutiveFailures}, opened=${d.openedAt?.toISOString() ?? "unknown"}`,
    )
    .join("\n");

  // Keyed and cooldown-gated so it escalates to Petter if no session fixes it.
  await alertOnce("invariant-free-tier-breakers", 6 * 60 * 60 * 1000, {
    subject: `Free-tier capability degraded: ${slugs.join(", ")}`,
    body: `${degraded.length} free-tier capability(s) have open circuit breakers:\n\n${details}\n\nFree-tier capabilities are the first thing users try. Fix these urgently.`,
    severity: "warning",
  });

  return { alerts: degraded.length, checked: degraded.length };
}

// ─── CHECK 10: Suspended capability TTL enforcement (Tier 2 — ALERT + DEACTIVATE) ─

async function checkSuspendedCapabilityTTL(): Promise<{ healed: number; alerts: number; checked: number }> {
  const db = getDb();
  let healed = 0;
  let alerts = 0;

  const suspended = await db
    .select({
      slug: capabilities.slug,
      updatedAt: capabilities.updatedAt,
    })
    .from(capabilities)
    .where(eq(capabilities.lifecycleState, "suspended"));

  if (suspended.length === 0) return { healed: 0, alerts: 0, checked: 0 };

  const now = Date.now();

  for (const cap of suspended) {
    const daysSuspended = (now - new Date(cap.updatedAt).getTime()) / (1000 * 60 * 60 * 24);

    // Check if we already sent a TTL warning for this slug in the last 24h
    const recentWarning = await db
      .select({ id: healthMonitorEvents.id })
      .from(healthMonitorEvents)
      .where(
        and(
          eq(healthMonitorEvents.capabilitySlug, cap.slug),
          eq(healthMonitorEvents.eventType, "invariant_alert"),
          sql`${healthMonitorEvents.createdAt} >= NOW() - INTERVAL '24 hours'`,
          sql`${healthMonitorEvents.details}->>'check' = 'suspended_ttl'`,
        ),
      )
      .limit(1);
    const alreadyWarned = recentWarning.length > 0;

    if (daysSuspended >= 30) {
      // Auto-deactivate
      const reason = `TTL expiry: suspended for ${Math.floor(daysSuspended)} days without resolution`;
      try {
        const { transitionCapability } = await import("../lib/lifecycle.js");
        await transitionCapability(cap.slug, "deactivated", reason, "auto");
        await db.update(capabilities).set({
          isActive: false,
          deactivationReason: reason,
          updatedAt: new Date(),
        }).where(eq(capabilities.slug, cap.slug));

        const { onCapabilityDeactivated } = await import("../lib/capability-onboarding.js");
        await onCapabilityDeactivated(cap.slug, reason);

        logWarn(
          "invariant-check-10-auto-deactivated",
          "auto-deactivated suspended capability",
          { capability_slug: cap.slug, days_suspended: Math.floor(daysSuspended) },
        );
        healed++;
      } catch (err) {
        noteJobFailure();
        logError("invariant-check-10-deactivation-failed", err, { capability_slug: cap.slug });
      }

      await logHealthEvent({
        eventType: "invariant_alert",
        capabilitySlug: cap.slug,
        tier: 1,
        actionTaken: `Auto-deactivated after ${Math.floor(daysSuspended)}d suspended`,
        details: { check: "suspended_ttl", days_suspended: Math.floor(daysSuspended), action: "deactivated" },
      });

      await sendAlert({
        subject: `Capability auto-deactivated: ${cap.slug}`,
        body: `${cap.slug} was auto-deactivated after ${Math.floor(daysSuspended)} days suspended.\n\nReason: ${reason}\nDependent solutions have been cascade-deactivated.`,
        severity: "critical",
        // Sent directly (no alertOnce, so no escalation) and a revenue-relevant state change.
        audience: "founder",
      });
      alerts++;

    } else if (daysSuspended >= 15) {
      // Escalation warning
      await logHealthEvent({
        eventType: "invariant_alert",
        capabilitySlug: cap.slug,
        tier: 2,
        actionTaken: `Suspended for ${Math.floor(daysSuspended)}d — will auto-deactivate at 30d`,
        details: { check: "suspended_ttl", days_suspended: Math.floor(daysSuspended), action: "escalation_warning" },
      });

      if (!alreadyWarned) {
        await sendAlert({
          subject: `Suspension escalation: ${cap.slug} (${Math.floor(daysSuspended)}d)`,
          body: `${cap.slug} has been suspended for ${Math.floor(daysSuspended)} days.\n\nWill be auto-deactivated at 30 days. Investigate root cause or deactivate manually.`,
          severity: "warning",
        });
      }
      alerts++;

    } else if (daysSuspended >= 7) {
      // First warning
      await logHealthEvent({
        eventType: "invariant_alert",
        capabilitySlug: cap.slug,
        tier: 2,
        actionTaken: `Suspended for ${Math.floor(daysSuspended)}d — review needed`,
        details: { check: "suspended_ttl", days_suspended: Math.floor(daysSuspended), action: "first_warning" },
      });

      if (!alreadyWarned) {
        await sendAlert({
          subject: `Suspended capability needs review: ${cap.slug} (${Math.floor(daysSuspended)}d)`,
          body: `${cap.slug} has been suspended for ${Math.floor(daysSuspended)} days.\n\nReview needed: investigate root cause or deactivate. Auto-deactivation at 30 days.`,
          severity: "info",
        });
      }
      alerts++;
    }
  }

  return { healed, alerts, checked: suspended.length };
}

// ─── CHECK 11: Fixture quality (Tier 2 — ALERT ONLY) ────────────────────────
// Guards the public capability detail page: the `/v1/internal/capabilities/:slug
// /example-output` endpoint serves the known_answer fixture verbatim, so any
// regression here becomes visible on strale.dev. Same shared helper as the
// onboarding gate (src/lib/fixture-quality.ts) so entry-time and runtime checks
// cannot drift apart.

async function checkFixtureQuality(): Promise<{ alerts: number; checked: number }> {
  const db = getDb();
  const { validateFixture } = await import("../lib/fixture-quality.js");

  const rows = await db
    .select({
      slug: testSuites.capabilitySlug,
      testType: testSuites.testType,
      input: testSuites.input,
      inputSchema: capabilities.inputSchema,
    })
    .from(testSuites)
    .innerJoin(capabilities, eq(capabilities.slug, testSuites.capabilitySlug))
    .where(
      and(
        eq(testSuites.active, true),
        eq(capabilities.isActive, true),
        eq(testSuites.testType, "known_answer"),
      ),
    );

  const bad: { slug: string; reasons: string[] }[] = [];
  for (const r of rows) {
    const q = validateFixture(r.input, r.inputSchema);
    if (!q.ok) bad.push({ slug: r.slug, reasons: q.reasons });
  }

  if (bad.length === 0) {
    return { alerts: 0, checked: rows.length };
  }

  logWarn(
    "invariant-check-11-bad-fixtures",
    "capabilities have bad known_answer fixtures",
    { count: bad.length, slugs: bad.map((b) => b.slug) },
  );

  await logHealthEvent({
    eventType: "invariant_alert",
    tier: 2,
    actionTaken: `${bad.length} capability(s) have bad known_answer fixtures (rendered on public detail pages): ${bad.map((b) => b.slug).join(", ")}`,
    details: {
      check: "fixture_quality",
      badCount: bad.length,
      bad: bad.map((b) => ({ slug: b.slug, reasons: b.reasons })),
    },
  });

  return { alerts: 1, checked: rows.length };
}

// ─── CHECK 12: Compliance profile completeness (Tier 2 — ALERT ONLY) ────────
// Guards the public capability/solution detail pages: the compliance profile
// endpoint serves fields derived from capabilities.data_source, .transparencyTag,
// .geography. If any active capability has nulls in these, the public profile
// will render 'unknown' / missing fields — a trust-narrative hole. This check
// fires an alert so they can be filled in.

async function checkComplianceProfileCompleteness(): Promise<{ alerts: number; checked: number }> {
  const db = getDb();
  const caps = await db
    .select({
      slug: capabilities.slug,
      dataSource: capabilities.dataSource,
      transparencyTag: capabilities.transparencyTag,
      geography: capabilities.geography,
      capabilityType: capabilities.capabilityType,
    })
    .from(capabilities)
    .where(eq(capabilities.isActive, true));

  const incomplete: { slug: string; missing: string[] }[] = [];
  for (const c of caps) {
    const missing: string[] = [];
    if (!c.dataSource) missing.push('data_source');
    if (!c.geography) missing.push('geography');
    if (!c.capabilityType) missing.push('capability_type');
    // transparency_tag null is valid (means 'algorithmic'), so don't flag
    if (missing.length > 0) incomplete.push({ slug: c.slug, missing });
  }

  if (incomplete.length === 0) return { alerts: 0, checked: caps.length };

  logWarn(
    "invariant-check-12-incomplete-compliance",
    "capabilities have incomplete compliance profiles",
    { count: incomplete.length, incomplete },
  );
  await logHealthEvent({
    eventType: 'invariant_alert',
    tier: 2,
    actionTaken: `${incomplete.length} capability(s) have null profile fields (rendered on public detail pages): ${incomplete.map((x) => x.slug).join(', ')}`,
    details: { check: 'compliance_profile_completeness', incomplete },
  });
  return { alerts: 1, checked: caps.length };
}

// ─── CHECK 13: Lying breaker (Tier 2 — ALERT ONLY) ──────────────────────────
// A source_health row in state='closed' with last_success_at set but
// total_successes=0 is structurally incoherent: the only writer that produces
// that combination is `recordTestEvidence` (sets lastSuccessAt without
// incrementing totalSuccesses). If recordSuccess had ever fired for the slug,
// total_successes would be > 0. So a lying-breaker row is a row where
// recordTestEvidence transitioned the breaker to closed without any real
// successful execution ever having happened.
//
// Phase 3 Harden — this check exists because the Phase 2 incident
// (memo: docs/research/2026-05-07-dk-phase2-understand.md, branch
// investigation/dk-phase-2-understand) found the DK row in this exact
// shape and DEC-20260506-D's mental model couldn't see it. Fix A + Fix B
// prevent NEW lying-breaker rows; this check surfaces ANY remaining ones
// (e.g., the DK row itself until operator-applied cleanup runs).
//
// No auto-heal — surface for human attention. Auto-heal would require
// deciding whether to roll back to "open" or trust the test signal, and
// either choice has trade-offs that warrant a human eye.

/**
 * Pure predicate: does this source_health row shape match the
 * lying-breaker pattern? Exported for unit testing.
 */
export function isLyingBreakerRow(row: {
  state: string;
  lastSuccessAt: Date | null;
  totalSuccesses: number;
}): boolean {
  return row.state === "closed" && row.lastSuccessAt !== null && row.totalSuccesses === 0;
}

/**
 * The repair the alert recommends. It previously told the operator to also
 * set `last_failure_at = NOW()` and `total_failures + 1` — recording a failure
 * that never happened in order to erase a success that never happened. Block
 * 0118 (2026-09-27) cleared the Danish row correctly by nulling only the false
 * value; this text now says the same thing.
 */
export const LYING_BREAKER_REMEDIATION =
  "Null only the false value, through a ledgered startup-migration block (never by hand): " +
  "UPDATE source_health SET last_success_at = NULL WHERE capability_slug = '<slug>' " +
  "AND state = 'closed' AND total_successes = 0 AND last_success_at within one second of the false timestamp. " +
  "Leave every failure field as it is: the row's failures are real, and adding one would record " +
  "a failure that never happened. First confirm no customer-path success exists for the slug at " +
  "that timestamp (see block 0118 for the worked example).";

async function checkLyingBreakers(): Promise<{ alerts: number; checked: number }> {
  const db = getDb();

  const lying = await db
    .select({
      slug: sourceHealth.capabilitySlug,
      state: sourceHealth.state,
      lastSuccessAt: sourceHealth.lastSuccessAt,
      totalSuccesses: sourceHealth.totalSuccesses,
      totalFailures: sourceHealth.totalFailures,
      lastFailureAt: sourceHealth.lastFailureAt,
      updatedAt: sourceHealth.updatedAt,
    })
    .from(sourceHealth)
    .where(
      and(
        eq(sourceHealth.state, "closed"),
        isNotNull(sourceHealth.lastSuccessAt),
        eq(sourceHealth.totalSuccesses, 0),
      ),
    );

  if (lying.length === 0) return { alerts: 0, checked: 1 };

  const slugs = lying.map((r) => r.slug);

  logWarn(
    "invariant-check-13-lying-breaker",
    "source_health rows have lying-breaker shape (closed + last_success_at set + total_successes=0)",
    {
      count: lying.length,
      slugs,
      detail: "recordTestEvidence transitioned breaker to closed without a real successful execution",
    },
  );

  await logHealthEvent({
    eventType: "invariant_alert",
    tier: 2,
    actionTaken: `${lying.length} source_health row(s) have lying-breaker shape (closed + last_success_at set + total_successes=0): ${slugs.join(", ")}`,
    details: {
      check: "lying_breaker",
      slugs,
      rows: lying.map((r) => ({
        slug: r.slug,
        state: r.state,
        last_success_at: r.lastSuccessAt?.toISOString() ?? null,
        total_successes: r.totalSuccesses,
        total_failures: r.totalFailures,
        last_failure_at: r.lastFailureAt?.toISOString() ?? null,
        updated_at: r.updatedAt.toISOString(),
      })),
      remediation: LYING_BREAKER_REMEDIATION,
    },
  });

  return { alerts: 1, checked: lying.length };
}



/**
 * A capability must not sit HALF-quarantined.
 *
 * `jobs/quality-floor.ts` withdraws with `{visible:false, x402Enabled:false}`
 * and `jobs/capability-promotion.ts` restores `{visible:true, x402Enabled:…}` —
 * both write the pair together, in one statement, inside a transaction. So
 * neither can produce `visible=false, x402_enabled=true`.
 *
 * Production held exactly that state anyway. `danish-company-data` was
 * quarantined on 2026-08-12 with the intended DB state recorded in its
 * manifest, and on 2026-08-21T00:08 a single un-audited row write set
 * `x402_enabled` back to true while leaving it invisible. No job wrote it, no
 * commit corresponds, and no health-monitor event records it — the platform has
 * no audit trail for capability flag changes at all.
 *
 * The consequence was not cosmetic: the capability was listed and purchasable
 * over x402 while failing 100% of real customer calls (14 of 14 over 90 days),
 * and a review of WP8 nearly redefined the servability authority around the
 * drifted row rather than repairing it.
 *
 * So the invariant is asserted rather than assumed. It alerts; it does not
 * self-heal, because which direction to repair — withdraw or promote — is a
 * quality judgement that belongs to the floor and the promotion job, not to a
 * consistency sweep guessing from two booleans.
 */
export async function checkPartialQuarantineState(
  jobLog: { error: (obj: unknown, msg: string) => void },
): Promise<{ alerts: number; checked: number }> {
  const db = getDb();
  const rows = (await db.execute(sql`
    SELECT slug, lifecycle_state
    FROM capabilities
    WHERE is_active = true AND visible = false AND x402_enabled = true
    ORDER BY slug
  `)) as unknown as Array<{ slug: string; lifecycle_state: string }>;

  if (rows.length === 0) return { alerts: 0, checked: 1 };

  const slugs = rows.map((r) => r.slug);
  jobLog.error(
    { label: "invariant-partial-quarantine", slugs, count: rows.length },
    "invariant-partial-quarantine",
  );

  // Recorded INDEPENDENTLY of the page. alertOnce suppresses on a cooldown, so
  // a condition that persists for days would leave one alert and no further
  // trace — "the condition existed" and "a page was sent" are separate facts,
  // and only the first belongs in the health record.
  try {
    await logHealthEvent({
      eventType: "invariant_alert",
      capabilitySlug: slugs[0],
      // Tier 1: the capability is purchasable while the platform considers it
      // withdrawn, which is a revenue-integrity fault, not a degradation.
      tier: 1,
      actionTaken:
        `half-quarantined (visible=false, x402_enabled=true): ${slugs.join(", ")}`,
      details: { slugs, count: rows.length, invariant: "no_half_quarantine" },
    });
  } catch (err) {
    noteJobFailure();
    jobLog.error(
      { label: "invariant-partial-quarantine-event-failed", err },
      "invariant-partial-quarantine-event-failed",
    );
  }

  await alertOnce("invariant-partial-quarantine", 6 * 60 * 60 * 1000, {
    subject: `${rows.length} capability(ies) are half-quarantined`,
    body:
      `${slugs.join(", ")} — withdrawn from the catalogue (visible=false) but still ` +
      `enabled on the x402 rail. Neither the quality floor nor the promotion job can ` +
      `produce this state; both write the pair together. It therefore indicates an ` +
      `out-of-band row write.

` +
      `A capability in this state is purchasable while the platform considers it ` +
      `withdrawn. Decide which way it should go and apply BOTH flags: withdraw ` +
      `(visible=false, x402_enabled=false) or promote via the promotion job, which ` +
      `restores lifecycle, visibility and rail together.`,
    severity: "critical",
  });

  return { alerts: 1, checked: 1 };
}

// ─── CHECK 14: dependency_health fixture-input drift (Tier 2, ALERT ONLY) ───
//
// The detector half of the deliberate manual/automatic split for the wider
// fixture-input-drift population (see
// `handoff/_general/from-code/2026-09-12-wider-input-drift-sweep.md`):
// resyncing a stored `dependency_health` input is still a human decision,
// run through `scripts/onboard.ts --backfill --discover`/`--fix` (the
// mechanism PR #677 added, `src/lib/test-input-drift.ts`), not this check.
// What this check adds is that the drift no longer needs a person to run
// `scripts/fixture-drift-groups.ts` by hand to notice: it runs on the same
// 2-hour cadence as every other invariant check, so a newly-drifted
// capability surfaces here on its own, the way `canadian-company-data`'s
// 2408951/1007 divergence did not for a month (it fired
// `regression_detected` on every scheduled run, but nothing distinguished
// "the fixture is stale relative to an already-corrected manifest" from an
// ordinary upstream failure until this check existed).
//
// Read-only: one query against `test_suites`/`test_results`, the manifest
// files already shipped in the image (same `readdirSync` pattern
// `auto-register.ts`'s `resolveManifestsDir` uses, so this works from both
// `src/` and `dist/`), no vendor calls, no write to `test_suites`. Reuses
// `findFixtureDrift` (the same actionable-set conjunction fixture-drift.ts
// uses: differs from manifest AND never passes in the window) and
// `classifyDriftCause`, so this alert and a human re-running
// `fixture-drift-groups.ts` always agree.
//
// Why this is alert-only, not auto-heal, even though `dependency_health`'s
// input has no supported concept of an intentional divergence (see
// `test-input-drift.ts`'s doc comment): a capability can enter the
// actionable set with its manifest NOT yet corrected: the manifest could
// be just as stale as the stored row, or drift for a reason this check
// cannot tell apart (`stale_identifier` and `ambiguous_match` need a human
// to verify a corrected identifier still resolves live; that verification
// step is exactly what the Capability Onboarding Protocol reserves for a
// person, and CLAUDE.md's cost principles mean an automatic write must
// never risk depending on an unverified value). Auto-writing the manifest's
// current value into every actionable row, unconditionally, would silently
// convert "stale DB, corrected manifest" into "stale DB, ALSO-stale
// manifest" for a slug where nobody has yet re-verified the identifier,
// which is worse than alerting and leaving it.
export async function checkFixtureInputDrift(): Promise<{ alerts: number; checked: number }> {
  const db = getDb();
  const days = 30;
  const testType = "dependency_health";

  const rows = (await db.execute(sql`
    SELECT ts.id AS suite_id,
           ts.capability_slug,
           ts.test_type,
           ts.input,
           c.is_active,
           COUNT(tr.id)::int                              AS runs,
           COUNT(tr.id) FILTER (WHERE tr.passed)::int     AS passed,
           LEFT((array_agg(tr.failure_reason ORDER BY tr.executed_at DESC)
                 FILTER (WHERE tr.failure_reason IS NOT NULL))[1], 300) AS sample_failure
      FROM test_suites ts
      JOIN capabilities c ON c.slug = ts.capability_slug
      LEFT JOIN test_results tr
        ON tr.test_suite_id = ts.id
       AND tr.executed_at >= now() - (${days}::text || ' days')::interval
     WHERE ts.test_type = ${testType}
       AND ts.active = true
     GROUP BY ts.id, ts.capability_slug, ts.test_type, ts.input, c.is_active
  `)) as unknown as Array<{
    suite_id: string;
    capability_slug: string;
    test_type: string;
    input: unknown;
    is_active: boolean;
    runs: number;
    passed: number;
    sample_failure: string | null;
  }>;

  const suites: SuiteRow[] = rows.map((r) => ({
    suiteId: String(r.suite_id),
    capabilitySlug: r.capability_slug,
    testType: r.test_type,
    input: typeof r.input === "string" ? JSON.parse(r.input) : r.input,
    runs: Number(r.runs),
    passed: Number(r.passed),
    sampleFailure: r.sample_failure,
    capabilityActive: r.is_active === true,
  }));

  const manifestsDir = resolve(import.meta.dirname, "..", "..", "..", "..", "manifests");
  const fixtures: ManifestFixture[] = [];
  if (existsSync(manifestsDir)) {
    for (const file of readdirSync(manifestsDir).filter((f) => f.endsWith(".yaml"))) {
      try {
        const parsed = loadYaml(readFileSync(resolve(manifestsDir, file), "utf8")) as
          | { slug?: string; test_fixtures?: { health_check_input?: unknown } }
          | null;
        if (parsed?.slug) {
          fixtures.push({ slug: parsed.slug, healthCheckInput: parsed.test_fixtures?.health_check_input });
        }
      } catch {
        // Unreadable manifest: skipped, same as fixture-drift.ts. A parse
        // error here must never read as "no drift" for the whole sweep, but
        // it also must never crash a 2-hourly platform-wide check over one
        // capability's YAML: logged via the outer try/catch in
        // runInvariantChecks, and the rest of the manifests still compare.
      }
    }
  }

  const findings = findFixtureDrift(suites, fixtures, { testType });
  if (findings.length === 0) return { alerts: 0, checked: suites.length };

  const byCause: Record<string, string[]> = {};
  for (const f of findings) {
    const cause = classifyDriftCause(f.sampleFailure);
    (byCause[cause] ??= []).push(f.slug);
  }

  await logHealthEvent({
    eventType: "invariant_alert",
    tier: 2,
    actionTaken: `${findings.length} dependency_health suite(s) hold a stored input that differs from ` +
      `their manifest's health_check_input and never pass in the trailing ${days} days`,
    details: {
      check: "fixture_input_drift",
      count: findings.length,
      by_cause: byCause,
      slugs: findings.map((f) => f.slug),
    },
  });

  // 24h cooldown: this population changes slowly (onboard.ts --backfill is a
  // manual, occasional act), so an alert every 2 hours for the same standing
  // population would be noise. alertOnce's suppression means "the alert was
  // sent" and "the condition holds" are separate facts, same rationale as
  // checkPartialQuarantineState above; the health-monitor event above is
  // written on every run regardless of the cooldown.
  await alertOnce("invariant-fixture-input-drift", 24 * 60 * 60 * 1000, {
    busOnly: true, // a repair for a session (onboard.ts --backfill), not a decision for Petter
    subject: `${findings.length} dependency_health suite(s) drifted from their manifest fixture`,
    body:
      `${findings.map((f) => f.slug).join(", ")}: each suite's stored input differs from its ` +
      `manifest's health_check_input and has not passed in the trailing ${days} days.\n\n` +
      `By cause: ${Object.entries(byCause).map(([cause, slugs]) => `${cause} (${slugs.length}): ${slugs.join(", ")}`).join("; ")}.\n\n` +
      `stale_identifier and ambiguous_match are candidates for ` +
      `\`onboard.ts --backfill --discover\` after verifying the manifest's corrected value still ` +
      `resolves live. policy_refusal and quota_refusal cannot be fixed by any stored input, see ` +
      `\`scripts/fixture-drift-groups.ts\`'s doc comment.`,
    severity: "warning",
  });

  return { alerts: 1, checked: suites.length };
}
