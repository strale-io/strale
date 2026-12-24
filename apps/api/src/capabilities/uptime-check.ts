import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { discardBody, safeFetch, type HopRequest } from "../lib/safe-fetch.js";
import { validateUrl } from "../lib/url-validator.js";
import { toFetchUrl } from "../lib/target-input.js";

registerCapability("uptime-check", async (input: CapabilityInput) => {
  const rawUrl = ((input.url as string) ?? (input.task as string) ?? "").trim();
  if (!rawUrl) throw new Error("'url' (URL to check) is required.");

  // A bare domain gets https:// (it used to be refused outright); any other
  // scheme is left as typed, and validateUrl refuses it with private hosts.
  const url = toFetchUrl(rawUrl);
  await validateUrl(url);

  const timeout = Math.min(Number(input.timeout_ms ?? 10000), 30000);
  const method = (input.method as string)?.toUpperCase() ?? "GET";
  // After some redirects a request goes on as GET: final_method says so when the result is about another method than the caller's.
  let last: HopRequest = { method, url };
  const start = Date.now();

  try {
    const response = await safeFetch(url, {
      purpose: "availability_probe",
      maxRedirects: 10,
      method,
      onRequestTiming: (_ms, asked) => { last = asked; },
      signal: AbortSignal.timeout(timeout),
      // redirect handling: safeFetch follows up to 3 hops with per-hop re-validation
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
        ...(last.method === method ? {} : { final_method: last.method }),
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
    // degraded-ok: a site that cannot be reached is this check's answer: it is returned as status "down" with the cause ("timeout" or the error message) in error and status_code null; refusals rethrow.
    if (isCapabilityRefusal(err)) throw err;
    const latencyMs = Date.now() - start;
    const message = err instanceof Error ? err.message : String(err);
    const isTimeout = message.includes("abort");

    return {
      output: {
        url,
        status: "down",
        status_code: null,
        error: isTimeout ? "timeout" : message,
        ...(last.method === method ? {} : { final_method: last.method }),
        latency_ms: latencyMs,
        tls: /^https:/i.test(url),
        checked_at: new Date().toISOString(),
      },
      provenance: { source: "http-check", fetched_at: new Date().toISOString() },
    };
  }
});
