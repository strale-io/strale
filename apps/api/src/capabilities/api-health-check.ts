import { inputRefusal, isCapabilityRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { UrlValidationError } from "../lib/url-validator.js";
import { ssrfBlocked } from "../lib/upstream-result.js";
import { safeFetch, unfollowedRedirect, type HopRequest, type SafeFetchOptions } from "../lib/safe-fetch.js";
import { toFetchUrl } from "../lib/target-input.js";
import {
  MAX_FETCHED_API_RESPONSE_BYTES,
  readTextWithLimit,
  ResourceLimitError,
} from "../lib/resource-limits.js";

registerCapability("api-health-check", async (input: CapabilityInput) => {
  const url = ((input.url as string) ?? "").trim();
  if (!url) throw new Error("'url' is required.");

  const method = ((input.method as string) ?? "GET").toUpperCase();
  const headers = (input.headers as Record<string, string>) ?? {};
  const body = input.body;
  const expectedStatus = (input.expected_status as number) ?? undefined;
  const expectedSchema = (input.expected_schema as Record<string, unknown>) ?? undefined;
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

  // F-0-006: safeFetch validates + re-validates redirects + refuses
  // DNS-rebinding. The old `redirect: "follow"` path was the classic
  // SSRF bypass (validateUrl on the first URL, then follow to private IP).
  let networkMs = 0;
  let last: HopRequest = { method, url: fullUrl };
  const fetchOptions: SafeFetchOptions & { body?: BodyInit; headers: Record<string, string> } = {
    method,
    onRequestTiming: (ms, asked) => { networkMs += ms; last = asked; },
    headers: {
      "User-Agent": "Strale/1.0 (api-health-check; admin@strale.io)",
      ...headers,
    },
    signal: AbortSignal.timeout(timeout),
  };

  if (body && method !== "GET" && method !== "HEAD") {
    fetchOptions.body = typeof body === "string" ? body : JSON.stringify(body);
    if (!headers["Content-Type"] && !headers["content-type"]) {
      (fetchOptions.headers as Record<string, string>)["Content-Type"] = "application/json";
    }
  }

  // safeFetch times each network hop after robots; add body-reading time below.
  let bodyStart: number | undefined;
  let statusCode: number;
  let responseBody: unknown = null;
  let contentType: string | null = null;
  let responseHeaders: Record<string, string> = {};
  let redirectsTo: string | null = null;

  try {
    const response = await safeFetch(fullUrl, fetchOptions);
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
  } catch (err) {
    // degraded-ok: the endpoint under test not answering (timeout, connection or TLS failure) is this check's finding, is_healthy false with the error; refusals and SSRF/URL rejections rethrow, unbilled.
    if (isCapabilityRefusal(err)) throw err;
    // An SSRF/URL refusal is a bad input, not an unhealthy endpoint: throw so
    // it is never a billed is_healthy:false (failure-billing audit, 2026-12-21).
    if (err instanceof UrlValidationError || ssrfBlocked(err)) throw err;
    const responseTimeMs = networkMs + (bodyStart === undefined ? 0 : Date.now() - bodyStart);
    return {
      output: {
        url: fullUrl,
        method,
        is_healthy: false,
        error: err instanceof Error ? err.message : String(err),
        response_time_ms: responseTimeMs,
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
  if (expectedSchema && typeof responseBody === "object" && responseBody !== null) {
    const result = basicSchemaCheck(responseBody, expectedSchema);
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
          + (expectedSchema && schemaValid === null ? " The answer was not checked against 'expected_schema'." : ""),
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

function basicSchemaCheck(data: unknown, schema: Record<string, unknown>): { valid: boolean; errors: string[] } {
  const errors: string[] = [];

  if (schema.type) {
    const actualType = Array.isArray(data) ? "array" : typeof data;
    if (actualType !== schema.type) {
      errors.push(`Expected type ${schema.type}, got ${actualType}`);
    }
  }

  if (schema.required && Array.isArray(schema.required) && typeof data === "object" && data !== null) {
    for (const key of schema.required) {
      if (!(key as string in (data as Record<string, unknown>))) {
        errors.push(`Missing required field: ${key}`);
      }
    }
  }

  if (schema.properties && typeof data === "object" && data !== null) {
    for (const [key, propSchema] of Object.entries(schema.properties as Record<string, Record<string, unknown>>)) {
      if (key in (data as Record<string, unknown>)) {
        const val = (data as Record<string, unknown>)[key];
        if (propSchema.type) {
          const actualType = Array.isArray(val) ? "array" : val === null ? "null" : typeof val;
          if (actualType !== propSchema.type) {
            errors.push(`Field '${key}': expected ${propSchema.type}, got ${actualType}`);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
