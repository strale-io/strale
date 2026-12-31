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
 *   - run the tool more than MAX_CALLS_PER_RUN times, or spend more a day than the
 *     cap in capabilities/guarded-executor.ts, counted at the cost the manifest records;
 *   - change an expected answer, a baseline, an example output or a listing;
 *   - charge a wallet, write a transaction or count as a customer's call;
 *   - publish anything the supplier sent. What this returns ends up in a public
 *     workflow log and artifact, and a supplier's text can name a person. So every
 *     text in the result is one of the fixed sentences below (REFUSED_OR_STOPPED,
 *     publicReason), with numbers, a manifest field name or a row id filled in.
 *     Never pass on an error's message, not even a part of it;
 *   - store the tool's answer. The public example output reads test_results, and
 *     an answer can hold text of web pages or a supplier that nobody has reviewed.
 *     What is kept is whether each reviewed answer held, why not, and a hash of
 *     the whole answer.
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
import { createHash, randomUUID } from "node:crypto";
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
  isUsableCost,
} from "../capabilities/guarded-executor.js";
import { setCostDeadline, snapshotCallCost, withCallCost } from "./call-cost.js";
import { getKnownAnswerFixtures, type Manifest } from "./capability-manifest-types.js";
import { checkReadiness } from "./capability-readiness.js";
import { EUR_USD_RATE } from "./currency.js";
import { checkGuaranteedFieldsPresent } from "./guaranteed-fields-sentinel.js";
import { expectedFieldsToChecks, isCheckEnforced, runKnownAnswerCheck, type KnownAnswerCheck } from "./known-answer-checks.js";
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

/** Every sentence a run can end with besides its answers. Only numbers are filled in. */
const REFUSED_OR_STOPPED = {
  not_onboarded: () => "The tool has no row yet. Run onboard first.",
  not_hidden: () => "The tool is on sale already. This check is only for a hidden tool.",
  not_waiting: () => "The tool is switched off, taken down or half onboarded, so it is not waiting to be listed.",
  not_paid_per_call: () => "This check is only for a tool whose source charges us per call (cost_class paid_prepaid).",
  not_ready: (issues: number) => `The tool is not complete (open issues: ${issues}). Run backfill with discover off and fix on: its summary lists them.`,
  no_known_answers: () => "The manifest has no known answers to check.",
  answers_differ: () => "The stored known answers are not the ones in the deployed manifest. Run backfill with discover off and fix on, then check again.",
  answer_quarantined: () => "One of the known answers is quarantined. Find out why before you pay to run it.",
  no_recorded_cost: () => "The manifest records no cost per call (external_cost_cents), so the check cannot keep to its budget.",
  over_run_cap: (answers: number, cents: number, most: number) =>
    `The tool has ${answers} known answers at ${cents} cents each. One check may run the tool ${MAX_CALLS_PER_RUN} times and one day may cost ${PAID_CHECK_DAILY_CAP_CENTS} cents, so at most ${most} fit.`,
  over_budget: (needed: number, left: number) =>
    `The check needs ${needed} more calls and today's budget for this tool has ${left} left. Try again tomorrow (UTC).`,
  cost_above_record: (cents: number) => `The call cost more than the ${cents} cents the manifest records. Correct external_cost_cents before checking again.`,
  not_all_run: (missing: number, all: number) => `${missing} of ${all} known answers were not run.`,
  answer_failed: (failed: number, run: number) => `${failed} of ${run} known answers failed.`,
} satisfies Record<string, (...numbers: number[]) => string>;
type EndCode = keyof typeof REFUSED_OR_STOPPED;

export interface PaidToolCheckAnswer {
  /** Its place in the manifest's list of known answers, from 1. */
  known_answer: number;
  /** The test_results row, which has the full reason and a hash of the answer. */
  test_result_id: string;
  passed: boolean;
  /** Why it failed, in our own words only (publicReason). Null when it passed. */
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
  errors: Array<{ code: EndCode; message: string }>;
}

const end = <C extends EndCode>(code: C, ...numbers: Parameters<(typeof REFUSED_OR_STOPPED)[C]>) => ({
  code,
  message: (REFUSED_OR_STOPPED[code] as (...n: number[]) => string)(...numbers),
});

class Refusal extends Error {
  constructor(readonly end: { code: EndCode; message: string }) {
    super(end.message);
  }
}

/** Compare as stored: jsonb keeps no key order and no undefined. */
const asStored = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null));

/**
 * Which question and expected answer a result is about. Kept with the outcome,
 * so that a passed check cannot vouch for a known answer that was changed later.
 * Always give it the test_suites row as read from the database. The database
 * orders the keys of a stored question its own way, so the same question taken
 * from the manifest can give another hash.
 */
