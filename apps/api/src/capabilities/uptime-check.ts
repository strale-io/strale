import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { validateUrl } from "../lib/url-validator.js";
import { toFetchUrl } from "../lib/target-input.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { assertSendable, failureText, LOOKUP_FAILED_FOR_NOW, lookupFailedForNow, refusalFor } from "./lib/site-probe.js";

const HTTP_TOKEN = /^[A-Z0-9!#$%&'*+.^_`|~-]+$/;
/** Methods fetch refuses to send. */
const UNSENDABLE_METHODS = new Set(["CONNECT", "TRACE", "TRACK"]);

function readMethod(value: unknown): string {
  if (value === undefined || value === null) return "GET";
  const method = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!HTTP_TOKEN.test(method) || UNSENDABLE_METHODS.has(method)) {
    throw inputRefusal(
      "'method' must be an HTTP method such as GET or HEAD.",
      "method",
      "Send 'method' as GET or HEAD, or omit it for GET.",
    );
  }
  return method;
}

function readTimeout(value: unknown): number {
  const timeout = Number(value ?? 10000);
  if (!Number.isFinite(timeout) || timeout < 1) {
    throw inputRefusal(
      "'timeout_ms' must be a number of milliseconds from 1 to 30000.",
      "timeout_ms",
      "Send 'timeout_ms' as milliseconds up to 30000, or omit it for 10000.",
    );
  }
  return Math.min(Math.trunc(timeout), 30000);
}

/** fetch says only "fetch failed"; the code of its cause says why (ENOTFOUND, CERT_HAS_EXPIRED). */
function downReason(err: unknown): string {
  const message = failureText(err);
  if (message.includes("abort")) return "timeout";
  const code = (err as { cause?: { code?: unknown } } | null)?.cause?.code;
  return typeof code === "string" ? `${message} (${code})` : message;
}

registerCapability("uptime-check", async (input: CapabilityInput) => {
  const rawUrl = ((input.url as string) ?? (input.task as string) ?? "").trim();
  if (!rawUrl) throw new Error("'url' (URL to check) is required.");

  // A bare domain gets https:// (it used to be refused outright); any other
  // scheme is left as typed, and validateUrl refuses it with private hosts.
  const url = toFetchUrl(rawUrl);
  assertSendable(url);
  await validateUrl(url);

  // Read outside the try: a bad option is the caller's to fix, never a "down" site.
  const method = readMethod(input.method);
  const timeout = readTimeout(input.timeout_ms);
  const start = Date.now();

  try {
    const response = await safeFetch(url, {
      purpose: "availability_probe",
      maxRedirects: 10,
      method,
      signal: AbortSignal.timeout(timeout),
    });

    const latencyMs = Date.now() - start;

    await discardBody(response, "uptime-check: status and headers only");
    const headers: Record<string, string> = {};
    response.headers.forEach((v, k) => { headers[k] = v; });

    return {
      output: {
        url,
        status: "up",
        status_code: response.status,
        status_text: response.statusText,
        latency_ms: latencyMs,
        // safeFetch follows redirects manually, so Response.redirected is
        // always false — compare final URL instead (review M-2).
        redirected: response.url !== url,
        final_url: response.url,
        headers: {
          server: headers["server"] ?? null,
          content_type: headers["content-type"] ?? null,
          x_powered_by: headers["x-powered-by"] ?? null,
        },
        tls: /^https:/i.test(url),
        checked_at: new Date().toISOString(),
      },
      provenance: { source: "http-check", fetched_at: new Date().toISOString() },
    };
  } catch (err: unknown) {
    // degraded-ok: a site that cannot be reached is this check's answer: it is returned as status "down" with the cause ("timeout" or the error message) in error and status_code null; what says nothing about the site is thrown, unbilled.
    const refusal = refusalFor(err);
    if (refusal) throw refusal;
    if (lookupFailedForNow(err)) {
      throw new UpstreamUnavailableError("the requested site", LOOKUP_FAILED_FOR_NOW, { code: "EAI_AGAIN", targetFault: true });
    }
    const latencyMs = Date.now() - start;

    return {
      output: {
        url,
        status: "down",
        // Null, not absent: without a response none of these is known, and the
        // manifest promises `redirected` and `status_code` in every answer.
        status_code: null,
        status_text: null,
        error: downReason(err),
        latency_ms: latencyMs,
        redirected: null,
        final_url: null,
        headers: { server: null, content_type: null, x_powered_by: null },
        tls: /^https:/i.test(url),
        checked_at: new Date().toISOString(),
      },
      provenance: { source: "http-check", fetched_at: new Date().toISOString() },
    };
  }
});
