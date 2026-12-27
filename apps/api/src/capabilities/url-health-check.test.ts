/**
 * Regression tests for url-health-check's redirect-following bug (Phase-4
 * tail fix, MEDIUM-5, 2026-08-17 review).
 *
 * Same bug class as redirect-trace.ts before its own fix: this executor's
 * comment claimed "safeFetch with maxRedirects: 0 returns the 3xx so we can
 * walk the chain ourselves" — but without `returnOnRedirectCap: true`,
 * safeFetch's `followRedirects` increments hop to 1 on the first redirect
 * and throws "Too many redirects (>0)" whenever hop > maxRedirects, which
 * with maxRedirects: 0 is ALWAYS true on the first redirect. Any URL with a
 * real redirect failed this whole capability instead of reporting the
 * redirect chain (follow_redirects: true) or the bare 3xx status
 * (follow_redirects: false).
 *
 * `validateUrl` is mocked to reject literal loopback IPs (mirroring the
 * real implementation's `net.isIP` fast path, no DNS needed) and accept
 * everything else — deterministic and network-free, same pattern as
 * redirect-trace.test.ts.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/url-validator.js", async (original) => ({
  ...(await original<typeof import("../lib/url-validator.js")>()),
  validateUrl: vi.fn(async (u: string) => {
    if (/127\.0\.0\.1|::1|localhost/.test(String(u))) {
      throw new Error("This URL targets a restricted address.");
    }
  }),
}));

import { getDirectExecutor } from "./index.js";
import "./url-health-check.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { sanitizeFailureReason } from "../lib/sanitize.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { outcomeFromError } from "../lib/execution-outcome.js";

describe("url-health-check", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("follows a redirect chain to the final 200 (the core bug case, follow_redirects: true)", async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u === "https://example.test/start") {
        return new Response(null, {
          status: 301,
          headers: { location: "https://example.test/end", server: "test-srv" },
        });
      }
      if (u === "https://example.test/end") {
        return new Response(null, { status: 200, headers: { "content-type": "text/html" } });
      }
      throw new Error(`unexpected fetch to ${u}`);
    });

    const exec = getDirectExecutor("url-health-check")!;
    const result = await exec({ url: "https://example.test/start" });
    const output = result.output as Record<string, unknown>;

    // Pre-fix this threw "Too many redirects (>0)" on the very first hop.
    expect(output.status_code).toBe(200);
    expect(output.final_url).toBe("https://example.test/end");
    expect(output.is_up).toBe(true);
    expect(output.redirect_chain).toEqual([
      { url: "https://example.test/start", status: 301 },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("reports the bare 3xx status when follow_redirects is false, instead of throwing", async () => {
    fetchMock.mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: { location: "https://example.test/end" },
      }),
    );

    const exec = getDirectExecutor("url-health-check")!;
    const result = await exec({ url: "https://example.test/start", follow_redirects: false });
    const output = result.output as Record<string, unknown>;

    expect(output.status_code).toBe(302);
    expect(output.final_url).toBe("https://example.test/start");
    // is_up's window is [200,400) — a bare 3xx (unfollowed) still counts as
    // "up" (the server responded); it just isn't the ultimate destination.
    expect(output.is_up).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("reports a non-redirecting 200 directly with no redirect chain", async () => {
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));

    const exec = getDirectExecutor("url-health-check")!;
    const result = await exec({ url: "https://example.test/ok" });
    const output = result.output as Record<string, unknown>;

    expect(output.status_code).toBe(200);
    expect(output.redirect_chain).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  // The guide check-websites-after-deploy promises a failed, unbilled item.
  const fetchFailed = (cause: object) => Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), cause) });
  it.each([
    ["unknown host", fetchFailed({ code: "ENOTFOUND" }), "URL did not answer, its host name does not resolve", false],
    ["refused", fetchFailed({ code: "ECONNREFUSED" }), "URL did not answer, the site refused the connection", true],
    ["lookup failing for now", fetchFailed({ code: "EAI_AGAIN" }), "its host name could not be looked up for now", true],
    ["expired certificate", fetchFailed({ code: "CERT_HAS_EXPIRED" }), "its certificate was not accepted (CERT_HAS_EXPIRED)", false],
    ["self-signed certificate", fetchFailed({ code: "DEPTH_ZERO_SELF_SIGNED_CERT" }), "its certificate was not accepted", false],
    ["incomplete certificate chain", fetchFailed({ code: "UNABLE_TO_VERIFY_LEAF_SIGNATURE" }), "its certificate was not accepted", false],
    ["certificate for another name", fetchFailed({ code: "ERR_TLS_CERT_ALTNAME_INVALID" }), "its certificate was not accepted", false],
    ["https to a plain http port", fetchFailed({ code: "ERR_SSL_WRONG_VERSION_NUMBER" }), "a secure connection could not be set up", false],
    ["not HTTP, with a code", fetchFailed({ code: "HPE_INVALID_CONSTANT" }), "URL did not answer with a valid HTTP response", false],
    ["not HTTP, no code", fetchFailed({}), "URL did not answer with a valid HTTP response", false],
    ["timeout", new DOMException("The operation was aborted due to timeout", "TimeoutError"), "URL did not answer (timeout). Send a larger 'timeout'", false],
  ])("a site that cannot be reached fails unbilled, says why and does not count against the tool: %s", async (_name, thrown, words, retryable) => {
    fetchMock.mockRejectedValue(thrown);
    for (const follow_redirects of [true, false]) {
      const err = await failure({ url: "https://example.test/", follow_redirects });
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect(sanitizeFailureReason(err.message)).toContain(words);
      expect((err as UpstreamUnavailableError).retryable).toBe(retryable);
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "target", counts_against_capability: false });
      expect(isUserInputError(err.message)).toBe(true);
    }
  });

  it("refuses a port no web request may use, before any request", async () => {
    const err = await failure({ url: "http://example.test:6000/" });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain("port 6000");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("leaves an error that is not about the connection as it is", async () => {
    const bug = new Error("something else");
    fetchMock.mockRejectedValue(bug);
    expect(await failure({ url: "https://example.test/" })).toBe(bug);
  });
});

function failure(input: Record<string, unknown>): Promise<Error> {
  return getDirectExecutor("url-health-check")!(input).then(
    () => { throw new Error("expected a failure"); },
    (e: Error) => e,
  );
}
