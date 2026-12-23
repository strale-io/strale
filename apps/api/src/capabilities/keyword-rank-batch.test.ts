/**
 * keyword-rank-batch: input validation before any paid call, de-duplication,
 * the ten-keyword cap, bounded Serper concurrency, one retry, and the
 * all-or-nothing billing contract (a resolved output is billed, a thrown
 * error is not, so any unanswered keyword must throw).
 *
 * `fetch` is mocked throughout; no Serper call is made.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/log.js")>()),
  logWarn: vi.fn(),
}));
import { getDirectExecutor, type CapabilityInput } from "./index.js";
import "./keyword-rank-batch.js";
import "./keyword-rank-check.js";
import {
  parseBatchKeywords,
  BATCH_CONCURRENCY,
  MAX_BATCH_KEYWORDS,
  RETRY_SEARCHES,
  failureLabel,
} from "./keyword-rank-batch.js";
import { logWarn } from "../lib/log.js";
import { PaidCallBlockedError, runWithoutPaidCalls } from "../lib/paid-call-guard.js";
import { VendorUnavailableError } from "../lib/vendor-control-tower.js";
import { categorizeFailureReason, isRetryableFailure } from "../lib/trust-helpers.js";
import { isPlatformRefusal, isUserInputError } from "../lib/circuit-breaker.js";
import { readFileSync } from "node:fs";
import { executeWithTransientRetry } from "../lib/retry.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import yaml from "js-yaml";
import pino from "pino";
import Ajv from "ajv";
import { validateManifest, validateCapabilityStructure } from "../lib/onboarding-gates.js";
import type { Manifest } from "../lib/capability-manifest-types.js";

function okJson(body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

/** A clean SERP (no /goto wrappers) whose position `rankAt` is the target. */
function serp(q: string, rankAt: number | null, target = "mysite.example") {
  const organic = [1, 2, 3, 4, 5].map((position) => ({
    title: `${q} ${position}`,
    link: position === rankAt ? `https://${target}/p` : `https://other-${position}.example/p`,
    snippet: "s",
    position,
  }));
  return { searchParameters: { q }, organic };
}

const run = (input: CapabilityInput) => getDirectExecutor("keyword-rank-batch")!(input);

