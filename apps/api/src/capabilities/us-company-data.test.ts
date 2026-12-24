/**
 * Regression test for the missing-retry bug surfaced by 2026-07 x402 traffic.
 * A `us-company-data` call for "Stripe Inc" failed with "SEC EDGAR search
 * returned HTTP 500" while the identical query succeeds on retry — SEC
 * EFTS/EDGAR intermittently 5xx's and 429's under fair-access throttling. The
 * previous code surfaced the first 5xx straight to the caller.
 *
 * Post-fix: fetchSec delegates to the shared `withRetry` primitive and marks
 * bare `HTTP 5xx` retryable (the shared default only covers 502/503/504/429,
 * not the plain 500 seen in prod). Transient 5xx / 429 / network errors retry
 * once; 4xx (incl. 404) is returned unretried.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const { messagesCreate } = vi.hoisted(() => ({ messagesCreate: vi.fn() }));

vi.mock("@anthropic-ai/sdk", async (importOriginal) => ({
  ...await importOriginal<typeof import("@anthropic-ai/sdk")>(),
  default: class {
    messages = { create: messagesCreate };
  },
}));

import { fetchSec, normalizeCompanyName, classifyNameMatch, looksLikeExtractedName } from "./us-company-data.js";
import { isCapabilityRefusal, isRefusalMessage } from "../lib/capability-refusal.js";
import { _resetSecTickerMapCacheForTests } from "../lib/sec-ticker-map.js";
import { getDirectExecutor } from "./index.js";

function resp(status: number): Response {
  return new Response(status === 200 ? "{}" : "", { status });
}

describe("fetchSec", () => {
  it("retries a transient 500 and returns the eventual 200 (the bug case)", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(resp(500))
      .mockResolvedValueOnce(resp(200));

    const r = await fetchSec("https://x", "SEC EDGAR", fetchImpl);

    expect(r.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("retries 429 throttling", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(resp(429))
      .mockResolvedValueOnce(resp(200));

    const r = await fetchSec("https://x", "SEC EDGAR", fetchImpl);
    expect(r.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("throws after the single retry on persistent 500", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(resp(500));

    await expect(fetchSec("https://x", "SEC EDGAR", fetchImpl)).rejects.toThrow(/HTTP 500/);
    // maxRetries:1 → 2 total attempts.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("does NOT retry a 404 — passes it straight through for the caller to interpret", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(resp(404));

    const r = await fetchSec("https://x", "SEC EDGAR", fetchImpl);
    expect(r.status).toBe(404);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("retries a transient network error", async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      // "fetch failed" matches withRetry's default retryable network patterns.
      .mockRejectedValueOnce(new Error("fetch failed"))
      .mockResolvedValueOnce(resp(200));

    const r = await fetchSec("https://x", "SEC EDGAR", fetchImpl);
    expect(r.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

/**
 * Regression test for the wrong-company match risk flagged in the PR #148
 * six-lens review. Name lookups resolve via SEC full-text filing search, which
 * for a private company (e.g. "Stripe Inc") returns a *different* public filer
 * that merely mentions the name. classifyNameMatch surfaces that as a low /
 * non-exact match so callers don't trust a speculative identity.
 */
describe("normalizeCompanyName", () => {
  it("strips corporate suffixes and punctuation so equivalents compare equal", () => {
    expect(normalizeCompanyName("Apple Inc.")).toBe(normalizeCompanyName("APPLE INCORPORATED"));
    expect(normalizeCompanyName("Meta Platforms, Inc.")).toBe("meta platforms");
  });
});

