import { inputRefusal } from "../lib/capability-refusal.js";
import { ErrorList, MAX_LISTED } from "../lib/error-list.js";
import { compileSchema, type Finding, type SchemaCheck } from "../lib/json-schema-check.js";
import { withTimeLimit } from "../lib/time-limit.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { discardBody, safeFetch, unfollowedRedirect, type HopRequest } from "../lib/safe-fetch.js";
import { toFetchUrl } from "../lib/target-input.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import {
  MAX_FETCHED_API_RESPONSE_BYTES,
  readTextWithLimit,
  ResourceLimitError,
} from "../lib/resource-limits.js";
import { assertSendable, couldNotAsk, downReason, readHeaders, readMethod, refusalFor, robotsGaveNoAnswer } from "./lib/site-probe.js";

registerCapability("api-health-check", async (input: CapabilityInput) => {
  const url = ((input.url as string) ?? "").trim();
  if (!url) throw new Error("'url' is required.");

  const method = readMethod(input.method);
  const body = input.body;
  const expectedStatus = (input.expected_status as number) ?? undefined;
  const expectedSchema = input.expected_schema === "" ? undefined : input.expected_schema ?? undefined;
  // Read now, so that a schema that cannot be applied costs the endpoint no call.
  const checkBody = expectedSchema === undefined ? null : withTimeLimit(() => compileSchema(expectedSchema, "expected_schema"), uncheckable);
  const timeoutRaw = input.timeout ?? 10000;
  if (typeof timeoutRaw !== "number" || !Number.isFinite(timeoutRaw) || timeoutRaw < 100 || timeoutRaw > 30000) {
    throw inputRefusal(
      "'timeout' must be a number of milliseconds between 100 and 30000.",
      "timeout",
      "Send 'timeout' as milliseconds between 100 and 30000, or omit it for 10000.",
    );
  }
  const timeout = timeoutRaw;

  const fullUrl = toFetchUrl(url);
  assertSendable(fullUrl, "Send 'url' without the user name and password (everything before the @), and send them as an Authorization entry in 'headers'.");

  // F-0-006: safeFetch validates + re-validates redirects + refuses
  // DNS-rebinding. The old `redirect: "follow"` path was the classic
  // SSRF bypass (validateUrl on the first URL, then follow to private IP).
  let networkMs = 0;
  let last: HopRequest = { method, url: fullUrl };
  const sentBody = body && method !== "GET" && method !== "HEAD" ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined;
  const headers = readHeaders(input.headers, sentBody);
  const callerHeaders = { ...headers };
  if (sentBody !== undefined && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) callerHeaders["Content-Type"] = "application/json";

  // safeFetch times each network hop after robots; add body-reading time below.
  let bodyStart: number | undefined;
  let statusCode: number | null = null;
  let responseBody: unknown = null;
  let contentType: string | null = null;
  let responseHeaders: Record<string, string> = {};
  let redirectsTo: string | null = null;

  try {
    const response = await safeFetch(fullUrl, {
      method,
      onRequestTiming: (ms, asked) => { networkMs += ms; last = asked; },
      // No Accept of our own, so the endpoint is never asked for one format
      // and then blamed for refusing it. The caller may send one.
      headers: { "User-Agent": "Strale/1.0 (api-health-check; admin@strale.io)" },
      callerHeaders,
      body: sentBody,
      // Not a signal of our own: a slow robots.txt would use up the endpoint's
      // time, and the endpoint would be called unhealthy without being asked.
      siteTimeoutMs: timeout,
    });
    bodyStart = Date.now();
    statusCode = response.status;
    contentType = response.headers.get("content-type");
    responseHeaders = Object.fromEntries(response.headers.entries());
    redirectsTo = unfollowedRedirect(response, fullUrl);

    // Bounded (#432). The caller picks the URL, method, headers and body, so
    // the response size is entirely caller-shaped — this was the ledger's
    // most exposed read.
    //
    // The oversize case is handled HERE rather than by the outer catch on
    // purpose: this capability answers "is this endpoint healthy?", and it
    // already has the status code, headers and timing by this point. A body
    // too large to echo back is not evidence of an unhealthy endpoint, so
    // reporting `is_healthy: false` for it would be a wrong answer to the
    // question actually asked. The body is dropped, the reason is stated in
    // its place, and the health verdict is still computed from the status.
    try {
      const text = await readTextWithLimit(
        response,
        MAX_FETCHED_API_RESPONSE_BYTES,
        "url",
        "an endpoint whose response body is",
      );
      try {
        responseBody = JSON.parse(text);
      } catch {
        responseBody = text.slice(0, 5000);
      }
    } catch (err) {
      if (!(err instanceof ResourceLimitError)) throw err;
      responseBody = { note: err.message };
    }
  } catch (caught) {
    // degraded-ok: the endpoint under test not answering (timeout, connection or TLS failure) is this check's finding, is_healthy false with the error; what says nothing about the endpoint (a refusal, an SSRF/URL rejection, a failed name lookup, no connection from Strale's side) is thrown, unbilled.
    let err: unknown = caught;
    if (robotsGaveNoAnswer(caught)) {
      try {
        // Does the endpoint answer at all? As uptime-check asks it: nothing the
        // customer sent goes along and nothing of the answer is used. A redirect
        // is followed only when this is the customer's own request: another
        // method, or one without their headers (a login), may be sent elsewhere.
        const reads = method === "GET" || method === "HEAD";
        const sameRequest = reads && Object.keys(headers).length === 0;
        networkMs = 0; // The probe starts over at the first address.
        last = { method, url: fullUrl };
        const probe = await safeFetch(fullUrl, {
          purpose: "availability_probe",
          method: reads ? method : "GET",
          maxRedirects: sameRequest ? 3 : 0,
          returnOnRedirectCap: true,
          onRequestTiming: ms => { networkMs += ms; },
          signal: AbortSignal.timeout(timeout),
        });
        await discardBody(probe, "api-health-check: only whether the site answers");
      } catch (probeErr) {
        // degraded-ok: this failure is the finding; it is judged below in place of the unread robots.txt, by the same rules as a failure of the endpoint itself. When the site does answer, the robots.txt refusal stands, unbilled.
        err = probeErr;
      }
    }
    const refusal = refusalFor(err);
    if (refusal) throw refusal;
    const unasked = couldNotAsk(err);
    if (unasked) {
      throw new UpstreamUnavailableError("the requested site", unasked.detail, { code: unasked.code, targetFault: !unasked.ours, retryable: unasked.retryable });
    }
    const responseTimeMs = networkMs + (bodyStart === undefined ? 0 : Date.now() - bodyStart);
    return {
      output: {
        url: fullUrl,
        method,
        is_healthy: false,
        error: downReason(err),
        // The code when the endpoint answered and its body then broke off,
        // else null. Never absent: the manifest promises these.
        status_code: statusCode,
        response_time_ms: responseTimeMs,
        schema_valid: null,
        response_body: null,
        ...(last.method === method ? {} : { final_method: last.method, final_url: last.url, note: noteAfterRedirect(method, last, fullUrl) }),
      },
      provenance: { source: "http-request", fetched_at: new Date().toISOString() },
    };
  }

  const responseTimeMs = networkMs + (bodyStart === undefined ? 0 : Date.now() - bodyStart);

  // Check expected status
  let statusValid = true;
  if (expectedStatus !== undefined) {
    statusValid = statusCode === expectedStatus;
  } else {
    statusValid = statusCode >= 200 && statusCode < 400;
  }

  // Basic schema validation if provided
  let schemaValid: boolean | null = null;
  let schemaErrors: string[] = [];
  if (checkBody && typeof responseBody === "object" && responseBody !== null) {
    const result = schemaCheck(responseBody, checkBody);
    schemaValid = result.valid;
    schemaErrors = result.errors;
  }

  return {
    output: {
      url: fullUrl,
      method,
      is_healthy: statusValid && (schemaValid === null || schemaValid),
      status_code: statusCode,
      response_time_ms: responseTimeMs,
      content_type: contentType,
      status_valid: statusValid,
      expected_status: expectedStatus ?? "2xx/3xx",
      schema_valid: schemaValid,
      schema_errors: schemaErrors.length > 0 ? schemaErrors : undefined,
      response_body: responseBody,
      response_headers: responseHeaders,
      ...(last.method === method ? {} : { final_method: last.method, final_url: last.url, note: noteAfterRedirect(method, last, fullUrl) }),
      ...(redirectsTo === null ? {} : {
        redirects_to: redirectsTo,
        note: "The endpoint redirects to another address, and the body was not sent on. is_healthy is about the redirect only."
          + (sameTarget(redirectsTo, fullUrl) ? "" : " To check that address, send it as 'url'.")
          + (checkBody && schemaValid === null ? " The answer was not checked against 'expected_schema'." : ""),
      }),
    },
    provenance: { source: "http-request", fetched_at: new Date().toISOString() },
  };
});