export function knownAnswerHash(suite: { input: unknown; validationRules: unknown }): string {
  const checks = (suite.validationRules as { checks?: unknown } | null)?.checks ?? null;
  return createHash("sha256").update(JSON.stringify([suite.input ?? null, checks])).digest("hex");
}

/**
 * Why an answer failed, for the public log: which kind of failure, the HTTP
 * status when the error names one, and where the full reason is stored. It is
 * worked out from the outcome and holds no part of the error or the answer.
 * A field name comes from the manifest's own reviewed checks.
 */
function publicReason(
  outcome: { output: CapabilityResult | null; error: string | null; timedOut: boolean },
  suite: Suite,
  plan: Plan,
  testResultId: string,
): string {
  const { output, error, timedOut } = outcome;
  const kind = (): string => {
    if (timedOut) return `No answer within ${ANSWER_TIMEOUT_MS / 1000} seconds.`;
    if (error !== null) {
      const status = /\bHTTP (?:status )?([1-5]\d\d)\b/.exec(error)?.[1];
      return `The call ended with an error${status ? ` (HTTP ${status})` : ""}.`;
    }
    if (!output) return "The tool returned nothing.";
    const checks = (suite.validationRules as { checks: KnownAnswerCheck[] }).checks;
    const wrong = checks.find((c) => !runKnownAnswerCheck(c, output.output).passed && isCheckEnforced(c, plan.reliability, suite.testType));
    if (wrong) return `The answer in field ${wrong.field} is not the reviewed one.`;
    if (!checkGuaranteedFieldsPresent(output.output, plan.reliability).passed) return "A field the tool always promises is missing.";
    return "The answer did not meet the test's rules.";
  };
  return `${kind()} Full reason: test_results row ${testResultId}.`;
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
    if (!(err instanceof Refusal)) throw err;
    result.errors.push(err.end);
    return result;
  }

  const startedAt = new Date();
  const rows: Array<typeof testResults.$inferInsert> = [];
  for (const [done, suite] of plan.suites.entries()) {
    signal?.throwIfAborted();
    const answer = await runAnswer(db, slug, suite, plan, runId, signal);
    if (!answer) {
      // Another check took the calls this one had counted on.
      const left = await paidCheckCallsLeft(slug, plan.costCents, { db });
      result.errors.push(end("over_budget", plan.suites.length - done, left));
      break;
    }
    rows.push(answer.row);
    result.answers.push(answer.report);
    if (answer.costAboveRecord) {
      result.errors.push(end("cost_above_record", plan.costCents));
      break;
    }
  }
  if (rows.length === 0) return result; // Another run took the day's last call first.

  const passed = result.answers.filter((a) => a.passed).length;
  const complete = result.answers.length === plan.suites.length;
  result.status = complete && passed === plan.suites.length && result.errors.length === 0 ? "passed" : "failed";
  if (!complete) {
    result.errors.push(end("not_all_run", plan.suites.length - result.answers.length, plan.suites.length));
  }
  if (passed < result.answers.length) {
    result.errors.push(end("answer_failed", result.answers.length - passed, result.answers.length));
  }

  signal?.throwIfAborted();
  const spent = result.answers.length * plan.costCents;
  await db.transaction(async (tx) => {
    await tx.insert(testResults).values(rows);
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
          test_result_id: row.id,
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

type Suite = typeof testSuites.$inferSelect;
interface Plan {
  /** In the manifest's order, each with its place in the manifest's list. */
  suites: Array<Suite & { place: number }>;
  costCents: number;
  reliability: Record<string, string> | null;
  outputSchema: Record<string, unknown> | null;
}

/** The manifest's known answers that say what to expect, each with its place in the list. */
function reviewedAnswers(manifest: Manifest): Array<{ place: number; answer: unknown }> {
  return getKnownAnswerFixtures(manifest)
    .map((f, i) => ({ ...f, place: i + 1 }))
    .filter((f) => f.expected_fields?.length)
    .map((f) => ({ place: f.place, answer: asStored({ input: f.input, checks: expectedFieldsToChecks(f.expected_fields!) }) }));
}

/**
 * The stored known answers in the manifest's order, or null when they are not
 * exactly the manifest's: a question or expected answer differs, or one is
 * missing or extra. The listing asks this too (lib/paid-check-evidence.ts).
 */
export function matchReviewedAnswers<S extends { input: unknown; validationRules: unknown }>(
  manifest: Manifest,
  stored: S[],
): Array<S & { place: number }> | null {
  const reviewed = reviewedAnswers(manifest);
  const unmatched = [...stored];
  const suites = reviewed.flatMap(({ place, answer }) => {
    const at = unmatched.findIndex((suite) =>
      isDeepStrictEqual(answer, asStored({ input: suite.input, checks: (suite.validationRules as { checks?: unknown } | null)?.checks })));
    return at < 0 ? [] : [{ ...unmatched.splice(at, 1)[0], place }];
  });
  return suites.length < reviewed.length || unmatched.length > 0 ? null : suites;
}

/** Everything that can refuse the run, before a call is made. */
async function planCheck(db: Database, manifest: Manifest): Promise<Plan> {
  const slug = manifest.slug;
  const [row] = await db.select().from(capabilities).where(eq(capabilities.slug, slug)).limit(1);
  if (!row) throw new Refusal(end("not_onboarded"));
  if (row.visible || row.x402Enabled) {
    throw new Refusal(end("not_hidden"));
  }
  if (!row.isActive || row.deactivationReason || !["validating", "probation"].includes(row.lifecycleState)) {
    throw new Refusal(end("not_waiting"));
  }
  if (row.costClass !== "paid_prepaid" || manifest.cost_class !== "paid_prepaid") {
    throw new Refusal(end("not_paid_per_call"));
  }
  const readiness = await checkReadiness(slug, db);
  if (!readiness.ready) throw new Refusal(end("not_ready", readiness.issues.length));

  if (reviewedAnswers(manifest).length === 0) throw new Refusal(end("no_known_answers"));
  const stored = await db
    .select()
    .from(testSuites)
    .where(and(eq(testSuites.capabilitySlug, slug), eq(testSuites.testType, "known_answer"), eq(testSuites.active, true)))
    .orderBy(testSuites.testName);
  const suites = matchReviewedAnswers(manifest, stored);
  if (!suites) throw new Refusal(end("answers_differ"));
  if (suites.some((s) => s.testStatus === "quarantined")) {
    throw new Refusal(end("answer_quarantined"));
  }

  const costCents = manifest.external_cost_cents ?? 0;
  if (!isUsableCost(costCents)) throw new Refusal(end("no_recorded_cost"));
  const most = Math.min(MAX_CALLS_PER_RUN, Math.floor(PAID_CHECK_DAILY_CAP_CENTS / costCents));
  if (suites.length > most) {
    throw new Refusal(end("over_run_cap", suites.length, costCents, most));
  }
  const left = await paidCheckCallsLeft(slug, costCents, { db });
  if (suites.length > left) {
    throw new Refusal(end("over_budget", suites.length, left));
  }
  return {
    suites,
    costCents,
    reliability: row.outputFieldReliability as Record<string, string> | null,
    outputSchema: row.outputSchema as Record<string, unknown> | null,
  };
}

/**
 * Buy one answer and judge it with the test runner's own rules. Null when the
 * day's budget refused it, so nothing ran. The tool is run once and not again.
 * It may still make several requests itself, for instance when its supplier
 * answers with an error; the time limit ends the wait, not the tool.
 */
async function runAnswer(
  db: Database,
  slug: string,
  suite: Plan["suites"][number],
  plan: Plan,
  runId: string,
  signal: AbortSignal | undefined,
): Promise<{ row: typeof testResults.$inferInsert; report: PaidToolCheckAnswer; costAboveRecord: boolean } | null> {
  let output: CapabilityResult | null = null;
  let executionError: string | null = null;
  let refused = false;
  let timedOut = false;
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
      refused = err instanceof PaidCheckBudgetError;
      timedOut = timeout.aborted;
      executionError = timedOut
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
  if (refused) return null;

  const answer = output as CapabilityResult | null;
  const { passed, failureReason } = validateResult(suite, answer, executionError, plan.reliability, plan.outputSchema);
  const testResultId = randomUUID();
  return {
    row: {
      id: testResultId,
      testSuiteId: suite.id,
      capabilitySlug: slug,
      passed,
      // Never the answer itself: see the header.
      actualOutput: null,
      failureReason,
      responseTimeMs,
      outputHash: answer ? createHash("sha256").update(JSON.stringify(answer.output)).digest("hex") : null,
    },
    report: {
      known_answer: suite.place,
      test_result_id: testResultId,
      passed,
      reason: passed ? null : publicReason({ output: answer, error: executionError, timedOut }, suite, plan, testResultId),
      response_time_ms: responseTimeMs,
      measured_cost_cents: measured.total,
    },
    costAboveRecord: measured.atLeast > plan.costCents,
  };
}
