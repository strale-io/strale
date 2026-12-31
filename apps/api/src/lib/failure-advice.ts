import { refusalDetails } from "./capability-refusal.js";
import { recoveryDetails } from "./errors.js";
import { sourceBlockDetails } from "./site-access.js";
import { UpstreamUnavailableError } from "./upstream-result.js";

/**
 * True when the tool itself said that the same call will fail again.
 *
 * `retryable: false` on an UpstreamUnavailableError only tells our own code not
 * to run the tool a second time inside one call. Where a later call can still
 * work, the error says `laterMayWork`, and the caller is not told otherwise.
 */
export function isFinalFailure(err: unknown): boolean {
  if (err instanceof UpstreamUnavailableError) return !err.laterMayWork;
  return err instanceof Error && (err as { retryable?: unknown }).retryable === false;
}

export const FINAL_FAILURE_NEXT_STEP = "The same call is not expected to work if you send it again now. Check the input, or choose another tool.";

/**
 * What the caller of a failed tool should do next, read from the error object
 * while it is still in reach: once it is a line of text, a failure that cannot
 * change looks like one that can. Undefined when the object says nothing; then
 * `recoveryDetails` decides from the text.
 */
export function failureAdvice(err: unknown, finalNextStep = FINAL_FAILURE_NEXT_STEP): Record<string, unknown> | undefined {
  return refusalDetails(err) ?? sourceBlockDetails(err) ??
    (isFinalFailure(err) ? { retryable: false, next_step: finalNextStep } : undefined);
}

/**
 * The same advice for a failure read back from its row. `error` is the text as
 * the caller may see it; `auditTrail` keeps what the tool said about a retry
 * (buildFailureAudit). Rows from before that was kept go by the text alone.
 */
export function storedFailureAdvice(error: string, auditTrail: unknown): Record<string, unknown> {
  const details = recoveryDetails("execution_failed", "", { error });
  const final = (auditTrail as { retryable?: unknown } | null | undefined)?.retryable === false;
  return final && details.retryable !== false ? { ...details, retryable: false, next_step: FINAL_FAILURE_NEXT_STEP } : details;
}
