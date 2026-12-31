/**
 * A one-off check of a hidden paid tool, before it is listed.
 *
 * Strale's own tests never spend money, so a tool that costs us money per call
 * (cost_class paid_prepaid) has no test results, and nothing says whether its
 * reviewed answers hold from production's network. A person can start this
 * check from the onboarding workflow (mode "check"). It runs inside the API
 * server, with the registered executor and the price-per-call record that a
 * customer's call gets. Nothing schedules it.
 *
 * What it will not do:
 *   - run anything but the known answers in the deployed manifest, and only when
 *     the stored suites hold the same questions and the same expected answers;
 *   - touch a tool that is on sale, switched off, incomplete or not paid per call;
 *   - spend above MAX_CALLS_PER_RUN calls a run or the daily cap in
 *     capabilities/guarded-executor.ts, both counted at the cost the manifest records;
 *   - change an expected answer, a baseline, an example output or a listing;
 *   - charge a wallet, write a transaction or count as a customer's call.
 *
 * Where the outcome is kept: one test_results row per answer, a test_run_log row
 * with tier "paid_check", and one health_monitor_events row of type
 * PAID_TOOL_CHECK_EVENT whose details name those test_results rows, each with a
 * hash of the question and expected answer it is about. The event is
 * the mark that says which results came from this kind of run: a listing block
 * reads it. Each call also leaves an invocation fact with context "paid_check",
 * which the quality floor does not read. The three are written together after the
 * last answer, so a result never lacks its mark. A run cut off before then keeps
 * only its budget counter, and has to be started again.
 */
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import * as yaml from "js-yaml";
import { and, eq } from "drizzle-orm";
import { boundDatabase, type Database } from "../db/index.js";
import { capabilities, healthMonitorEvents, testResults, testRunLog, testSuites } from "../db/schema.js";
import type { CapabilityResult } from "../capabilities/index.js";
import {
  guardedExecute,
  PAID_CHECK_DAILY_CAP_CENTS,
  PaidCheckBudgetError,
  paidCheckCallsLeft,
  paidCheckDailyCalls,
} from "../capabilities/guarded-executor.js";
import { setCostDeadline, snapshotCallCost, withCallCost } from "./call-cost.js";
import { getKnownAnswerFixtures, type Manifest } from "./capability-manifest-types.js";
import { checkReadiness } from "./capability-readiness.js";
import { EUR_USD_RATE } from "./currency.js";
import { expectedFieldsToChecks } from "./known-answer-checks.js";
import { log } from "./log.js";
import { withinOnboardingBudget } from "./onboarding-budget.js";
import { validateResult } from "./test-runner.js";

/** The most known answers one run may buy. */
export const MAX_CALLS_PER_RUN = 3;
/** health_monitor_events.event_type of a finished check. */
export const PAID_TOOL_CHECK_EVENT = "paid_tool_check";
/** test_run_log.tier of a finished check. */
export const PAID_TOOL_CHECK_TIER = "paid_check";
/** How long one answer may take. */
const ANSWER_TIMEOUT_MS = 60_000;

export interface PaidToolCheckAnswer {
  test_name: string;
  passed: boolean;
  /** Why it failed, without the text that came back. Null when it passed. */
  reason: string | null;
  response_time_ms: number;
  /** What the call's own cost record says, in euro cents; null when it does not know. */
  measured_cost_cents: number | null;
}

export interface PaidToolCheckResult {
  slug: string;
  /** "refused": nothing was run and nothing was spent. */
  status: "passed" | "failed" | "refused";
  recorded_cost_cents_per_call: number | null;
  answers: PaidToolCheckAnswer[];
  errors: Array<{ code: string; message: string }>;
}

class Refusal extends Error {
  constructor(public code: string, message: string) {
    super(message);
  }
}

/** Compare as stored: jsonb keeps no key order and no undefined. */
const asStored = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null));

/**
 * Which question and expected answer a result is about. Kept with the outcome,
 * so that a passed check cannot vouch for a known answer that was changed later.
 */
export function knownAnswerHash(suite: { input: unknown; validationRules: unknown }): string {
  const checks = (suite.validationRules as { checks?: unknown } | null)?.checks ?? null;
  return createHash("sha256").update(JSON.stringify([suite.input ?? null, checks])).digest("hex");
}

/**
 * The reason without the text that came back. The workflow's log is public and
 * an answer can name a person. A number or a true/false says enough and stays.
 */
export function reasonWithoutAnswer(reason: string | null): string | null {
  if (!reason) return null;
  const at = reason.indexOf(", got ");
  const got = at < 0 ? "" : reason.slice(at + 6).replace(/^'(.*)'$/s, "$1");
  const kept = at < 0 || /^(-?\d+(\.\d+)?|true|false|null|undefined)$/.test(got)
    ? reason
    : `${reason.slice(0, at)}, got something else (see the stored test result)`;
  return kept.length > 300 ? `${kept.slice(0, 297)}...` : kept;
}

