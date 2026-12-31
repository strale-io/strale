import { logWarn } from "./log.js";
import { classifyTransactionFailure } from "./transaction-failure-taxonomy.js";

/** The call path a failed execution came in on. */
export type ExecutionRail = "do_free_tier" | "do_x402" | "do_free_account" | "do_wallet" | "do_async" | "do_batch" | "x402_gateway" | "x402_solution" | "solution_execute";

/**
 * One log line per failed tool execution, so a 500, 502 or 503 in the request
 * log can be tied to a tool and a cause.
 *
 * `reason` is only classified. Error text can quote the caller's input, so it
 * is never written, and neither is anything that says who called. The failed
 * transaction row keeps the full text for the owner of the call.
 */
export function logFailedExecution(failure: {
  rail: ExecutionRail;
  slug: string;
  reason: string | null | undefined;
  /** What the caller was answered; null when the failure had no response of its own (async, one batch item). */
  httpStatus: number | null;
  durationMs: number;
  charged: boolean;
  /** For a bundle: the tools in it that failed. */
  failedSteps?: string[];
}): void {
  logWarn("execution-failed", "a tool execution failed", {
    rail: failure.rail,
    slug: failure.slug,
    category: classifyTransactionFailure(failure.reason),
    http_status: failure.httpStatus,
    duration_ms: failure.durationMs,
    charged: failure.charged,
    ...(failure.failedSteps ? { failed_steps: failure.failedSteps } : {}),
  });
}