describe("classifyNameMatch", () => {
  it("flags exact when normalized names are equal", () => {
    expect(classifyNameMatch("Apple Inc", "Apple Inc.")).toEqual({
      match_confidence: "exact",
      is_exact_match: true,
    });
  });

  it("flags LOW when the resolved company is a different filer (the Stripe bug case)", () => {
    // "Stripe Inc" (private, no filings) resolving to some unrelated public
    // company that merely mentioned it in a filing.
    const r = classifyNameMatch("Stripe Inc", "Block, Inc.");
    expect(r.is_exact_match).toBe(false);
    expect(r.match_confidence).toBe("low");
  });

  it("flags high when two multi-token names share most tokens", () => {
    const r = classifyNameMatch("Berkshire Hathaway", "Berkshire Hathaway Energy");
    expect(r.match_confidence).toBe("high");
    expect(r.is_exact_match).toBe(false);
  });

  it("does NOT let a single-token name reach high against a different longer name", () => {
    // "Stripe" shares its one token with "Stripe Financial Holdings" (Jaccard
    // 1/2) but they are different companies — must be low, not a false high.
    expect(classifyNameMatch("Stripe", "Stripe Financial Holdings").match_confidence).toBe("low");
    expect(classifyNameMatch("Uber", "Uber Freight LLC").match_confidence).toBe("low");
  });

  it("flags low when two multi-token names share too few tokens", () => {
    // Different companies that happen to share one word.
    expect(classifyNameMatch("Meta Platforms", "Meta Materials").match_confidence).toBe("low");
  });

  it("errs toward LOW for a correct-but-abbreviated name (safe direction)", () => {
    // False "low" is acceptable; a false "exact" asserting a wrong identity is not.
    expect(classifyNameMatch("IBM", "International Business Machines Corp").match_confidence).toBe(
      "low",
    );
  });

  it("returns low, non-exact for an empty resolved name", () => {
    expect(classifyNameMatch("Anything", "")).toEqual({
      match_confidence: "low",
      is_exact_match: false,
    });
  });
});

/**
 * Order of resolution: a CIK, the `ticker` field in any casing, then a name by
 * the exact rule of ../lib/exact-company-name.ts, first in SEC's ticker list
 * and then in the full-text search of filings. `company` also takes a ticker in
 * capitals, after the names ("Ford" is not the ticker FORD), and free text, from
 * which a model picks the name. More of the rule: register-company-names.test.ts.
 */
const LISTED: Array<[cik: number, ticker: string, title: string]> = [
  [320193, "AAPL", "Apple Inc."], [789019, "MSFT", "MICROSOFT CORP"], [38264, "FORD", "FORWARD INDUSTRIES, INC."], [37996, "F", "FORD MOTOR CO"],
  [1341439, "ORCL", "ORACLE CORP"], [70858, "BAC", "BANK OF AMERICA CORP /DE/"], [1418121, "APLE", "Apple Hospitality REIT, Inc."], [909494, "TCX", "TUCOWS INC /PA/"],
];
/** SEC with its ticker list, its records, and one filing by each of `filers` in the full-text search. */
function stubSec(filers: Array<[cik: number, name: string]> = [], tickerStatus = 200) {
  const known = [...LISTED.map(([cik, ticker, name]) => ({ cik, name, tickers: [ticker] })), ...filers.map(([cik, name]) => ({ cik, name, tickers: [] as string[] }))];
  const fetchSpy = vi.fn(async (input: string | URL) => {
    const url = String(input);
    if (url.includes("company_tickers")) {
      return new Response(JSON.stringify(Object.fromEntries(LISTED.map(([cik_str, ticker, title], i) => [i, { cik_str, ticker, title }]))), { status: tickerStatus });
    }
    if (url.includes("efts.sec.gov")) {
      const hits = filers.map(([cik, name]) => ({ _source: { ciks: [String(cik).padStart(10, "0")], display_names: [`${name}  (CIK ${String(cik).padStart(10, "0")})`] } }));
      return new Response(JSON.stringify({ hits: { total: { value: hits.length, relation: "eq" }, hits } }), { status: 200 });
    }
    const record = known.find(({ cik }) => cik === Number(/CIK(\d+)\.json/.exec(url)?.[1]));
    return record ? new Response(JSON.stringify({ ...record, cik: String(record.cik) }), { status: 200 }) : new Response("", { status: 404 });
  });
  vi.stubGlobal("fetch", fetchSpy);
  return { searched: () => fetchSpy.mock.calls.some(([url]) => String(url).includes("efts.sec.gov")) };
}
const exec = () => getDirectExecutor("us-company-data")!;
const says = (text: string) => messagesCreate.mockResolvedValueOnce({ content: [{ type: "text", text }] });

