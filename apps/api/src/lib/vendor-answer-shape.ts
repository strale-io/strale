/**
 * Vendor answers are checked before they are read.
 *
 * A paid vendor that changes its answer format used to surface as a TypeError
 * deep inside a capability (an opaque 500). These helpers check the answer
 * against a schema first. A mismatch throws `UpstreamUnavailableError`
 * (unbilled, never the caller's fault), writes a `vendor-answer-shape-mismatch`
 * log line that monitoring can count, and raises one alert per vendor and
 * capability per cooldown window.
 *
 * Only field names and expected-versus-actual types are logged: never the
 * vendor's values, which can contain personal data.
 */
import type { z } from "zod";
import { UpstreamUnavailableError } from "./upstream-result.js";
import { alertOnce } from "./alert-once.js";
import { logError, logWarn } from "./log.js";
import { readJsonWithLimit } from "./resource-limits.js";

export const SHAPE_ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;
export const SHAPE_MISMATCH_CODE = "ANSWER_SHAPE";

function describeIssues(error: z.ZodError): string {
  const parts = error.issues.slice(0, 5).map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
    return `${path}: ${issue.message}`;
  });
  return parts.join("; ");
}

/** Fire-and-forget on purpose: the caller's failure must not wait for, or be replaced by, an alert problem. */
function raiseShapeAlert(provider: string, capability: string, detail: string): void {
  void alertOnce(`vendor-shape:${provider}:${capability}`, SHAPE_ALERT_COOLDOWN_MS, {
    severity: "warning",
    subject: `${provider} changed its answer format (${capability})`,
    body:
      `${provider} returned an answer ${capability} could not read (${detail}). ` +
      "Calls fail without charge until the reader is updated.",
  }).catch((err) => logWarn("vendor-shape-alert-failed", "could not send shape alert", {
    provider,
    capability,
    err: err instanceof Error ? err.message : String(err),
  }));
}

/** Check an already-parsed vendor answer against a schema. */
export function parseVendorAnswer<T>(
  provider: string,
  capability: string,
  schema: z.ZodType<T>,
  body: unknown,
): T {
  const result = schema.safeParse(body);
  if (result.success) return result.data;
  const detail = describeIssues(result.error);
  logError("vendor-answer-shape-mismatch", new Error(detail), { provider, capability });
  raiseShapeAlert(provider, capability, detail);
  throw new UpstreamUnavailableError(provider, `answer did not match the expected format (${detail})`, {
    code: SHAPE_MISMATCH_CODE,
    retryable: false,
  });
}

/** Read a vendor response body as JSON, then check it. A body that is not JSON counts as a format change too. */
export async function readVendorAnswer<T>(
  provider: string,
  capability: string,
  schema: z.ZodType<T>,
  res: Response,
): Promise<T> {
  let body: unknown;
  try {
    body = await readJsonWithLimit(res);
  } catch (err) {
    const notJson = err instanceof SyntaxError;
    const detail = notJson ? "body was not JSON" : "body could not be read";
    // A SyntaxError message quotes the start of the body, so log a fixed
    // string for it; a read fault (timeout, size limit) is ours to see.
    logError("vendor-answer-shape-mismatch", notJson ? new Error(detail) : err, { provider, capability });
    // A network fault is not a format change: no format alert for it.
    if (notJson) raiseShapeAlert(provider, capability, detail);
    throw new UpstreamUnavailableError(provider, `answer did not match the expected format (${detail})`, {
      code: SHAPE_MISMATCH_CODE,
      retryable: false,
      cause: err,
    });
  }
  return parseVendorAnswer(provider, capability, schema, body);
}
