/**
 * page-speed-test over our own Lighthouse run. The run itself is mocked here
 * (its bounds are in lib/lighthouse/engine.test.ts); this covers what the
 * caller gets: the same fields as before, null with a reason for a score that
 * was not measured, and an unbilled failure for everything that measured
 * nothing.
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { logWarnMock, measureMock, validateMock, robotsMock, preflightMock } = vi.hoisted(() => ({
  logWarnMock: vi.fn(), measureMock: vi.fn(), validateMock: vi.fn(), robotsMock: vi.fn(), preflightMock: vi.fn(),
}));
vi.mock("./lib/lighthouse/engine.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/lighthouse/engine.js")>()),
  measureWithLighthouse: measureMock,
}));
vi.mock("../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/log.js")>()),
  logWarn: logWarnMock,
}));
vi.mock("../lib/url-validator.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/url-validator.js")>()),
  validateUrl: validateMock,
}));
vi.mock("../lib/robots-txt.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/robots-txt.js")>()),
  assertRobotsAllowed: robotsMock,
}));
vi.mock("./lib/web-provider.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lib/web-provider.js")>()),
  assertPlainPreflightAllowed: preflightMock,
}));

import { getDirectExecutor } from "./index.js";
import "./page-speed-test.js";
import { MIN_RUN_MS, tooHeavy, type MeasureOptions } from "./lib/lighthouse/engine.js";
import { STRALE_USER_AGENT } from "../lib/user-agent.js";
import type { AuditSummary, LighthouseReport } from "./lib/lighthouse/shared.js";
import { currentCallCost, withCallCost } from "../lib/call-cost.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { PAGE_SPEED_TIMEOUT_ADVICE, x402CallBudgetMs } from "../lib/do/timeout.js";
import { outcomeFromError, shouldCountAgainstCapability } from "../lib/execution-outcome.js";
import { classifyTransactionFailure, countsAgainstCapability } from "../lib/transaction-failure-taxonomy.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { UrlValidationError } from "../lib/url-validator.js";

const audit = (over: Partial<AuditSummary>): AuditSummary => ({
  title: "", description: "", score: null, numericValue: null, displayValue: null,
  errorMessage: null, detailsType: null, overallSavingsMs: null, metricSavings: {}, ...over,
});

function report(over: Partial<LighthouseReport> = {}): LighthouseReport {
  return {
    lighthouseVersion: "13.9.1", chromeVersion: "121", score: 0.87, runtimeErrorCode: null, finalUrl: "https://example.com/", loadCut: false, warnings: [],
    audits: {
      "largest-contentful-paint": audit({ title: "Largest Contentful Paint", numericValue: 2400.5 }),
      "first-contentful-paint": audit({ title: "First Contentful Paint", numericValue: 1200.25 }),
      "cumulative-layout-shift": audit({ title: "Cumulative Layout Shift", numericValue: 0.0512 }),
      "total-blocking-time": audit({ title: "Total Blocking Time", numericValue: 310.7 }),
      "speed-index": audit({ title: "Speed Index", numericValue: 3300.9 }),
      "server-response-time": audit({ numericValue: 180.4 }),
      "unused-javascript": audit({ title: "Reduce unused JavaScript", description: "Remove dead code.", score: 1, detailsType: "opportunity", overallSavingsMs: 1234.6 }),
      "render-blocking-insight": audit({ title: "Render-blocking requests", description: "Defer them.", score: 0, displayValue: "Est savings of 900 ms", metricSavings: { FCP: 900, LCP: 850 } }),
    },
    ...over,
  };
}

const run = (inputs: Record<string, unknown> = { url: "https://example.com" }) => getDirectExecutor("page-speed-test")!(inputs);
const failure = (inputs?: Record<string, unknown>) =>
  run(inputs).then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as Error);
const withCallDeadline = <T,>(deadline: number, call: () => Promise<T>) =>
  withCallCost(() => { currentCallCost()!.deadline = deadline; return call(); }, 1.1);
const sent = () => measureMock.mock.calls[0]![0] as MeasureOptions;

beforeEach(() => {
  logWarnMock.mockReset();
  for (const mock of [measureMock, validateMock, robotsMock, preflightMock]) mock.mockReset().mockResolvedValue(undefined);
  measureMock.mockResolvedValue(report());
  vi.stubEnv("BROWSERLESS_URL", "http://browser.test:3000");
  vi.stubEnv("BROWSERLESS_API_KEY", "test-token");
  return () => vi.unstubAllEnvs();
});

describe("a normal page", () => {
  it("returns the fields it always had, and says how they were measured", async () => {
    measureMock.mockResolvedValue(report({ warnings: ["The page loaded too slowly to finish within the time limit."] }));
    const { output, provenance } = await run();
    expect(output).toEqual({
      url: "https://example.com",
      final_url: "https://example.com/",
      strategy: "mobile",
      performance_score: 87,
      performance_score_missing_reason: null,
      grade: "B",
      metrics: { lcp_ms: 2401, fcp_ms: 1200, cls_score: 0.051, tbt_ms: 311, ttfb_ms: 180, speed_index: 3301 },
      opportunities: [
        { title: "Reduce unused JavaScript", savings_ms: 1235, description: "Remove dead code." },
        { title: "Render-blocking requests", savings_ms: 900, description: "Defer them." },
      ],
      diagnostics: [{ title: "Render-blocking requests", description: "Defer them.", displayValue: "Est savings of 900 ms" }],
      measurement: {
        tool: "Lighthouse 13.9.1",
        browser: "Chrome 121",
        data_type: "lab",
        device: expect.stringContaining("simulated phone"),
        location: expect.stringContaining("Netherlands"),
        warnings: ["The page loaded too slowly to finish within the time limit."],
      },
    });
    expect(provenance.source).toBe("lighthouse");
  });

  it("measures the caller's strategy as an openly named bot, over the shared browser service", async () => {
    const { output } = await run({ url: "example.com", strategy: "Desktop" });
    expect(sent()).toMatchObject({ url: "https://example.com", strategy: "desktop" });
    expect(sent().userAgent).toBe(STRALE_USER_AGENT);
    await run();
    expect(measureMock.mock.calls[1]![0].userAgent).toBe(`${STRALE_USER_AGENT} Mobile`);
    expect(sent().browserWSEndpoint).toMatch(/^ws:\/\/browser\.test:3000\/\?token=test-token&/);
    expect((output.measurement as { device: string }).device).toContain("simulated desktop");
  });
});

describe("a score that was not measured is null with a reason, never filled in", () => {
  it("names the metric Lighthouse could not measure and keeps the ones it could", async () => {
    const partial = report({ score: null });
    partial.audits["largest-contentful-paint"] = audit({ title: "Largest Contentful Paint", errorMessage: "NO_LCP" });
    measureMock.mockResolvedValue(partial);
    const { output } = await run();
    expect(output).toMatchObject({ performance_score: null, grade: null, metrics: { lcp_ms: null, fcp_ms: 1200 } });
    expect(output.performance_score_missing_reason).toMatch(/could not measure Largest Contentful Paint/);
  });

  it("a score of 0 stays 0", async () => {
    measureMock.mockResolvedValue(report({ score: 0 }));
    expect((await run()).output).toMatchObject({ performance_score: 0, grade: "F", performance_score_missing_reason: null });
  });

  it.each([
    ["nothing measured", report({ score: null, audits: {} })],
    ["Lighthouse's own fault", report({ score: null, runtimeErrorCode: "NO_TRACING_STARTED" })],
  ])("%s is an unbilled failure that counts against us", async (_label, bad) => {
    measureMock.mockResolvedValue(bad);
    const err = await failure();
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: true });
    expect(isUserInputError(err.message)).toBe(false);
  });
});

describe("a page that cannot be loaded is the caller's page", () => {
  it.each(["FAILED_DOCUMENT_REQUEST", "ERRORED_DOCUMENT_REQUEST", "DNS_FAILURE", "NO_FCP", "NOT_HTML"])("%s", async (code) => {
    measureMock.mockResolvedValue(report({ score: null, runtimeErrorCode: code }));
    const err = await failure();
    expect(err.message).toMatch(/'url' must be a page Lighthouse can load/);
    expect(err.message).not.toContain(code);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(countsAgainstCapability("caller_input")).toBe(false);
    expect(isUserInputError(err.message)).toBe(true);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(outcomeFromError(err)).toMatchObject({ billable: false });
  });
});

describe("no browser is opened for", () => {
  beforeEach(() => () => expect(measureMock).not.toHaveBeenCalled());
  it("a call without a url", async () => {
    expect((await failure({})).message).toMatch(/'url' is required/);
  });
  it("an unknown strategy", async () => {
    expect((await failure({ url: "https://example.com", strategy: "tablet" })).message).toMatch(/'strategy' must be 'mobile' or 'desktop'/);
  });
  it("a blocklisted site", async () => {
    expect(outcomeFromError(await failure({ url: "https://www.linkedin.com/in/someone" }))).toMatchObject({ billable: false });
  });
  it.each([["a private address", validateMock], ["a page robots.txt disallows", robotsMock], ["a site that blocks a plain visit", preflightMock]])("%s", async (_label, gate) => {
    const refusal = new Error("refused");
    gate.mockRejectedValue(refusal);
    expect(await failure()).toBe(refusal);
  });
  it.each([
    [404, "text/html"], [410, "text/html; charset=utf-8"], [200, "application/pdf"], [206, "application/json"],
  ])("a first look answered with HTTP %i %s", async (status, contentType) => {
    preflightMock.mockImplementation(async (_url, opts) => { opts.onAnswer?.(status, contentType); });
    expect((await failure()).message).toMatch(/'url' must be a page Lighthouse can load/);
  });
  it("a missing browser service", async () => {
    vi.stubEnv("BROWSERLESS_URL", "");
    expect(outcomeFromError(await failure())).toMatchObject({ billable: false });
  });
  it("a call with too little time, naming the setting to change", async () => {
    const err = await withCallDeadline(Date.now() + 9_000, () => failure());
    expect(err.message).toMatch(/needs at least 40 seconds.* On POST \/v1\/do send timeout_seconds 50 to 60, or leave it out\.$/);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: false });
  });
});

it.each([[206, "text/html"], [200, "application/xhtml+xml"], [200, ""], [416, "text/plain"], [503, "text/plain"]])("a first look answered with HTTP %i %s is measured", async (status, contentType) => {
  preflightMock.mockImplementation(async (_url, opts) => { opts.onAnswer?.(status, contentType); });
  expect((await run()).output.performance_score).toBe(87);
});

describe("the time it may take", () => {
  it("fits the 50 seconds that POST /v1/do and x402 give it, with room to answer", async () => {
    expect(x402CallBudgetMs("page-speed-test")).toBe(50_000);
    const before = Date.now();
    await run();
    expect(sent().deadline - before).toBeGreaterThan(48_000);
    expect(sent().deadline - before).toBeLessThan(49_500);
  });

  it("timeout_seconds 60, which the timeout message advises, does give a slow page longer", async () => {
    const before = Date.now();
    await withCallDeadline(before + 60_000, () => run());
    expect(sent().deadline - before).toBeGreaterThan(58_000);
  });

  it("the input description gives the same advice as the messages", () => {
    const manifest = readFileSync(new URL("../../../../manifests/page-speed-test.yaml", import.meta.url), "utf8");
    expect(manifest.slice(0, manifest.indexOf("output_schema:"))).toContain(PAGE_SPEED_TIMEOUT_ADVICE);
  });

  it("a shorter budget from the caller shortens the measurement", async () => {
    const before = Date.now();
    await withCallDeadline(before + 42_000, () => run());
    expect(sent().deadline - before).toBeLessThan(41_000);
  });

  it("the least time it accepts is enough for a whole run", async () => {
    const before = Date.now();
    await withCallDeadline(before + 40_000, () => run());
    expect(sent().deadline - before).toBeGreaterThan(MIN_RUN_MS + 1_000);
  });

  it("a page still loading when the load wait ends gets no score and no charge", async () => {
    const failed = (runtimeErrorCode: string, loadCut = false) => report({ loadCut, score: null, runtimeErrorCode });
    for (const cut of [report({ loadCut: true }), failed("NO_FCP", true), failed("PAGE_HUNG"), failed("PROTOCOL_TIMEOUT"), failed("TARGET_CRASHED")]) {
      measureMock.mockResolvedValue(cut);
      const err = await failure();
      expect(err.message).toMatch(/still loading or busy after 10 seconds/);
      expect(isUserInputError(err.message), "one slow site would suspend the tool for everyone").toBe(true);
      expect(err.message, "it blamed the caller's input").not.toContain("'url'");
      expect(outcomeFromError(err)).toMatchObject({ billable: false });
      expect(shouldCountAgainstCapability(err)).toBe(false);
    }
  });

  it("running out of time is unbilled; only an unreachable browser counts against us", async () => {
    for (const code of ["timeout", "out_of_memory"] as const) {
      measureMock.mockRejectedValue(tooHeavy("https://example.com", code));
      const late = await failure();
      expect(isUserInputError(late.message)).toBe(true);
      expect(outcomeFromError(late)).toMatchObject({ billable: false, counts_against_capability: false });
    }
    measureMock.mockRejectedValue(new UpstreamUnavailableError("browser service", "the browser that loads the page could not be reached. You were not charged.", { code: "browser_connect" }));
    const down = await failure();
    expect(classifyTransactionFailure(down.message)).toBe("upstream");
    expect(outcomeFromError(down)).toMatchObject({ billable: false, counts_against_capability: true });
  });
});

describe("a site that sends our browser to its unsupported-browser page", () => {
  const SENT_TO = ["/supported-browsers", "/en/unsupported_browser.html", "/browser-not-supported/", "/upgrade-your-browser"];

  it.each(SENT_TO)("%s is not scored and not charged", async (path) => {
    const url = `https://example.com${path}`;
    measureMock.mockResolvedValue(report({ finalUrl: url }));
    const byScript = await failure();
    const seen = { type: "document" as const, status: 200, challenge: false, head: "" };
    measureMock.mockImplementation(async (options: MeasureOptions) => { options.checkDocument({ ...seen, url }); return report(); });
    for (const err of [byScript, await failure()]) {
      expect(err.message).toMatch(/browsers it does not support/);
      expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: false });
      expect(isUserInputError(err.message)).toBe(true);
    }
  });

  it("any other landing page is scored and named, and so is that page when it is the one asked for", async () => {
    for (const path of ["/sv/", "/shop/browsers", "/support/browser-games", "/blog/supported-browsers-in-2026"]) {
      measureMock.mockResolvedValue(report({ finalUrl: `https://example.com${path}` }));
      expect((await run()).output).toMatchObject({ url: "https://example.com", final_url: `https://example.com${path}`, performance_score: 87 });
    }
    measureMock.mockResolvedValue(report({ finalUrl: "https://example.com/supported-browsers" }));
    expect((await run({ url: "https://example.com/supported-browsers" })).output.performance_score).toBe(87);
  });
});

describe("what the page does while it is measured", () => {
  it("every address goes through the private-address check; a redirect also through the blocklist and robots.txt", async () => {
    await run();
    const { checkRequest } = sent();
    validateMock.mockClear(); robotsMock.mockClear();
    await checkRequest("https://cdn.example.net/a.js", false);
    expect(validateMock).toHaveBeenCalledWith("https://cdn.example.net/a.js");
    expect(robotsMock).not.toHaveBeenCalled();
    await checkRequest("https://elsewhere.example.net/", true);
    expect(robotsMock).toHaveBeenCalledWith("https://elsewhere.example.net/");
    await expect(checkRequest("https://www.linkedin.com/in/someone", true)).rejects.toThrow();
    validateMock.mockRejectedValue(new Error("private address"));
    await expect(checkRequest("http://10.0.0.1/", false)).rejects.toThrow("private address");
  });

  it("the address a part came from goes through the same check, and a refusal is not charged", async () => {
    await run();
    const { checkReached } = sent();
    for (const address of ["93.184.215.14", "[2606:2800:21f:cb07:6820:80da:af6b:8b2c]"]) expect(() => checkReached("https://example.com/", address)).not.toThrow();
    expect(logWarnMock).not.toHaveBeenCalled();
    for (const address of ["10.0.0.1", "127.0.0.1", "[fd12::1]"]) {
      logWarnMock.mockClear();
      let err: unknown;
      try { checkReached("https://example.com/", address); } catch (e) { err = e; }
      expect(err).toBeInstanceOf(UrlValidationError);
      expect(outcomeFromError(err as Error)).toMatchObject({ billable: false });
      // What to look for after a deploy; it never names the address or the page.
      expect(logWarnMock.mock.calls).toEqual([["page-speed-address-mismatch", expect.any(String), { family: address.startsWith("[") ? 6 : 4 }]]);
      expect(JSON.stringify(logWarnMock.mock.calls)).not.toMatch(/10\.0\.0\.1|127\.0|fd12|example/);
    }
  });

  it("a block status or a challenge page is the site's refusal, not a slow page", async () => {
    await run();
    const { checkDocument } = sent();
    const seen = { type: "document" as const, url: "https://example.com/", status: 200, challenge: false, head: "<html><title>Shop</title>" };
    expect(() => checkDocument(seen)).not.toThrow();
    expect(() => checkDocument({ ...seen, status: 404 })).not.toThrow();
    for (const blocked of [{ ...seen, status: 403 }, { ...seen, status: 429 }, { ...seen, challenge: true }]) {
      let err: unknown;
      try { checkDocument(blocked); } catch (e) { err = e; }
      expect(classifyTransactionFailure((err as Error).message)).toBe("target_blocked");
      expect(outcomeFromError(err as Error)).toMatchObject({ billable: false });
    }
  });
});
