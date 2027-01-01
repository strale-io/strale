/**
 * Whether a capability executes synchronously or asynchronously (DEC-22).
 *
 * Extracted from `routes/do.ts` in #436 so the policy has a name, a test, and
 * one definition that the route, the audit script and the tests all read. It
 * was previously an inline expression, which meant the only way to check a
 * capability against it was to reason about a line number.
 *
 * ## The 15-second wall no longer covers the executor
 *
 * Until `executeSync` (lib/do/dispatch.ts) was split into short transactions,
 * the sync path ran the executor INSIDE the wallet transaction, under
 * `SET LOCAL idle_in_transaction_session_timeout = '15s'`. An execution longer
 * than 15s aborted with Postgres `25P03`, unbilled but also unanswered (#434:
 * `page-speed-test`, 12.5% of successful executions past 15s).
 *
 * Now only the reservation runs under that limit. It commits before the
 * executor starts, and the executor is bounded by the call's own budget
 * (`timeout_seconds`, lib/do/timeout.ts). The threshold still decides which
 * callers hold a connection open and which get a 202 to poll.
 *
 * `scripts/audit-execution-routing.ts` is the recurring check.
 */

import { answerIsNotKept } from "./not-kept-outputs.js";

/** Above this declared average, `/v1/do` executes async and returns 202 (DEC-22). */
export const ASYNC_THRESHOLD_MS = 10_000;

/**
 * `idle_in_transaction_session_timeout` in `executeSync`'s reservation
 * transaction. It no longer bounds the executor (see above). Several tools
 * still size their own time budgets by it, and the audit script reports
 * against it.
 */
export const SYNC_TRANSACTION_WALL_MS = 15_000;

/**
 * A null latency routes SYNC. #436 flagged that as the riskiest possible
 * default — an unmeasured capability is exactly the one whose duration nobody
 * knows — and #438 measured it before deciding, rather than flipping it on the
 * argument alone.
 *
 * All 39 active capabilities with a null `avg_latency_ms`, against their real
 * completed executions (2026-08-29):
 *
 *     would get a measured value        38   (n from 236 to 4,860 each)
 *     of those, p95 above the threshold  1   (company-news, p95 28,734 ms)
 *     next highest p95                       us-product-recall-search, 9,232 ms
 *     unmeasurable (zero executions)     1   (uk-gazette-notice-search)
 *
 * So the population is not "unmeasured and therefore dangerous"; it is
 * "unmeasured and, bar one, demonstrably fast". Flipping the default to async
 * would move 38 correctly-routed fast capabilities onto a 202-and-poll
 * contract to fix one — changing the response shape for every caller of each,
 * to solve a problem that populating the field solves exactly.
 *
 * Decision: keep sync, and populate. The residual is
 * `uk-gazette-notice-search`, which has never executed, so nothing can be said
 * about its duration — it stays null and stays sync, and if it is ever called
 * and is slow, `audit-execution-routing.ts` is what surfaces it.
 * `capability-readiness.ts` already reports a null as an issue.
 *
 * A tool whose answer is not kept (lib/not-kept-outputs.ts) never runs async:
 * the caller would collect the answer from a record that does not hold it.
 */
export function shouldExecuteAsync(avgLatencyMs: number | null | undefined, slug?: string): boolean {
  return (avgLatencyMs ?? 0) > ASYNC_THRESHOLD_MS && !answerIsNotKept(slug);
}
