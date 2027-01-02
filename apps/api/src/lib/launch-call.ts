/**
 * The one real call a new tool needs before it goes on sale (DEC-20270102-B).
 *
 * POST /v1/do answers "unknown" for a hidden tool, so the call cannot go in
 * through the door. It runs the same code behind it: the checks that route
 * makes before a call, then executeFreeTierAuthenticated, which runs, records,
 * audits and receipts an account's call that costs nothing. What it leaves out
 * is the wallet: nothing is reserved or charged.
 *
 * The caller is our own system account, whose address every customer and revenue
 * count leaves out (lib/internal-accounts.ts), and the price is 0.
 */
import { Hono } from "hono";
import { and, eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { capabilities, testSuites } from "../db/schema.js";
import { assertGuardedAllow } from "../capabilities/guarded-executor.js";
import { getExecutor } from "../capabilities/index.js";
import type { AppEnv } from "../types.js";
import { setCostDeadline, withCallCost } from "./call-cost.js";
import { checkCircuitBreaker } from "./circuit-breaker.js";
import { EUR_USD_RATE } from "./currency.js";
import { hasMissingRequiredCredential } from "./dependency-manifest.js";
import { executeFreeTierAuthenticated } from "./do/dispatch.js";
import { doTimeoutSeconds } from "./do/timeout.js";
import { shouldExecuteAsync } from "./execution-routing.js";
import { computeIdempotencyFingerprint } from "./idempotency-fingerprint.js";
import { validateDispatchInput } from "./input-validation.js";
import { inputForFingerprint } from "./never-persist-inputs.js";
import { readJsonWithLimit } from "./resource-limits.js";
import { getSystemUserId } from "./test-runner.js";
import { computeFreshnessGrade } from "./trust-grade.js";

export interface LaunchCallResult {
  passed: boolean;
  /** Our own words, or the tool's error. For the event log, never for a public page. */
  reason: string | null;
  transactionId: string | null;
}

const refused = (reason: string): LaunchCallResult => ({ passed: false, reason, transactionId: null });

export async function makeLaunchCall(slug: string): Promise<LaunchCallResult> {
  const db = getDb();
  const [capability] = await db.select().from(capabilities).where(eq(capabilities.slug, slug)).limit(1);
  if (!capability || !capability.isActive) return refused("the tool has no active row");
  // Our tests never buy a supplier call, and neither does this.
  if (capability.costClass !== "free_unlimited" && capability.costClass !== "free_quota" && capability.costClass !== "paid_with_free_tier") {
    return refused(`cost class '${capability.costClass}' charges us per call`);
  }
  if (shouldExecuteAsync(capability.avgLatencyMs, slug)) return refused("the tool runs as a background job, which this call does not cover");

  // A question with a reviewed answer: the first known answer.
  const [suite] = await db
    .select({ input: testSuites.input })
    .from(testSuites)
    .where(and(eq(testSuites.capabilitySlug, slug), eq(testSuites.testType, "known_answer"), eq(testSuites.active, true)))
    .orderBy(testSuites.testName)
    .limit(1);
  if (!suite) return refused("the tool has no known answer to ask for");
  const input = (suite.input ?? {}) as Record<string, unknown>;

  const invalid = validateDispatchInput(slug, "wallet", capability.inputSchema, input);
  if (invalid) return refused(`the input was refused: ${invalid.message}`);
  if (hasMissingRequiredCredential(slug)) return refused("a credential the tool needs is missing");
  const executor = getExecutor(slug);
  if (!executor) return refused("the tool has no executor");

  const userId = await getSystemUserId();
  try {
    await assertGuardedAllow(slug, { kind: "customer_paid", userId, transactionId: null });
  } catch (err) {
    return refused(err instanceof Error ? err.message : String(err));
  }
  const breaker = await checkCircuitBreaker(slug);
  if (!breaker.allowed) return refused("its circuit breaker is open");

  // The function below answers an HTTP request, so give it one. Never listens.
  const app = new Hono<AppEnv>();
  app.post("/", async (c) => {
    c.set("clientMeta", { client_header: "strale-launch-check" });
    const answer = await executeFreeTierAuthenticated({
      c,
      db,
      user: { id: userId },
      capability,
      executor,
      executionInput: input,
      idempotencyKey: null,
      idempotencyFingerprint: computeIdempotencyFingerprint({ rail: "capability", capabilitySlug: slug, inputs: inputForFingerprint(slug, input) }),
      outputSchema: (capability.outputSchema ?? {}) as Record<string, unknown>,
      freshness: computeFreshnessGrade({
        freshnessCategory: capability.freshnessCategory,
        dataUpdateCycleDays: capability.dataUpdateCycleDays,
        datasetLastUpdated: capability.datasetLastUpdated,
      }),
      metered: false,
      beforeStart: null,
      now: new Date(),
    });
    return answer ?? c.json({ message: "no answer" }, 500);
  });

  const timeoutMs = doTimeoutSeconds(undefined, slug) * 1000;
  return withCallCost(async () => {
    setCostDeadline(timeoutMs);
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); });
    try {
      // A customer would have stopped waiting here, so a late answer is a failure.
      const response = await Promise.race([app.request("/", { method: "POST" }), late]);
      if (!response) return refused(`no answer within ${timeoutMs / 1000} seconds`);
      const body = (await readJsonWithLimit(response).catch(() => null)) as
        | { result?: { transaction_id?: string }; details?: { transaction_id?: string; error?: string }; message?: string }
        | null;
      const transactionId = body?.result?.transaction_id ?? body?.details?.transaction_id ?? null;
      return response.status === 200 && transactionId
        ? { passed: true, reason: null, transactionId }
        : { passed: false, reason: body?.details?.error ?? body?.message ?? `HTTP ${response.status}`, transactionId };
    } finally {
      clearTimeout(timer);
    }
  }, EUR_USD_RATE);
}