export async function runPaidToolCheck(
  handle: Database,
  options: { manifestYaml: string; runId: string; signal?: AbortSignal },
): Promise<PaidToolCheckResult> {
  const { runId, signal } = options;
  const db = boundDatabase(handle, signal);
  const manifest = yaml.load(options.manifestYaml) as Manifest;
  const slug = manifest.slug;
  const result: PaidToolCheckResult = {
    slug,
    status: "refused",
    recorded_cost_cents_per_call: manifest.external_cost_cents ?? null,
    answers: [],
    errors: [],
  };

  let plan: Plan;
  try {
    plan = await planCheck(db, manifest);
  } catch (err) {
    if (err instanceof Refusal) result.errors.push({ code: err.code, message: err.message });
    else if (err instanceof PaidCheckBudgetError) result.errors.push({ code: "over_budget", message: err.message });
    else throw err;
    return result;
  }

  const startedAt = new Date();
  const rows: Array<typeof testResults.$inferInsert> = [];
  for (const suite of plan.suites) {
    signal?.throwIfAborted();
    const answer = await runAnswer(db, slug, suite, plan, runId, signal);
    if (answer.row && answer.report) {
      rows.push(answer.row);
      result.answers.push(answer.report);
    }
    if (answer.stop) {
      result.errors.push(answer.stop);
      break;
    }
  }
  if (rows.length === 0) return result; // Another run took the day's last call first.

  const passed = result.answers.filter((a) => a.passed).length;
  const complete = result.answers.length === plan.suites.length;
  result.status = complete && passed === plan.suites.length && result.errors.length === 0 ? "passed" : "failed";
  if (!complete) {
    result.errors.push({
      code: "not_all_run",
      message: `${plan.suites.length - result.answers.length} of ${plan.suites.length} known answers were not run.`,
    });
  }
  if (passed < result.answers.length) {
    result.errors.push({ code: "answer_failed", message: `${result.answers.length - passed} of ${result.answers.length} known answers failed.` });
  }

  signal?.throwIfAborted();
  const spent = result.answers.length * plan.costCents;
  await db.transaction(async (tx) => {
    const stored = await tx.insert(testResults).values(rows).returning({ id: testResults.id, suiteId: testResults.testSuiteId });
    await tx.insert(testRunLog).values({
      tier: PAID_TOOL_CHECK_TIER,
      startedAt,
      completedAt: new Date(),
      totalTests: result.answers.length,
      passed,
      failed: result.answers.length - passed,
      estimatedCostCents: spent,
      actualCostCents: spent,
    });
    await tx.insert(healthMonitorEvents).values({
      eventType: PAID_TOOL_CHECK_EVENT,
      capabilitySlug: slug,
      tier: 1,
      actionTaken: result.status,
      details: {
        run_id: runId,
        recorded_cost_cents_per_call: plan.costCents,
        results: rows.map((row) => ({
          test_suite_id: row.testSuiteId,
          test_result_id: stored.find((s) => s.suiteId === row.testSuiteId)?.id ?? null,
          passed: row.passed,
          answer_hash: knownAnswerHash(plan.suites.find((s) => s.id === row.testSuiteId)!),
        })),
        errors: result.errors.map((e) => e.code),
      },
    });
  });
  log.info({ label: "paid-tool-check", run_id: runId, slug, status: result.status, answers: result.answers.length, passed }, "paid-tool-check");
  return result;
}

interface Plan {
  suites: Array<typeof testSuites.$inferSelect>;
  costCents: number;
  reliability: Record<string, string> | null;
  outputSchema: Record<string, unknown> | null;
}

