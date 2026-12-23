/**
 * Cross-capability regression tests for caller-input validation on the three
 * Serper-backed capabilities (country and language).
 *
 * Incident: on 2026-08-09 an x402 caller sent 50 consecutive `google-search`
 * calls with `country: "墨西"`. Serper silently ignores an unrecognised `gl`,
 * so every one of those calls was billed, ran unscoped, and echoed the bogus
 * country straight back — nothing in the response indicated the geo-scoping
 * had been dropped. `serp-analyze` and `keyword-rank-check` forwarded
 * `country` to the same parameter with the same silence.
 *
 * The load-bearing assertion here is not just that a bad country throws — it
 * is that it throws *without a fetch ever happening*. `fetch` is replaced with
 * a spy that fails the test if called, so a future refactor that moves the
 * validation below the network call is caught. That ordering is the whole
 * point: it is what makes the input rejection free rather than billed.
 *
 * Pinned per CLAUDE.md Test Infrastructure Principle B (input validation
 * before paid APIs).
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { getExecutor, type CapabilityInput } from "./index.js";

import "./google-search.js";
import "./serp-analyze.js";
import "./keyword-rank-check.js";
import "./keyword-rank-batch.js";

/** Minimum valid input per capability, before `country` is layered on. */
const CAPABILITIES: Array<{ slug: string; baseInput: CapabilityInput }> = [
  { slug: "google-search", baseInput: { query: "phone contact" } },
  { slug: "serp-analyze", baseInput: { keyword: "phone contact" } },
  {
    slug: "keyword-rank-check",
    baseInput: { domain: "example.com", keyword: "phone contact" },
  },
  {
    slug: "keyword-rank-batch",
    baseInput: { domain: "example.com", keywords: ["phone contact"] },
  },
];

/** Values that must never reach a billed API call. */
const REJECTED = [
  "墨西", // the production incident value
  "墨西哥", // its untruncated form
  "XX",
  "ZZZ",
  "Korea", // ambiguous: North / South
  "not a country",
];

/** Values that must survive validation and proceed toward the upstream call. */
const ACCEPTED = ["mx", "MX", "MEX", "484", "Mexico", "uk", "SE"];

let fetchSpy: ReturnType<typeof vi.fn>;
let originalKey: string | undefined;

/**
 * The call got past validation and died at the fetch spy. keyword-rank-batch
 * keeps upstream text out of its message, because /v1/do hands that message
 * to the circuit breaker (review of PR #1260, round 3), and carries each
 * keyword's raw error as `failedKeywords[].detail` instead (a non-enumerable
 * property since round 6, read here by name); the single tools surface it in
 * the message.
 */
async function expectFetchBoundary(call: Promise<unknown>): Promise<void> {
  const error = await call.then(
    () => {
      throw new Error("expected the call to reject at the fetch spy");
    },
    (e: unknown) => e,
  );
  const failed = (error as { failedKeywords?: Array<{ detail?: string }> }).failedKeywords ?? [];
  const texts = [(error as Error).message, ...failed.map((f) => f.detail ?? "")];
  expect(texts.some((t) => /fetch called/.test(t)), texts.join(" | ")).toBe(true);
}

beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("fetch called — validation did not run before the paid call");
  });
  vi.stubGlobal("fetch", fetchSpy);

  // Present so the key check cannot be what stops an accepted value; the
  // fetch spy is what we want accepted values to reach.
  originalKey = process.env.SERPER_API_KEY;
  process.env.SERPER_API_KEY = "test-key-not-used";
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalKey === undefined) delete process.env.SERPER_API_KEY;
  else process.env.SERPER_API_KEY = originalKey;
});