beforeEach(() => {
  _resetSecTickerMapCacheForTests();
  messagesCreate.mockReset();
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("us-company-data — order of resolution", () => {
  it.each([
    [{ company: "AAPL" }, 320193, "ticker"], [{ company: "MSFT" }, 789019, "ticker"], [{ ticker: "aapl" }, 320193, "ticker"],
    [{ company: "Apple" }, 320193, "title"], [{ company: "Apple Inc." }, 320193, "title"],
    // SEC's annotation is no part of the name.
    [{ company: "Tucows Inc" }, 909494, "title"],
    [{ cik: "320193" }, 320193, "cik"],
  ])("finds %j without a model or a search", async (input, cik, resolution_method) => {
    const sec = stubSec();
    const { output } = await exec()(input);
    expect(output).toMatchObject({ cik: String(cik), resolution_method, match_confidence: "exact" });
    expect(messagesCreate).not.toHaveBeenCalled();
    expect(sec.searched()).toBe(false);
  });

  it('does not take "Ford" for the ticker FORD, nor for Ford Motor', async () => {
    stubSec();
    says("Ford Motor Company");
    const err = await exec()({ company: "Ford" }).catch((e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
  });

  it.each([["Look up Oracle Corp for me", "Oracle Corp", 1341439, "Oracle Corp"], ["please check bank of america corp", "Bank of America Corp", 70858, "bank of america corp"]])(
    "finds the name in %j, as the text writes it", async (company, picked, cik, searched_name) => {
      const sec = stubSec();
      says(picked);
      const { output } = await exec()({ company });
      expect(output).toMatchObject({ cik: String(cik), resolution_method: "title_in_text", searched_name, match_confidence: "exact" });
      expect(sec.searched()).toBe(false);
    });

  it.each([
    // Rephrased by the model, a part of a word, and cut from a longer name.
    ["tell me about IBM", "International Business Machines"], ["Oracles of Delphi Inc filings", "Oracle"], ["Info on Apple Hospitality REIT", "Apple"],
  ])("refuses %j when the model gives %j, which the text does not hold", async (company, picked) => {
    const sec = stubSec([[51143, "INTERNATIONAL BUSINESS MACHINES CORP"]]);
    says(picked);
    const err = await exec()({ company }).catch((e: unknown) => e);
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(sec.searched()).toBe(false);
  });

  it("searches the filings for a name that is not in the ticker list", async () => {
    stubSec([[1111, "Acme Corp"]]);
    says("Acme Corp");
    expect((await exec()({ company: "find Acme Corp filings" })).output).toMatchObject({ cik: "1111", resolution_method: "search", match_confidence: "exact" });
  });

  it("refuses Stripe, a private company that others only mention", async () => {
    stubSec([[1512673, "Block, Inc."]]);
    says("Stripe");
    await expect(exec()({ company: "Stripe" })).rejects.toThrow(/^No confident US registry match for "Stripe"/);
  });

  it("answers from the filings alone when the ticker list cannot be read", async () => {
    stubSec([[1111, "Acme Corp"]], 503);
    expect((await exec()({ company_name: "Acme Corp" })).output).toMatchObject({ cik: "1111", match_confidence: "exact" });
  });
});

describe("us-company-data — model answers in a sentence instead of a name (2026-11-29)", () => {
  // Verbatim shapes of the model replies production searched EDGAR for.
  const PROSE = [
    'I cannot determine a US company name from "INDV" alone. This appears to be an abbreviation.',
    "INDIVIOR is a UK company, not a US company. There is no US company name in this request.",
    "NONE",
    "N/A",
    "Unfortunately, the request does not mention a company.",
  ];

  for (const reply of PROSE) {
    it(`refuses without searching SEC EDGAR when the model replies: ${reply.slice(0, 40)}`, async () => {
      const sec = stubSec();
      says(reply);

      const err = await exec()({ company: "find indv for me" }).catch((e: unknown) => e);

      expect(isCapabilityRefusal(err)).toBe(true);
      expect(isRefusalMessage((err as Error).message)).toBe(true);
      expect((err as Error).message).not.toContain("I cannot");
      expect(sec.searched()).toBe(false);
    });
  }

  it("still accepts ordinary extracted names", () => {
    for (const name of ["Apple Inc.", "Ford Motor Company", "Bank of America Corp", "International Business Machines", "AT&T Inc.", "Itron Inc", "There Inc", "IT Holdings", "I-Mab", "Thermo Fisher Scientific Inc"]) {
      expect(looksLikeExtractedName(name)).toBe(true);
    }
  });
});
