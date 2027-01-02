/**
 * Known-answer streaks: a tool that returns a wrong answer to a question we
 * know the answer to, three scheduled runs in a row, becomes a finding.
 *
 * Runs inside the daily quality-floor tick. The floor itself measures
 * completed customer calls, so a tool that completes with a wrong answer never
 * trips it. This step only RAISES a finding (tier-2 `known_answer_streak`
 * health event, listed by the weekly digest and GET /v1/internal/health-monitor).
 * It changes no listing flag, for any tool: a stale fixture produces the same
 * streak as a wrong answer, and only a person can tell them apart.
 */
import { sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { logHealthEvent } from "../lib/health-monitor.js";
import { internalAccountEmailExclusionSql } from "../lib/internal-accounts.js";
import { isEnvironmentalFailure } from "./invariant-checker.js";

export const STREAK_LENGTH = 3;
/** Newest results read per suite: enough to look past a run of outages. */
const RESULTS_PER_SUITE = 20;
/** New findings per tick, so a first run cannot crowd everything else out of the digest. */
export const MAX_FINDINGS_PER_RUN = 20;

export interface KnownAnswerRun {
  passed: boolean;
  failure_reason: string | null;
  /** The class the test runner stored with the result. */
  failure_classification?: string | null;
  /** The output itself says one of its lookups failed (`tier_2_status`, set by cz-company-data). */
  lookup_failed?: boolean | null;
}

/** "status: expected 'active', got 'timeout'": the tool answered, whatever the value reads like. */
const ANSWERED = /^[\w.[\]-]+: expected [\s\S]*\bgot /;
/** What a status falls back to when the lookup it depends on failed. */
const STATUS_UNKNOWN = /^status: expected [\s\S]*, got 'unknown'$/;

/** Of a failed run. The same-day launch job reads it too, for every type of test. */
export function gotNoAnswer(run: KnownAnswerRun): boolean {
  const reason = run.failure_reason ?? "";
  if (run.lookup_failed && STATUS_UNKNOWN.test(reason)) return true;
  // Before the classes below: both read the message as text, so an answer of
  // 'timeout' looks like an outage to them.
  if (ANSWERED.test(reason)) return false;
  return run.failure_classification === "upstream_transient" || isEnvironmentalFailure(run.failure_reason);
}

/**
 * Wrong answers since the last pass, newest run first. A run that never got an
 * answer (upstream down, timeout, our own configuration) is neither: it does
 * not extend a streak and does not end one.
 */
export function countWrongAnswers(runs: readonly KnownAnswerRun[]): { count: number; latestReason: string | null } {
  const judged = runs.filter((r) => r.passed || !gotNoAnswer(r));
  const firstPass = judged.findIndex((r) => r.passed);
  const wrong = firstPass === -1 ? judged : judged.slice(0, firstPass);
  return { count: wrong.length, latestReason: wrong[0]?.failure_reason ?? null };
}

interface SuiteRuns {
  suite_id: string;
  slug: string;
  test_name: string;
  earns_revenue: boolean;
  runs: KnownAnswerRun[];
}

/** Raises one finding per failing suite, repeated weekly while the streak lasts. Returns the slugs raised. */
export async function raiseKnownAnswerStreaks(): Promise<string[]> {
  const result = await getDb().execute(sql`
    SELECT ts.id AS suite_id, ts.capability_slug AS slug, ts.test_name, r.runs,
           EXISTS (
             SELECT 1 FROM transactions t
             WHERE t.capability_id = c.id
               AND t.created_at > NOW() - INTERVAL '30 days'
               AND t.status = 'completed'
               AND t.price_cents > 0
               AND t.deleted_at IS NULL
               AND COALESCE(t.is_free_tier, false) = false
               AND (t.user_id IS NULL OR t.user_id NOT IN (
                 SELECT id FROM users WHERE ${internalAccountEmailExclusionSql()}
               ))
           ) AS earns_revenue
    FROM test_suites ts
    JOIN capabilities c ON c.slug = ts.capability_slug AND c.is_active = true
    CROSS JOIN LATERAL (
      SELECT json_agg(json_build_object('passed', x.passed, 'failure_reason', x.failure_reason,
                                        'failure_classification', x.failure_classification,
                                        'lookup_failed', x.lookup_failed)
                      ORDER BY x.executed_at DESC) AS runs
      FROM (
        SELECT passed, failure_reason, failure_classification, executed_at,
               actual_output->>'tier_2_status' = 'upstream_unavailable' AS lookup_failed
        FROM test_results
        WHERE test_suite_id = ts.id AND executed_at > NOW() - INTERVAL '30 days'
        ORDER BY executed_at DESC
        LIMIT ${RESULTS_PER_SUITE}
      ) x
    ) r
    WHERE ts.test_type = 'known_answer'
      AND ts.active = true
      AND r.runs IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM health_monitor_events e
        WHERE e.event_type = 'known_answer_streak'
          AND e.capability_slug = ts.capability_slug
          AND e.details->>'suite_id' = ts.id::text
          AND e.created_at > NOW() - INTERVAL '7 days'
      )`);
  const rows = (Array.isArray(result) ? result : (result as { rows: unknown[] }).rows) as SuiteRuns[];

  const streaks = rows
    .map((row) => ({ ...row, ...countWrongAnswers(row.runs) }))
    .filter((row) => row.count >= STREAK_LENGTH)
    .sort((a, b) => Number(b.earns_revenue) - Number(a.earns_revenue) || b.count - a.count || a.slug.localeCompare(b.slug))
    .slice(0, MAX_FINDINGS_PER_RUN);

  for (const s of streaks) {
    await logHealthEvent({
      eventType: "known_answer_streak",
      capabilitySlug: s.slug,
      tier: 2,
      actionTaken: `Needs review: "${s.test_name}" got a wrong answer ${s.count} runs in a row`,
      details: {
        suite_id: s.suite_id,
        wrong_answers_in_a_row: s.count,
        latest_reason: s.latestReason,
        earns_revenue: s.earns_revenue,
      },
    });
  }
  return streaks.map((s) => s.slug);
}