describe.each(CAPABILITIES)("$slug — country validation", ({ slug, baseInput }) => {
  it.each(REJECTED)("rejects %j without spending a Serper call", async (country) => {
    const run = getExecutor(slug);
    expect(run, `${slug} is not registered`).toBeDefined();

    await expect(
      run!({ ...baseInput, country }, {} as never),
    ).rejects.toThrow(/must be an ISO 3166-1 alpha-2 code/);

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each(ACCEPTED)("lets %j through to the upstream call", async (country) => {
    const run = getExecutor(slug)!;

    // The spy throws, so the call rejects either way — what distinguishes a
    // pass is *which* error surfaces. An accepted country must get past
    // validation and die at the fetch boundary instead.
    await expectFetchBoundary(run({ ...baseInput, country }, {} as never));

    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});

describe("gl parameter", () => {
  /**
   * Drive the executor far enough to capture the outbound request body.
   *
   * The fetch spy always throws, so every call here rejects — asserting that
   * explicitly (rather than swallowing with a bare `.catch`) both satisfies
   * the F-0-009 lint guard and pins that we reached the network boundary,
   * which is precisely what proves validation let the input through.
   */
  async function captureRequestBody(
    run: ReturnType<typeof getExecutor>,
    input: CapabilityInput,
  ): Promise<Record<string, unknown>> {
    fetchSpy.mockClear();
    await expectFetchBoundary(run!(input, {} as never));
    return JSON.parse(fetchSpy.mock.calls[0][1].body as string);
  }

  it.each(CAPABILITIES)(
    "$slug sends lowercase alpha-2 regardless of the input form",
    async ({ slug, baseInput }) => {
      const run = getExecutor(slug)!;

      for (const country of ["MEX", "Mexico", "484", 484, "mx"]) {
        const body = await captureRequestBody(run, { ...baseInput, country });
        expect(body.gl, `input ${JSON.stringify(country)}`).toBe("mx");
      }
    },
  );

  it.each(CAPABILITIES)(
    "$slug translates the UK alias to gl=gb on the wire",
    async ({ slug, baseInput }) => {
      // The only accepted input whose wire value differs from what was sent —
      // worth asserting the transformation actually reaches Serper.
      const body = await captureRequestBody(getExecutor(slug), {
        ...baseInput,
        country: "uk",
      });
      expect(body.gl).toBe("gb");
    },
  );

  it("google-search omits gl entirely when no country is given", async () => {
    const body = await captureRequestBody(getExecutor("google-search"), {
      query: "phone contact",
    });
    expect(body).not.toHaveProperty("gl");
  });

  // Everything except google-search, which treats an omitted country as an
  // unscoped global search rather than defaulting to a market.
  it.each(CAPABILITIES.filter((c) => c.slug !== "google-search"))(
    "$slug defaults to gl=us when no country is given",
    async ({ slug, baseInput }) => {
      const body = await captureRequestBody(getExecutor(slug), baseInput);
      expect(body.gl).toBe("us");
    },
  );
});

describe("language validation", () => {
  const REJECTED_LANGUAGES = ["中文", "English", "墨西", "e", "en_US!"];

  describe.each(CAPABILITIES)("$slug", ({ slug, baseInput }) => {
    it.each(REJECTED_LANGUAGES)("rejects %j without spending a Serper call", async (language) => {
      const run = getExecutor(slug)!;

      await expect(
        run({ ...baseInput, language }, {} as never),
      ).rejects.toThrow(/'language' must be a two-letter ISO 639-1 code/);

      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("sends a valid tag through to hl, lowercased", async () => {
      const run = getExecutor(slug)!;
      await expectFetchBoundary(run({ ...baseInput, language: "pt-BR" }, {} as never));

      const body = JSON.parse(fetchSpy.mock.calls[0][1].body as string);
      expect(body.hl).toBe("pt-br");
    });
  });

  it("google-search omits hl entirely when no language is given", async () => {
    const run = getExecutor("google-search")!;
    await expectFetchBoundary(run({ query: "phone contact" }, {} as never));

    const body = JSON.parse(fetchSpy.mock.calls[0][1].body as string);
    expect(body).not.toHaveProperty("hl");
  });

  it.each(CAPABILITIES.filter((c) => c.slug !== "google-search"))(
    "$slug defaults to hl=en when no language is given",
    async ({ slug, baseInput }) => {
      const run = getExecutor(slug)!;
      await expectFetchBoundary(run(baseInput, {} as never));

      const body = JSON.parse(fetchSpy.mock.calls[0][1].body as string);
      expect(body.hl).toBe("en");
    },
  );
});