/** Everything that can refuse the run, before a call is made. */
async function planCheck(db: Database, manifest: Manifest): Promise<Plan> {
  const slug = manifest.slug;
  const [row] = await db.select().from(capabilities).where(eq(capabilities.slug, slug)).limit(1);
  if (!row) throw new Refusal("not_onboarded", "The tool has no row yet. Run onboard first.");
  if (row.visible || row.x402Enabled) {
    throw new Refusal("not_hidden", "The tool is on sale already. This check is only for a hidden tool.");
  }
  if (!row.isActive || row.deactivationReason || !["validating", "probation"].includes(row.lifecycleState)) {
    throw new Refusal("not_waiting", "The tool is switched off, taken down or half onboarded, so it is not waiting to be listed.");
  }
  if (row.costClass !== "paid_prepaid" || manifest.cost_class !== "paid_prepaid") {
    throw new Refusal("not_paid_per_call", "This check is only for a tool whose source charges us per call (cost_class paid_prepaid).");
  }
  const readiness = await checkReadiness(slug, db);
  if (!readiness.ready) throw new Refusal("not_ready", `The tool is not complete: ${readiness.issues.join("; ")}`);

  const reviewed = getKnownAnswerFixtures(manifest)
    .filter((f) => f.expected_fields?.length)
    .map((f) => asStored({ input: f.input, checks: expectedFieldsToChecks(f.expected_fields!) }));
  if (reviewed.length === 0) throw new Refusal("no_known_answers", "The manifest has no known answers to check.");
  const suites = await db
    .select()
    .from(testSuites)
    .where(and(eq(testSuites.capabilitySlug, slug), eq(testSuites.testType, "known_answer"), eq(testSuites.active, true)))
    .orderBy(testSuites.testName);
  const unmatched = [...reviewed];
  const allReviewed = suites.every((suite) => {
    const stored = asStored({ input: suite.input, checks: (suite.validationRules as { checks?: unknown } | null)?.checks });
    const at = unmatched.findIndex((r) => isDeepStrictEqual(r, stored));
    if (at >= 0) unmatched.splice(at, 1);
    return at >= 0;
  });
  if (!allReviewed || unmatched.length > 0) {
    throw new Refusal("answers_differ", "The stored known answers are not the ones in the deployed manifest. Run backfill with discover off and fix on, then check again.");
  }
  if (suites.some((s) => s.testStatus === "quarantined")) {
    throw new Refusal("answer_quarantined", "One of the known answers is quarantined. Find out why before you pay to run it.");
  }

  const costCents = manifest.external_cost_cents ?? 0;
  const perDay = paidCheckDailyCalls(slug, costCents); // Refuses a missing or zero cost.
  const most = Math.min(MAX_CALLS_PER_RUN, perDay);
  if (suites.length > most) {
    throw new Refusal(
      "over_run_cap",
      `The tool has ${suites.length} known answers at ${costCents} cents each. One run may make ${MAX_CALLS_PER_RUN} calls and one day may cost ${PAID_CHECK_DAILY_CAP_CENTS} cents, so at most ${most} fit.`,
    );
  }
  const left = await paidCheckCallsLeft(slug, costCents, { db });
  if (suites.length > left) {
    throw new Refusal("over_budget", `The run needs ${suites.length} calls and today's budget for this tool has ${left} left. Try again tomorrow (UTC).`);
  }
  return {
    suites,
    costCents,
    reliability: row.outputFieldReliability as Record<string, string> | null,
    outputSchema: row.outputSchema as Record<string, unknown> | null,
  };
}

/** Buy one answer and judge it with the test runner's own rules. No retry: a retry would cost again. */
async function runAnswer(
  db: Database,
  slug: string,
  suite: typeof testSuites.$inferSelect,
  plan: Plan,
  runId: string,
  signal: AbortSignal | undefined,
): Promise<{ row?: typeof testResults.$inferInsert; report?: PaidToolCheckAnswer; stop?: { code: string; message: string } }> {
  let output: CapabilityResult | null = null;
  let executionError: string | null = null;
  let budgetError: PaidCheckBudgetError | null = null;
  const began = Date.now();
  const measured = await withCallCost(async () => {
    setCostDeadline(ANSWER_TIMEOUT_MS);
    const timeout = AbortSignal.timeout(ANSWER_TIMEOUT_MS);
    const either = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      output = await withinOnboardingBudget(
        guardedExecute(slug, suite.input as Record<string, unknown>, { kind: "paid_check", runId, costCents: plan.costCents }, "onboarding", { db }),
        either,
      );
    } catch (err) {
      signal?.throwIfAborted();
      if (err instanceof PaidCheckBudgetError) budgetError = err;
      executionError = timeout.aborted
        ? `No answer within ${ANSWER_TIMEOUT_MS / 1000} seconds`
        : err instanceof Error ? err.message : String(err);
    }
    const cost = snapshotCallCost();
    return {
      total: cost.cost_cents === null ? null : Number(cost.cost_cents),
      // What is known for sure, also when another part of the call has no price.
      atLeast: Number(cost.cost_breakdown.known_cost_cents ?? 0),
    };
  }, EUR_USD_RATE);
  const responseTimeMs = Date.now() - began;
  // The gate refused before the executor ran: no call, so no result.
  if (budgetError) return { stop: { code: "over_budget", message: (budgetError as PaidCheckBudgetError).message } };

  const answer = output as CapabilityResult | null;
  const { passed, failureReason } = validateResult(suite, answer, executionError, plan.reliability, plan.outputSchema);
  const stop = measured.atLeast > plan.costCents
    ? { code: "cost_above_record", message: `The call cost more than the ${plan.costCents} cents the manifest records. Correct external_cost_cents before checking again.` }
    : undefined;
  return {
    row: {
      testSuiteId: suite.id,
      capabilitySlug: slug,
      passed,
      actualOutput: answer?.output ?? null,
      failureReason,
      responseTimeMs,
      outputHash: answer ? createHash("sha256").update(JSON.stringify(answer.output)).digest("hex") : null,
    },
    report: {
      test_name: suite.testName,
      passed,
      reason: reasonWithoutAnswer(failureReason),
      response_time_ms: responseTimeMs,
      measured_cost_cents: measured.total,
    },
    ...(stop ? { stop } : {}),
  };
}
