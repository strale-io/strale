import { refusalDetails } from "./capability-refusal.js";
import { recoveryDetails } from "./errors.js";
import { saysLater } from "./says-later.js";
import { sourceBlockDetails } from "./site-access.js";
import { UpstreamUnavailableError } from "./upstream-result.js";

/** The caller's own page or address is the cause. */
export const FINAL_FAILURE_NEXT_STEP = "The same call is not expected to work if you send it again now. Check the input, or choose another tool.";
/** Our key, our allowance or a source that is gone: nothing the caller sends can change it. */
export const FINAL_NOT_INPUT_NEXT_STEP = "The same call is not expected to work right now. This is not caused by your input. Choose another tool.";

/**
 * What to say when the same call is known to fail again, else undefined.
 *
 * A wrong "no" stops a customer's automatic retries, so this needs the tool's
 * own mark (`final`), and gives way to a message that says to try later: that
 * sentence and `retryable: false` never go out together.
 */
export function finalAdvice(err: unknown): { retryable: false; next_step: string } | undefined {
  if (!(err instanceof UpstreamUnavailableError) || !err.final || saysLater(err.message)) return undefined;
  return { retryable: false, next_step: err.targetFault ? FINAL_FAILURE_NEXT_STEP : FINAL_NOT_INPUT_NEXT_STEP };
}

/**
 * What the caller of a failed tool should do next, read from the error object
 * while it is still in reach: once it is a line of text, a failure that cannot
 * change looks like one that can. Undefined when the object says nothing; then
 * `recoveryDetails` decides from the text.
 */
export function failureAdvice(err: unknown): Record<string, unknown> | undefined {
  return refusalDetails(err) ?? sourceBlockDetails(err) ?? finalAdvice(err);
}

/**
 * The details of a failed call: may the caller send it again, and what to do
 * next. Every route gets it here while the error is in reach (single call,
 * x402, batch item, bundle, bundle step), and `storedFailureAdvice` gives the
 * same answer from the row, so no two of them can differ. `error` is the text
 * as the caller may see it.
 */
export function failedCallDetails(err: unknown, error: string): Record<string, unknown> {
  return recoveryDetails("execution_failed", "", { error, ...failureAdvice(err) });
}

/**
 * The same advice for a failure read back from its row. `error` is the text as
 * the caller may see it; `auditTrail` keeps what the caller was told when the
 * failure was final. Rows from before that was kept go by the text alone.
 */
export function storedFailureAdvice(error: string, auditTrail: unknown): Record<string, unknown> {
  const details = recoveryDetails("execution_failed", "", { error });
  const kept = auditTrail as { retryable?: unknown; next_step?: unknown } | null | undefined;
  return kept?.retryable === false && typeof kept.next_step === "string" && details.retryable !== false
    ? { ...details, retryable: false, next_step: kept.next_step } : details;
}