describe("keyword-rank-batch", () => {
  let fetchMock: ReturnType<typeof vi.fn>;
  const originalKey = process.env.SERPER_API_KEY;

  beforeEach(() => {
    process.env.SERPER_API_KEY = "test-key";
    fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    if (originalKey === undefined) delete process.env.SERPER_API_KEY;
    else process.env.SERPER_API_KEY = originalKey;
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  /** Answer each search from `answer(q)`; `/resolve` is never needed for clean SERPs. */
  function stubSearch(answer: (q: string) => Response | Promise<Response>) {
    fetchMock.mockImplementation((url: string | URL, init?: RequestInit) => {
      if (String(url).includes("/resolve")) {
        return Promise.resolve(okJson({ organic: [], credits: 0 }));
      }
      const q = JSON.parse(String(init?.body ?? "{}")).q as string;
      return Promise.resolve(answer(q));
    });
  }
  const searchCalls = () =>
    fetchMock.mock.calls.filter(([url]) => String(url).includes("/search"));

  describe("validation runs before any Serper call", () => {
    const bad: Array<[string, CapabilityInput, RegExp]> = [
      ["no keywords", { domain: "mysite.example" }, /'keywords' is required/],
      ["empty array", { domain: "mysite.example", keywords: [] }, /'keywords' is required/],
      ["a one-character keyword", { domain: "mysite.example", keywords: ["ok term", "a"] }, /at least 2 characters/],
      ["an empty entry", { domain: "mysite.example", keywords: ["ok term", "  "] }, /is empty/],
      ["a non-string entry", { domain: "mysite.example", keywords: ["ok term", 7] }, /must be a string/],
      ["a non-array, non-string value", { domain: "mysite.example", keywords: { a: 1 } }, /must be an array/],
      [
        "eleven distinct keywords",
        { domain: "mysite.example", keywords: Array.from({ length: 11 }, (_, i) => `term ${i}`) },
        /11 distinct keywords; at most 10/,
      ],
      [
        "a huge raw list",
        { domain: "mysite.example", keywords: Array.from({ length: 60 }, () => "same term") },
        /60 entries/,
      ],
      ["no domain", { keywords: ["ok term"] }, /'domain' is required/],
      ["a bare public suffix", { domain: "co.uk", keywords: ["ok term"] }, /full registrable hostname/],
      ["a bare name", { domain: "stripe", keywords: ["ok term"] }, /full registrable hostname/],
      ["a bad country", { domain: "mysite.example", keywords: ["ok term"], country: "墨西" }, /ISO 3166-1/],
      ["a bad depth", { domain: "mysite.example", keywords: ["ok term"], depth: 0 }, /'depth' must be a positive number/],
    ];

    it.each(bad)("rejects %s without fetching", async (_label, input, message) => {
      await expect(run(input)).rejects.toThrow(message);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("rejects a missing key before fetching", async () => {
      delete process.env.SERPER_API_KEY;
      await expect(run({ domain: "mysite.example", keywords: ["ok term"] })).rejects.toThrow(
        /SERPER_API_KEY is required/,
      );
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("parseBatchKeywords", () => {
    it("de-duplicates ignoring case and spacing, keeping the first spelling", () => {
      expect(parseBatchKeywords(["Running Shoes", "running  shoes", " RUNNING SHOES ", "trail shoes"])).toEqual([
        "Running Shoes",
        "trail shoes",
      ]);
    });

    it("splits a string on commas and new lines and skips blank pieces", () => {
      expect(parseBatchKeywords("alpha term,\nbeta term,, ,gamma term\n")).toEqual([
        "alpha term",
        "beta term",
        "gamma term",
      ]);
    });

    it("counts the cap after de-duplication", () => {
      const ten = Array.from({ length: MAX_BATCH_KEYWORDS }, (_, i) => `term ${i}`);
      expect(parseBatchKeywords([...ten, ...ten.map((t) => t.toUpperCase())])).toHaveLength(10);
    });
  });

  it("answers every keyword with the single tool's logic and one search each", async () => {
    stubSearch((q) => okJson(serp(q, q === "alpha term" ? 2 : q === "beta term" ? 5 : null)));

    const result = await run({
      domain: "https://www.mysite.example/path",
      keywords: ["alpha term", "beta term", "gamma term", "ALPHA TERM"],
      country: "SE",
    });
    const out = result.output as any;

    expect(searchCalls()).toHaveLength(3);
    for (const [, init] of searchCalls()) {
      const body = JSON.parse(String(init.body));
      expect(body.gl).toBe("se");
      expect(body.num).toBe(10);
    }
    expect(out.domain).toBe("mysite.example");
    expect(out.keywords_checked).toBe(3);
    expect(out.keywords_found).toBe(2);
    expect(out.best_position).toBe(2);
    expect(out.results.map((r: any) => [r.keyword, r.found, r.position])).toEqual([
      ["alpha term", true, 2],
      ["beta term", true, 5],
      ["gamma term", false, null],
    ]);
    expect(out.results[0].competitors_above.map((c: any) => c.domain)).toEqual(["other-1.example"]);
    expect(result.provenance.source).toBe("google-serper");
  });

  it("matches the single-keyword tool's answer for the same SERP", async () => {
    stubSearch((q) => okJson(serp(q, 3)));
    const single = (await getDirectExecutor("keyword-rank-check")!({
      domain: "mysite.example",
      keyword: "alpha term",
    })).output as any;
    const batch = (await run({ domain: "mysite.example", keywords: ["alpha term"] })).output as any;

    const { domain: _d, country: _c, language: _l, scan_depth_requested: _s, ...singleRest } = single;
    expect(batch.results[0]).toEqual(singleRest);
  });

  it(`keeps at most ${BATCH_CONCURRENCY} Serper searches in flight`, async () => {
    let inFlight = 0;
    let peak = 0;
    stubSearch(async (q) => {
      inFlight++;
      peak = Math.max(peak, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      return okJson(serp(q, 1));
    });

    const keywords = Array.from({ length: 10 }, (_, i) => `term ${i}`);
    const out = (await run({ domain: "mysite.example", keywords })).output as any;

    expect(out.keywords_checked).toBe(10);
    expect(searchCalls()).toHaveLength(10);
    expect(peak).toBe(BATCH_CONCURRENCY);
  });

  it("retries a keyword once on a transient upstream error and still bills a complete answer", async () => {
    let betaCalls = 0;
    stubSearch((q) => {
      if (q === "beta term" && betaCalls++ === 0) return new Response("busy", { status: 503 });
      return okJson(serp(q, 1));
    });

    const out = (await run({ domain: "mysite.example", keywords: ["alpha term", "beta term"] })).output as any;
    expect(out.keywords_checked).toBe(2);
    expect(searchCalls()).toHaveLength(3);
  });

  it("throws (unbilled) and names the failed keyword by position when one stays unanswered", async () => {
    stubSearch((q) => (q === "beta term" ? new Response("busy", { status: 503 }) : okJson(serp(q, 1))));

    const error = await run({ domain: "mysite.example", keywords: ["alpha term", "beta term"] }).then(
      () => null,
      (e: unknown) => e,
    );
    expect((error as Error).message).toMatch(
      /1 of 2 keyword lookups were not answered \(keyword 2: Serper returned HTTP 503\).*so no rankings are reported and this call is not billed/,
    );
    expect((error as Error).message).not.toContain("beta term");
    // The keyword itself is on a structured field the circuit breaker never reads.
    expect((error as { failedKeywords?: unknown }).failedKeywords).toEqual([
      {
        position: 2,
        keyword: "beta term",
        reason: "Serper returned HTTP 503",
        detail: "Serper API returned HTTP 503: busy",
      },
    ]);
    // Non-enumerable, so no serializer copies the keyword or Serper's body.
    expect(Object.keys(error as object)).not.toContain("failedKeywords");
    const serialized = JSON.stringify(pino.stdSerializers.err(error as Error));
    expect(serialized).not.toContain("beta term");
    expect(serialized).not.toContain("busy");
    expect(JSON.stringify({ ...(error as object) })).not.toContain("beta term");
    // One try and one retry for the failing keyword, one for the other.
    expect(searchCalls()).toHaveLength(3);
  });

  describe("the error /v1/do hands the circuit breaker carries no caller text (review round 3, M1)", () => {
    // /v1/do calls recordFailure(slug, err.message), and the breaker classifies
    // that text by substring. A keyword that reads like an HTTP status must not
    // open the breaker for every caller, and one containing "not found" must
    // not hide a real Serper outage from it.
    const adversarial = [
      "301 redirect",
      "404 page design",
      "403 forbidden error",
      "page not found fix",
      "410 gone status",
      "api key is required",
    ];

    it.each(adversarial)("a Serper 503 on %j classifies as transient and reaches the breaker", async (keyword) => {
      stubSearch(() => new Response("Service Unavailable: 404 not found upstream", { status: 503 }));

      const error = await run({ domain: "mysite.example", keywords: [keyword] }).then(
        () => null,
        (e: unknown) => e,
      );
      const message = (error as Error).message;
      expect(message).not.toContain(keyword);
      expect(categorizeFailureReason(message)).toBe("transient");
      expect(isRetryableFailure(categorizeFailureReason(message))).toBe(true);
      expect(isUserInputError(message)).toBe(false);
      expect(isPlatformRefusal(message)).toBe(false);
    });

    it("the same holds for a full batch of them with mixed failures", async () => {
      stubSearch((q) => (q === "301 redirect" ? okJson(serp(q, 1)) : new Response("busy", { status: 503 })));

      const error = await run({ domain: "mysite.example", keywords: adversarial }).then(
        () => null,
        (e: unknown) => e,
      );
      const message = (error as Error).message;
      for (const keyword of adversarial) expect(message).not.toContain(keyword);
      expect(message).not.toContain("mysite.example");
      expect(categorizeFailureReason(message)).toBe("transient");
      expect(isUserInputError(message)).toBe(false);
    });

    it("the opaque-redirect refusal does not carry the caller's domain into the message", async () => {
      fetchMock.mockImplementation((url: string | URL) => {
        if (String(url).includes("/resolve")) return Promise.resolve(new Response("down", { status: 503 }));
        return Promise.resolve(
          okJson({
            searchParameters: { q: "x" },
            organic: [{ title: "w", link: "https://www.google.com/goto?url=CAES2", snippet: "s", position: 1 }],
          }),
        );
      });

      const error = await run({ domain: "404-not-found.example", keywords: ["alpha term"] }).then(
        () => null,
        (e: unknown) => e,
      );
      const message = (error as Error).message;
      expect(message).not.toContain("404-not-found");
      expect(categorizeFailureReason(message)).not.toMatch(/^(endpoint_gone|permanent_move|auth_expired)$/);
      expect(isUserInputError(message)).toBe(false);
    });
  });

  describe("failure labels name the right party and classify as the breaker expects (round 4)", () => {
    const fetchFailed = (code: string) => Object.assign(new TypeError("fetch failed"), { cause: { code } });
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    const cases: Array<[string, unknown, string, string]> = [
      ["a Serper 503", new Error("Serper API returned HTTP 503: busy"), "Serper returned HTTP 503", "transient"],
      ["a Serper 429", new Error("Serper API returned HTTP 429: slow down"), "Serper returned HTTP 429", "transient"],
      ["a Serper 401", new Error("Serper API returned HTTP 401: bad key"), "Serper returned HTTP 401", "auth_expired"],
      ["fetch failed (ECONNRESET)", fetchFailed("ECONNRESET"), "could not reach Serper (network error)", "transient"],
      ["fetch failed (ENOTFOUND)", fetchFailed("ENOTFOUND"), "could not reach Serper (network error)", "transient"],
      ["fetch failed (EAI_AGAIN)", fetchFailed("EAI_AGAIN"), "could not reach Serper (network error)", "transient"],
      ["a bare errno error", Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }), "could not reach Serper (network error)", "transient"],
      ["a search timeout", timeout, "the search timed out", "transient"],
      ["the call's own budget", new Error("timeout: the call's time budget ran out before this keyword's search could start"), "timed out: the call's time budget ran out before its search", "transient"],
      ["an unparseable body", new SyntaxError("Unexpected token < in JSON at position 0"), "Serper gave an unusable response", "unknown"],
    ];

    it.each(cases)("%s", (_name, err, label, category) => {
      expect(failureLabel(err)).toBe(label);
      expect(categorizeFailureReason(label)).toBe(category);
    });

    it("labels a network errno whose message names no network term (isConnectionFailure only)", () => {
      const err = Object.assign(new Error("the peer went away"), { code: "ECONNRESET" });
      expect(failureLabel(err)).toBe("could not reach Serper (network error)");
      expect(categorizeFailureReason(failureLabel(err))).toBe("transient");
    });

    it.each(["TimeoutError", "AbortError"])("labels a %s by its name when its message says nothing of time", (name) => {
      const err = Object.assign(new Error("the operation did not finish"), { name });
      expect(failureLabel(err)).toBe("the search timed out");
      expect(categorizeFailureReason(failureLabel(err))).toBe("transient");
    });

    it("labels Strale's own refusals as ours, never as Serper's", () => {
      for (const err of [new VendorUnavailableError("serper", "exhausted"), new PaidCallBlockedError("serper", "internal_test")]) {
        const label = failureLabel(err);
        expect(label).toBe("Strale refused the paid search before it was sent");
        expect(label).not.toMatch(/serper/i);
      }
    });

    it("a network failure reaches the breaker as transient through the real message", async () => {
      fetchMock.mockImplementation(() => Promise.reject(fetchFailed("ECONNRESET")));
      const error = await run({ domain: "mysite.example", keywords: ["alpha term"] }).then(() => null, (e: unknown) => e);
      const message = (error as Error).message;
      expect(message).toMatch(/keyword 1: could not reach Serper \(network error\)/);
      expect(categorizeFailureReason(message)).toBe("transient");
    });

    it("passes the paid-call guard's refusal through unchanged, before any search", async () => {
      const error = await runWithoutPaidCalls("internal_test", () =>
        run({ domain: "mysite.example", keywords: ["alpha term", "beta term"] }),
      ).then(() => null, (e: unknown) => e);
      expect(error).toBeInstanceOf(PaidCallBlockedError);
      expect(searchCalls()).toHaveLength(0);
    });

    it("passes the vendor control tower's refusal through unchanged", async () => {
      fetchMock.mockImplementation(() => Promise.reject(new VendorUnavailableError("serper", "exhausted")));
      const error = await run({ domain: "mysite.example", keywords: ["alpha term", "beta term"] }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(VendorUnavailableError);
      expect((error as Error).message).not.toContain("alpha term");
    });
  });

  describe("operators see Serper's status, never its body or caller input (rounds 4 and 5)", () => {
    const batchWarns = () =>
      vi.mocked(logWarn).mock.calls.filter(([label]) => label === "keyword-rank-batch-unanswered");

    it("logs positions, labels and Serper's status, and no caller input in any form (round 5)", async () => {
      // Serper's error body echoes the query: verbatim, re-cased, JSON- and
      // URL-escaped, and long enough to be cut mid-word upstream.
      const echo = (q: string) =>
        JSON.stringify({
          message: `no results for ${q} on acme.example`,
          q: q.toUpperCase(),
          site: "ACME.EXAMPLE",
          esc: `${q.replace(/ /g, "\\u0020")} ${encodeURIComponent(q)} acme%2Eexample`,
          pad: "x".repeat(190) + q,
        });
      stubSearch((q) =>
        q === "acme.example layoffs"
          ? new Response(echo(q), { status: 503 })
          : q === "secret term"
            ? new Response(echo(q), { status: 401 })
            : okJson(serp(q, 1, "acme.example")),
      );

      await run({ domain: "acme.example", keywords: ["alpha term", "acme.example layoffs", "secret term"] }).then(
        () => null,
        (e: unknown) => e,
      );
      const warns = batchWarns();
      expect(warns).toHaveLength(1);
      const logged = JSON.stringify(warns[0]).toLowerCase();
      for (const fragment of ["acme", "layoffs", "secret", "alpha", "%20", "%2e", "u0020"]) {
        expect(logged, fragment).not.toContain(fragment);
      }
      const failed = (warns[0][2] as { failed: Array<Record<string, unknown>> }).failed;
      expect(failed).toEqual([
        { position: 2, reason: "Serper returned HTTP 503", http_status: 503 },
        { position: 3, reason: "Serper returned HTTP 401", http_status: 401 },
      ]);
    });

    it("logs the Serper failures of a batch that also hit a Strale refusal (round 5)", async () => {
      fetchMock.mockImplementation((_url: string | URL, init?: RequestInit) => {
        const q = JSON.parse(String(init?.body ?? "{}")).q as string;
        if (q === "alpha term") return Promise.resolve(new Response("bad key", { status: 401 }));
        return Promise.reject(new VendorUnavailableError("serper", "exhausted"));
      });

      const error = await run({ domain: "mysite.example", keywords: ["alpha term", "beta term"] }).then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(VendorUnavailableError);
      const warns = batchWarns();
      expect(warns).toHaveLength(1);
      expect((warns[0][2] as { failed: unknown[] }).failed).toEqual([
        { position: 1, reason: "Serper returned HTTP 401", http_status: 401 },
        { position: 2, reason: "Strale refused the paid search before it was sent" },
      ]);
    });

    it("logs nothing for a batch that answers", async () => {
      stubSearch((q) => okJson(serp(q, 1)));
      await run({ domain: "mysite.example", keywords: ["alpha term"] });
      expect(batchWarns()).toHaveLength(0);
    });
  });

  describe("a call spends at most its keyword count plus two searches (review round 3, L1)", () => {
    it("ten keywords that all need a retry cost at most 12 searches", async () => {
      const seen = new Set<string>();
      stubSearch((q) => {
        if (!seen.has(q)) {
          seen.add(q);
          return new Response("busy", { status: 503 });
        }
        return okJson(serp(q, 1));
      });
      const keywords = Array.from({ length: 10 }, (_, i) => `term ${i}`);

      const error = await run({ domain: "mysite.example", keywords }).then(() => null, (e: unknown) => e);
      // The bound first: without it every keyword is retried, 20 searches.
      expect(searchCalls().length).toBeLessThanOrEqual(keywords.length + 2);
      expect((error as Error).message).toMatch(/keyword lookups were not answered/);
      expect(MAX_BATCH_KEYWORDS + RETRY_SEARCHES).toBe(12);
    });

    it("two keywords that need a retry share the budget and the call still answers", async () => {
      const retryOnce = new Set(["term 2", "term 7"]);
      stubSearch((q) => {
        if (retryOnce.delete(q)) return new Response("busy", { status: 503 });
        return okJson(serp(q, 1));
      });
      const keywords = Array.from({ length: 10 }, (_, i) => `term ${i}`);

      const out = (await run({ domain: "mysite.example", keywords })).output as any;
      expect(out.keywords_checked).toBe(10);
      expect(searchCalls()).toHaveLength(12);
    });

    it("a third keyword needing a retry, once the two are spent, counts as failed", async () => {
      const retryOnce = new Set(["term 0", "term 1", "term 2"]);
      stubSearch(async (q) => {
        // Staggered so the three failures arrive in order.
        await new Promise((r) => setTimeout(r, Number(q.split(" ")[1]) * 5));
        if (retryOnce.delete(q)) return new Response("busy", { status: 503 });
        return okJson(serp(q, 1));
      });

      const error = await run({ domain: "mysite.example", keywords: ["term 0", "term 1", "term 2"] }).then(
        () => null,
        (e: unknown) => e,
      );
      expect((error as Error).message).toMatch(/1 of 3 keyword lookups were not answered \(keyword 3: Serper returned HTTP 503\)/);
      expect(searchCalls()).toHaveLength(5);
    });
  });

  it("throws an error the rail's whole-call retry does not repeat (review F1)", async () => {
    // Every customer rail runs the executor through executeWithTransientRetry,
    // which re-runs it on "HTTP 503" text. One retry per keyword has already
    // been spent, so a whole second run would double the searches (22, not 11)
    // and run past the 15 s sync wall.
    stubSearch((q) => (q === "term 3" ? new Response("busy", { status: 503 }) : okJson(serp(q, 1))));
    const executor = getDirectExecutor("keyword-rank-batch")!;
    const keywords = Array.from({ length: 10 }, (_, i) => `term ${i}`);

    const error = await executeWithTransientRetry(
      executor as (i: Record<string, unknown>) => Promise<unknown>,
      { domain: "mysite.example", keywords },
      { slug: "keyword-rank-batch", capabilityType: "stable_api" },
    ).then(() => null, (e: unknown) => e);

    expect(error).toBeInstanceOf(UpstreamUnavailableError);
    expect((error as UpstreamUnavailableError).retryable).toBe(false);
    expect((error as Error).message).toMatch(/keyword 4: Serper returned HTTP 503/);
    // One run only: "term 3" is searched twice (its own retry), the keywords
    // that started before it failed once each, and "term 9" is never started.
    // A second whole run by the rail would make this 20.
    const queries = searchCalls().map(([, init]) => JSON.parse(String(init.body)).q as string);
    expect(queries.filter((q) => q === "term 3")).toHaveLength(2);
    expect(queries).toHaveLength(10);
    expect(queries).not.toContain("term 9");
  });

  it("does not retry a keyword once another keyword has definitely failed (review F5)", async () => {
    stubSearch(async (q) => {
      if (q === "alpha term") return new Response("bad key", { status: 401 });
      await new Promise((r) => setTimeout(r, 20));
      return new Response("busy", { status: 503 });
    });

    await expect(run({ domain: "mysite.example", keywords: ["alpha term", "beta term"] })).rejects.toThrow(
      /2 of 2 keyword lookups were not answered/,
    );
    // One search each; "beta term"'s 503 arrives after "alpha term" failed, so no retry.
    expect(searchCalls()).toHaveLength(2);
  });

  it("does not retry an error that a retry cannot fix", async () => {
    stubSearch((q) => (q === "beta term" ? new Response("bad key", { status: 401 }) : okJson(serp(q, 1))));

    await expect(run({ domain: "mysite.example", keywords: ["beta term"] })).rejects.toThrow(/HTTP 401/);
    expect(searchCalls()).toHaveLength(1);
  });

  it("starts no further searches once a keyword has definitely failed", async () => {
    // Concurrency 5: the first wave starts five; "term 0" fails at once (401,
    // not retried), so the remaining five are never searched or paid for.
    stubSearch(async (q) => {
      if (q === "term 0") return new Response("bad key", { status: 401 });
      await new Promise((r) => setTimeout(r, 10));
      return okJson(serp(q, 1));
    });

    const keywords = Array.from({ length: 10 }, (_, i) => `term ${i}`);
    await expect(run({ domain: "mysite.example", keywords })).rejects.toThrow(
      /keywords 6, 7, 8, 9 and 10: not searched, because an earlier keyword failed/,
    );
    expect(searchCalls()).toHaveLength(BATCH_CONCURRENCY);
  });

  it("refuses, like the single tool, when an opaque position could be the domain", async () => {
    fetchMock.mockImplementation((url: string | URL) => {
      if (String(url).includes("/resolve")) return Promise.resolve(new Response("down", { status: 503 }));
      return Promise.resolve(
        okJson({
          searchParameters: { q: "x" },
          organic: [
            { title: "a", link: "https://a.example/p", snippet: "s", position: 1 },
            { title: "w", link: "https://www.google.com/goto?url=CAES2", snippet: "s", position: 2 },
          ],
        }),
      );
    });

    await expect(run({ domain: "mysite.example", keywords: ["alpha term"] })).rejects.toThrow(
      /keyword 1: Google result positions could not be resolved to a site/,
    );
  });

  describe("manifest (offline onboarding gates; the DB-backed ones run at onboarding)", () => {
    const m = yaml.load(
      readFileSync(new URL("../../../../manifests/keyword-rank-batch.yaml", import.meta.url), "utf8"),
    ) as Manifest;

    it("passes the authoring and structural gates", () => {
      expect(validateManifest(m, false)).toEqual([]);
      expect(validateCapabilityStructure({
        slug: m.slug, name: m.name, description: m.description, category: m.category,
        priceCents: m.price_cents, isFreeTier: m.is_free_tier ?? false,
        inputSchema: m.input_schema, outputSchema: m.output_schema, dataSource: m.data_source,
        dataClassification: m.data_source_type, transparencyTag: m.transparency_tag ?? null,
        maintenanceClass: m.maintenance_class ?? null, processesPersonalData: m.processes_personal_data,
        gdprArt22Classification: "data_lookup",
      })).toEqual([]);
      expect(m.price_cents).toBe(20);
    });

    it("schemas accept the fixtures and describe the executor's real output", async () => {
      const ajv = new Ajv({ strict: false });
      const validInput = ajv.compile(m.input_schema);
      const validOutput = ajv.compile(m.output_schema);
      const fixture = m.test_fixtures.known_answer;
      if (!fixture || Array.isArray(fixture)) throw new Error("Expected one known-answer fixture");
      expect(validInput(fixture.input), JSON.stringify(validInput.errors)).toBe(true);
      expect(validInput(m.test_fixtures.health_check_input), JSON.stringify(validInput.errors)).toBe(true);
      expect(validInput({ domain: "a.example", keywords: [] })).toBe(false);
      expect(validInput({ domain: "a.example", keywords: Array.from({ length: 11 }, (_, i) => `kw ${i}`) })).toBe(false);

      stubSearch((q) => okJson(serp(q, 1, "wikipedia.org")));
      const { output } = await run(fixture.input as CapabilityInput);
      expect(validOutput(output), JSON.stringify(validOutput.errors)).toBe(true);
      expect(Object.keys(output).sort()).toEqual(Object.keys(m.output_field_reliability).sort());
      for (const [field, level] of Object.entries(m.output_field_reliability)) {
        if (level === "guaranteed") expect((output as Record<string, unknown>)[field], field).not.toBeNull();
      }
    });
  });
});
