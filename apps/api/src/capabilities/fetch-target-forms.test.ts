/**
 * Failed-calls layer 1 (DEC-20261220-B): bare domains and blocked pages.
 *
 * `startsWith("http")` took "httpbin.org" for a URL and left "HTTPS://x" as
 * written; a target's 403/429 was reported as a bad address. Both were ours.
 * toFetchUrl now lower-cases the scheme (PR #1257 review S1), keeping host and
 * path as typed, so `startsWith("https://")` checks downstream see https.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchMock, fetchMock, measureMock } = vi.hoisted(() => ({ safeFetchMock: vi.fn(), fetchMock: vi.fn(), measureMock: vi.fn() }));

vi.mock("./lib/lighthouse/engine.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/lighthouse/engine.js")>()),
  measureWithLighthouse: measureMock,
}));
vi.mock("../lib/safe-fetch.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/safe-fetch.js")>()),
  safeFetch: safeFetchMock,
}));
vi.mock("../lib/robots-txt.js", () => ({
  assertRobotsAllowed: vi.fn(async () => {}),
  assertRedirectAllowed: vi.fn(async () => {}),
}));
vi.mock("../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/url-validator.js")>()),
  validateUrl: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("./lib/tech-dns.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/tech-dns.js")>()),
  lookupTechDns: vi.fn(async () => ({
    mx: [], txt: [], ns: [], cname: [], a: [],
    status: { a: "empty", mx: "empty", txt: "empty", ns: "empty", cname: "empty" },
    overall: "ok", failures: [],
  })),
}));

import { getDirectExecutor } from "./index.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import "./tech-stack-detect.js";
import "./meta-extract.js";
import "./url-to-text.js";
import "./page-speed-test.js";

const html = () =>
  new Response("<html><head><title>t</title></head><body>hello</body></html>", {
    status: 200,
    headers: { "content-type": "text/html" },
  });

beforeEach(() => {
  safeFetchMock.mockReset();
  fetchMock.mockReset();
  measureMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe.each([
  ["tech-stack-detect", "url"],
  ["meta-extract", "url"],
  ["url-to-text", "url"],
])("%s reads a bare domain, and an upper-case scheme as its lower-case form", (slug, field) => {
  it.each([
    ["httpbin.org", "https://httpbin.org"],
    ["HTTPS://Example.com/a", "https://Example.com/a"],
    ["example.com", "https://example.com"],
  ])("%s is fetched as %s", async (raw, expected) => {
    safeFetchMock.mockImplementation(async () => html());
    await getDirectExecutor(slug)!({ [field]: raw }).catch(() => undefined);
    expect(safeFetchMock).toHaveBeenCalled();
    expect(safeFetchMock.mock.calls[0][0]).toBe(expected);
  });
});

describe("page-speed-test", () => {
  beforeEach(() => {
    vi.stubEnv("BROWSERLESS_URL", "http://browser.test:3000");
    vi.stubEnv("BROWSERLESS_API_KEY", "test");
    return () => vi.unstubAllEnvs();
  });

  it("measures a bare domain starting with 'http' as https://", async () => {
    safeFetchMock.mockImplementation(async () => html());
    measureMock.mockRejectedValue(new Error("stop here"));
    await getDirectExecutor("page-speed-test")!({ url: "httpbin.org" }).catch(() => undefined);
    expect(measureMock.mock.calls[0]![0]).toMatchObject({ url: "https://httpbin.org" });
  });

  it.each(["ERRORED_DOCUMENT_REQUEST", "DNS_FAILURE"])(
    "reads %s from Lighthouse as the caller's page not loading, not as our fault",
    async (code) => {
      safeFetchMock.mockImplementation(async () => html());
      measureMock.mockResolvedValue({ lighthouseVersion: "13.9.1", chromeVersion: "121", score: null, runtimeErrorCode: code, warnings: [], audits: {} });
      const err = await getDirectExecutor("page-speed-test")!({ url: "https://example.com" }).then(
        () => { throw new Error("expected a failure"); },
        (e: unknown) => e as Error,
      );
      expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    },
  );
});

describe("url-to-text: a blocking status is the target's rule", () => {
  it.each([401, 403, 429])("HTTP %i is target_blocked", async (status) => {
    safeFetchMock.mockResolvedValue(new Response("no", { status }));
    const err = await getDirectExecutor("url-to-text")!({ url: "https://example.test/x" }).then(
      () => { throw new Error("expected a failure"); },
      (e: unknown) => e as Error,
    );
    expect(classifyTransactionFailure(err.message)).toBe("target_blocked");
  });

  it("a plain 404 stays a bad address", async () => {
    safeFetchMock.mockResolvedValue(new Response("no", { status: 404 }));
    const err = await getDirectExecutor("url-to-text")!({ url: "https://example.test/x" }).then(
      () => { throw new Error("expected a failure"); },
      (e: unknown) => e as Error,
    );
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
  });
});
