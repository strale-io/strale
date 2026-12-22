/**
 * keyword-rank-batch: input validation before any paid call, de-duplication,
 * the ten-keyword cap, bounded Serper concurrency, one retry, and the
 * all-or-nothing billing contract (a resolved output is billed, a thrown
 * error is not, so any unanswered keyword must throw).
 *
 * `fetch` is mocked throughout; no Serper call is made.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor, type CapabilityInput } from "./index.js";
import "./keyword-rank-batch.js";
import "./keyword-rank-check.js";
import { parseBatchKeywords, BATCH_CONCURRENCY, MAX_BATCH_KEYWORDS } from "./keyword-rank-batch.js";
import { readFileSync } from "node:fs";
import { executeWithTransientRetry } from "../lib/retry.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import yaml from "js-yaml";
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

  it("throws (unbilled) and names the failed keyword when one stays unanswered", async () => {
    stubSearch((q) => (q === "beta term" ? new Response("busy", { status: 503 }) : okJson(serp(q, 1))));

    await expect(
      run({ domain: "mysite.example", keywords: ["alpha term", "beta term"] }),
    ).rejects.toThrow(
      /1 of 2 keyword lookups were not answered, so no rankings are reported and this call is not billed: "beta term": Serper API returned HTTP 503/,
    );
    // One try and one retry for the failing keyword, one for the other.
    expect(searchCalls()).toHaveLength(3);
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
    expect((error as Error).message).toMatch(/"term 3": Serper API returned HTTP 503/);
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
      /"term 5": not searched, because an earlier keyword failed/,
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
      /"alpha term": Google returned opaque redirect links for result position\(s\) 2/,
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