/** For an answer to another method than the caller's: after some redirects a request goes on as GET. */
function noteAfterRedirect(method: string, last: HopRequest, asked: string): string {
  return `The endpoint redirected, and the last request was a ${last.method} without a body to the address in final_url.`
    + (sameTarget(last.url, asked) ? "" : ` To check that address with ${method}, send it as 'url'.`);
}

/** Whether two addresses ask for the same thing; the part after # is never sent. */
function sameTarget(a: string, b: string): boolean {
  const [x, y] = [new URL(a), new URL(b)];
  x.hash = y.hash = "";
  return x.href === y.href;
}

const uncheckable = () => inputRefusal("'expected_schema' must be a schema that can be checked in one call.", "expected_schema", "Send 'expected_schema' with simpler patterns, without repeats inside repeats, or with less nesting.");

function schemaCheck(data: unknown, check: SchemaCheck): { valid: boolean; errors: string[] } {
  const found = new ErrorList();
  const errors = withTimeLimit(() => {
    // ErrorList counts and caps; this tool gives each finding as one sentence.
    check(data, (f) => found.add(f.path, () => sentence(f)));
    return found.listed.map((e) => e.message);
  }, uncheckable);
  if (found.count > MAX_LISTED) errors.push(`Lists the first ${MAX_LISTED} of ${found.count} errors.`);
  return { valid: found.count === 0, errors };
}

function sentence(f: Finding): string {
  const field = f.path.slice(2);
  if (f.keyword === "required") return `Missing required field: ${field}`;
  if (f.keyword !== "type") return field ? `Field '${field}': ${f.message()}` : f.message();
  const actual = f.received() === "integer" ? "number" : f.received();
  return field ? `Field '${field}': expected ${f.expected()}, got ${actual}` : `Expected type ${f.expected()}, got ${actual}`;
}
