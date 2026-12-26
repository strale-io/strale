/**
 * Failed-calls round 4 (DEC-20261220-B layer 1): the page tools, page speed,
 * and what the buyer and the daily digest are told about a site that did not
 * answer. dns-lookup is in capabilities/dns-lookup.timeouts.test.ts, the
 * registry wait in capabilities/domain-age-check.test.ts and the screenshot
 * inputs in capabilities/screenshot-url.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchMock, measureMock } = vi.hoisted(() => ({ safeFetchMock: vi.fn(), measureMock: vi.fn() }));
vi.mock("../capabilities/lib/lighthouse/engine.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../capabilities/lib/lighthouse/engine.js")>()),
  measureWithLighthouse: measureMock,
}));
vi.mock("./safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./safe-fetch.js")>()),
  safeFetch: safeFetchMock,
}));
vi.mock("./url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./url-validator.js")>()),
  validateUrl: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./robots-txt.js", () => ({
  assertRobotsAllowed: vi.fn(async () => {}),
  assertRedirectAllowed: vi.fn(async () => {}),
}));

import { getDirectExecutor } from "../capabilities/index.js";
import "../capabilities/url-to-text.js";
import "../capabilities/base64-encode-url.js";
import "../capabilities/page-speed-test.js";
import { tooHeavy } from "../capabilities/lib/lighthouse/engine.js";
import { isUserInputError } from "./circuit-breaker.js";
import { isCapabilityRefusal } from "./capability-refusal.js";
import { defaultTimeoutSeconds, doTimeoutSeconds } from "./do/timeout.js";
import { outcomeFromError } from "./execution-outcome.js";
import { normalizeErrorSignature } from "./failure-digest.js";
import { sanitizeFailureReason } from "./sanitize.js";
import { classifyTransactionFailure } from "./transaction-failure-taxonomy.js";
import { targetUnavailable, UpstreamUnavailableError } from "./upstream-result.js";

const failure = (slug: string, input: Record<string, unknown>) =>
  getDirectExecutor(slug)!(input).then(
    () => { throw new Error("expected a failure"); },
    (e: unknown) => e as Error,
  );

/** A 200 whose body breaks off with `error` after the first bytes. */
function brokenBody(error: unknown): Response {
  let sent = false;
  return new Response(new ReadableStream({
    pull(controller) {
      if (sent) return controller.error(error);
      sent = true;
      controller.enqueue(new TextEncoder().encode("<html><body>half a"));
    },
  }), { status: 200, headers: { "content-type": "text/html" } });
}

describe("a site that stalls or drops the connection halfway is the target's failure", () => {
  beforeEach(() => safeFetchMock.mockReset());

  it.each(["url-to-text", "base64-encode-url"])("%s: unbilled, not counted, no breaker", async (slug) => {
    for (const error of [
      new DOMException("The operation was aborted due to timeout", "TimeoutError"),
      Object.assign(new TypeError("terminated"), { cause: Object.assign(new Error("read"), { code: "ECONNRESET" }) }),
    ]) {
      safeFetchMock.mockResolvedValueOnce(brokenBody(error));
      const err = await failure(slug, { url: "https://example.test/doc" });
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "target", counts_against_capability: false });
      expect(isUserInputError(err.message)).toBe(true);
    }
  });

  it("NEGATIVE CONTROL: a body over our size cap stays the refusal it was", async () => {
    safeFetchMock.mockResolvedValueOnce(new Response("x", { status: 200, headers: { "content-type": "text/plain", "content-length": "999999999" } }));
    expect(isCapabilityRefusal(await failure("base64-encode-url", { url: "https://example.test/big" }))).toBe(true);
  });
});

describe("page-speed-test gets the time a Lighthouse run needs", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("POST /v1/do gives it 50 seconds when the caller names no budget; the caller's value still wins", () => {
    expect(defaultTimeoutSeconds("page-speed-test")).toBe(50);
    expect(doTimeoutSeconds(20, "page-speed-test")).toBe(20);
    expect(defaultTimeoutSeconds("url-to-text")).toBe(30);
  });

  it("a page that outlasts the measurement says what happened and is not retried", async () => {
    vi.stubEnv("BROWSERLESS_URL", "http://browser.test:3000");
    vi.stubEnv("BROWSERLESS_API_KEY", "test");
    safeFetchMock.mockImplementation(async () => new Response("<html><title>t</title>hello</html>", { headers: { "content-type": "text/html" } }));
    measureMock.mockRejectedValue(tooHeavy("https://example.com", "timeout"));
    const err = await failure("page-speed-test", { url: "https://example.com" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).retryable).toBe(false);
    expect(classifyTransactionFailure(err.message)).toBe("timeout");
    // The page's doing: three slow pages in a row must not suspend the tool for everyone.
    expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: false });
    expect(isUserInputError(err.message)).toBe(true);
  });
});

describe("a site that did not answer is not reported as Strale being down", () => {
  const messageFor = (code: string) =>
    targetUnavailable("website shop.customer.test", Object.assign(new TypeError("fetch failed"), { cause: Object.assign(new Error("x"), { code }) })).message;

  it.each([
    ["ENOTFOUND", "URL did not answer, its host name does not resolve.", "caller_input"],
    ["ECONNRESET", "URL did not answer, the site closed the connection; retry later.", "upstream"],
    ["ECONNREFUSED", "URL did not answer, the site refused the connection; retry later.", "upstream"],
    ["ETIMEDOUT", "URL did not answer, the connection timed out; retry later.", "timeout"],
  ])("%s", (code, words, cls) => {
    const shown = sanitizeFailureReason(messageFor(code));
    expect(shown).toContain(words);
    expect(shown).not.toMatch(/Service temporarily|customer\.test/);
    expect(sanitizeFailureReason(shown)).toBe(shown);
    expect(classifyTransactionFailure(shown)).toBe(cls);
    expect(normalizeErrorSignature(shown)).toBe(words);
    expect(isUserInputError(shown)).toBe(true);
  });

  it("NEGATIVE CONTROL: a resolver or socket code in any other message keeps the canned wording", () => {
    expect(sanitizeFailureReason("connect ECONNREFUSED chromium.railway.internal:8080")).toBe("Service temporarily unreachable");
    expect(sanitizeFailureReason("URL did not answer (ENOTFOUND) and then getaddrinfo ENOTFOUND db.internal")).toBe("Service temporarily unreachable");
  });
});

describe("digest signatures of upstream errors carry the reason, never the subject", () => {
  it.each([
    ["Upstream unavailable: website shop.customer.test: URL returned HTTP 503, a server error on the site itself; retry later.", /^URL returned HTTP .*\[HTTP 503\]$/],
    ["external service unavailable: Acme Secret GmbH: URL did not answer (timeout); retry later.", /^URL did not answer \(timeout\); retry later\.$/],
    ["Upstream unavailable: shop.customer.test:8443: Acme said octocatsecret", /^[^A]*$/],
    ["Upstream unavailable: Acme Secret GmbH", /unavailable$/],
  ])("%s", (raw, expected) => {
    const out = normalizeErrorSignature(raw);
    expect(out).toMatch(expected);
    expect(out).not.toMatch(/customer|Acme|Secret|GmbH|octocat|8443/i);
  });
});
