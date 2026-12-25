/**
 * security-identifier-lookup against OpenFIGI replies read on 2026-12-23 (no
 * network). The FIGIs are real. The names, tickers and types beside them are
 * replaced with marker text, which also proves that none of it is returned.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const slot = vi.hoisted(() => ({ take: vi.fn() }));
vi.mock("../lib/db-rate-limit.js", () => ({ takeUpstreamSlot: slot.take }));

import { getExecutor } from "./index.js";
import {
  ATTRIBUTION,
  RATE_BUDGET,
  isCusip,
  isFigi,
  isIsin,
  isSedol,
  resetCooldownForTests,
} from "./security-identifier-lookup.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

type Out = Record<string, any>;

const row = (figi: string, compositeFIGI: string | null, shareClassFIGI: string | null) => ({
  figi,
  compositeFIGI,
  shareClassFIGI,
  name: "WITHHELD NAME",
  ticker: "WITHHELD TICKER",
  exchCode: "WITHHELD EXCHANGE",
  securityType: "WITHHELD TYPE",
  securityType2: "WITHHELD TYPE",
  marketSector: "WITHHELD SECTOR",
  securityDescription: "WITHHELD DESCRIPTION",
});
const IBM_US = row("BBG000BLNNH6", "BBG000BLNNH6", "BBG001S5S399");
const IBM_NYSE = row("BBG000BLNQ16", "BBG000BLNNH6", "BBG001S5S399");
const NONE = { warning: "No identifier found." };

const sent: { url: string; init: RequestInit; jobs: any[] }[] = [];

function serve(reply: { status?: number; body?: unknown; text?: string; headers?: Record<string, string> } | Error) {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, init, jobs: JSON.parse(String(init.body)) });
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.body), { status: reply.status ?? 200, headers: reply.headers });
  });
}

const run = async (input: Record<string, unknown>) =>
  (await getExecutor("security-identifier-lookup")!(input)) as { output: Out; provenance: Out };
const failure = (input: Record<string, unknown>) => run(input).then(() => null, (e: unknown) => e);

beforeEach(() => {
  slot.take.mockReset().mockResolvedValue({ allowed: true, retryAfterSeconds: 0 });
  resetCooldownForTests();
  sent.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("security-identifier-lookup", () => {
  it("[success] maps an ISIN on one exchange to its FIGI, composite and share class", async () => {
    serve({ body: [{ data: [IBM_US] }] });
    const { output, provenance } = await run({ id_type: "isin", identifier: " us4592001014 ", exchange_code: "us" });
    expect(sent[0].url).toBe("https://api.openfigi.com/v3/mapping");
    expect(sent[0].jobs).toEqual([{ idType: "ID_ISIN", idValue: "US4592001014", exchCode: "US" }]);
    expect(output).toMatchObject({
      query: { id_type: "isin", identifier: "US4592001014", exchange_code: "US", mic_code: null, include_unlisted: false },
      result: "found",
      summary: "1 FIGI for ISIN US4592001014 on US, share class BBG001S5S399.",
      figi_level: null,
      share_class_figis: ["BBG001S5S399"],
      composite_figis: ["BBG000BLNNH6"],
      total_figis: 1,
      truncated: false,
      figis: [{ figi: "BBG000BLNNH6", composite_figi: "BBG000BLNNH6", share_class_figi: "BBG001S5S399" }],
      attribution: ATTRIBUTION,
    });
    expect(provenance.source).toBe("openfigi.com");
  });

  it("[success] returns only FIGIs and what the caller sent, never the name, ticker, exchange or type", async () => {
    serve({ body: [{ data: [IBM_US, IBM_NYSE] }] });
    const { output } = await run({ id_type: "cusip", identifier: "459200101" });
    expect(output.total_figis).toBe(2);
    expect(JSON.stringify(output)).not.toMatch(/WITHHELD/);
    expect(JSON.stringify(output)).not.toMatch(/bloomberg/i);
    expect(Object.keys(output.figis[0])).toEqual(["figi", "composite_figi", "share_class_figi"]);
  });

  it("[success] asks about a FIGI at all three levels in one request and says which it is", async () => {
    serve({ body: [{ data: [IBM_US] }, { data: [IBM_US, IBM_NYSE] }, NONE] });
    const { output } = await run({ id_type: "figi", identifier: "BBG000BLNNH6" });
    expect(sent).toHaveLength(1);
    expect(sent[0].jobs.map((j) => j.idType)).toEqual(["ID_BB_GLOBAL", "COMPOSITE_ID_BB_GLOBAL", "ID_BB_GLOBAL_SHARE_CLASS_LEVEL"]);
    expect(output.figi_level).toEqual(["listing", "composite"]);
    expect(output.figis.map((f: Out) => f.figi)).toEqual(["BBG000BLNNH6", "BBG000BLNQ16"]);
  });

  it("[success] keeps a bond's empty composite and share class as null", async () => {
    serve({ body: [{ data: [row("BBG0149GDH03", null, null)] }] });
    const { output } = await run({ id_type: "isin", identifier: "DE0001102580" });
    expect(output.figis).toEqual([{ figi: "BBG0149GDH03", composite_figi: null, share_class_figi: null }]);
    expect(output.share_class_figis).toEqual([]);
    expect(output.summary).toBe("1 FIGI for ISIN DE0001102580.");
  });

  it("says when the list is cut and when more than one security matches", async () => {
    serve({ body: [{ data: [IBM_US, IBM_NYSE, row("BBG000DWG505", "BBG000DWG505", "BBG001S90346")] }] });
    const { output } = await run({ id_type: "sedol", identifier: "2005973", limit: 2 });
    expect(output).toMatchObject({ total_figis: 3, returned: 2, truncated: true, total_share_class_figis: 2 });
    expect(output.summary).toContain("more than one security matches");
    expect(output.summary).toContain("raise limit");
  });

  it("[not-found] answers not_found when OpenFIGI has no identifier", async () => {
    serve({ body: [NONE] });
    const { output } = await run({ id_type: "isin", identifier: "US0000000002" });
    expect(output).toMatchObject({ result: "not_found", total_figis: 0, figis: [], share_class_figis: [], truncated: false });
    expect(output.summary).toContain("OpenFIGI has no FIGI for ISIN US0000000002");
    expect(output.summary).toContain("include_unlisted");
  });

  it("[not-found] points at the slash for a share-class ticker and at the exchange code", async () => {
    serve({ body: [NONE] });
    const { output } = await run({ id_type: "ticker", identifier: "BRK.B", exchange_code: "US", include_unlisted: true });
    expect(sent[0].jobs).toEqual([{ idType: "TICKER", idValue: "BRK.B", exchCode: "US", includeUnlistedEquities: true }]);
    expect(output.summary).toContain("BRK/B");
    expect(output.summary).toContain("exchange code");
    expect(output.summary).not.toContain("include_unlisted");
  });

  const failures: [string, Parameters<typeof serve>[0], string][] = [
    ["a server error", { status: 503, body: {} }, "HTTP 503"],
    ["a refused request", { status: 400, body: {} }, "HTTP 400"],
    ["a timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["a page that is not JSON", { text: "<html>maintenance</html>" }, "unexpected_reply"],
    ["an object in place of the list", { body: { message: "WITHHELD" } }, "unexpected_reply"],
    ["an empty list of answers", { body: [] }, "unexpected_reply"],
    ["an answer with neither matches nor a no-match note", { body: [{}] }, "unexpected_reply"],
    ["an unknown note", { body: [{ warning: "Partial outage" }] }, "unexpected_reply"],
    ["an unknown error", { body: [{ error: "Internal WITHHELD" }] }, "unexpected_reply"],
    ["an empty match list", { body: [{ data: [] }] }, "unexpected_reply"],
    ["a row without a FIGI", { body: [{ data: [{ ticker: "X" }] }] }, "unexpected_reply"],
    ["a FIGI field holding something else", { body: [{ data: [{ figi: "WITHHELD NAME" }] }] }, "unexpected_reply"],
  ];
  it.each(failures)("[upstream-failure] %s fails unbilled and never reads as no match", async (_name, reply, code) => {
    serve(reply);
    const err = await failure({ id_type: "isin", identifier: "US4592001014" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).code).toBe(code);
    expect((err as Error).message).not.toContain("WITHHELD");
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "provider" });
  });

  it("[upstream-failure] one failed level fails a FIGI lookup instead of answering in part", async () => {
    serve({ body: [{ data: [IBM_US] }, {}, NONE] });
    expect(await failure({ id_type: "figi", identifier: "BBG000BLNNH6" })).toBeInstanceOf(UpstreamUnavailableError);
  });

  it("[upstream-failure] a rate-limit refusal holds further calls until the wait is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    serve({ status: 429, body: {}, headers: { "retry-after": "8" } });
    const first = await failure({ id_type: "isin", identifier: "US4592001014" });
    expect(first).toMatchObject({ code: "rate_limited", retryAfterSeconds: 8, retryable: true });
    expect(outcomeFromError(first)).toMatchObject({ billable: false, counts_against_capability: true });

    serve({ body: [{ data: [IBM_US] }] });
    const second = await failure({ id_type: "isin", identifier: "US4592001014" });
    expect(second).toMatchObject({ code: "rate_budget_spent", ownBudget: true });
    expect(outcomeFromError(second)).toMatchObject({ billable: false, counts_against_capability: false });
    expect(sent).toHaveLength(1);

    vi.setSystemTime(Date.now() + 8_001);
    expect((await run({ id_type: "isin", identifier: "US4592001014" })).output.result).toBe("found");
  });

  describe("OpenFIGI's published limit", () => {
    it("lets through at most 25 calls in any 60 seconds", () => {
      // A 60-second span that starts inside a window touches one more window.
      const windowsTouched = 60 / RATE_BUDGET.windowSeconds + 1;
      expect(windowsTouched * RATE_BUDGET.max).toBeLessThanOrEqual(25);
    });

    it("sends nothing, and bills nothing, when the budget is used", async () => {
      serve({ body: [{ data: [IBM_US] }] });
      slot.take.mockResolvedValue({ allowed: false, retryAfterSeconds: 7 });
      const err = await failure({ id_type: "isin", identifier: "US4592001014" });
      expect(slot.take).toHaveBeenCalledWith("openfigi-mapping", 15, 4);
      expect(err).toMatchObject({ code: "rate_budget_spent", ownBudget: true, retryAfterSeconds: 7 });
      expect(outcomeFromError(err)).toMatchObject({ billable: false, counts_against_capability: false });
      expect(sent).toHaveLength(0);
    });

    it("sends nothing when the budget cannot be read", async () => {
      serve({ body: [{ data: [IBM_US] }] });
      slot.take.mockRejectedValue(new Error("connection refused"));
      expect(await failure({ id_type: "isin", identifier: "US4592001014" })).toMatchObject({
        code: "rate_budget_unreadable",
        ownBudget: true,
      });
      expect(sent).toHaveLength(0);
    });
  });

  const bad: [string, Record<string, unknown>, RegExp][] = [
    ["no type", { identifier: "US4592001014" }, /'id_type' must be one of/],
    ["an unknown type", { id_type: "wkn", identifier: "851399" }, /'id_type' must be one of/],
    ["no identifier", { id_type: "isin" }, /'identifier' is required/],
    ["an ISIN with a wrong check digit", { id_type: "isin", identifier: "US4592001015" }, /check digit/],
    ["a CUSIP with a wrong check digit", { id_type: "cusip", identifier: "459200102" }, /check digit/],
    ["a SEDOL with a wrong check digit", { id_type: "sedol", identifier: "2005974" }, /check digit/],
    ["a FIGI with a wrong check digit", { id_type: "figi", identifier: "BBG000BLNNH7" }, /check digit/],
    ["a ticker without an exchange", { id_type: "ticker", identifier: "IBM" }, /is required with a ticker/],
    ["both kinds of exchange code", { id_type: "ticker", identifier: "IBM", exchange_code: "US", mic_code: "XNYS" }, /use one of them/],
    ["a MIC given as the exchange code", { id_type: "ticker", identifier: "IBM", exchange_code: "XNYS" }, /use 'mic_code'/],
    ["a flag that is not a boolean", { id_type: "sedol", identifier: "2005973", include_unlisted: "yes" }, /true or false/],
  ];
  it.each(bad)("[bad-input] refuses %s before any request", async (_name, input, message) => {
    serve({ body: [{ data: [IBM_US] }] });
    const err = await failure(input);
    expect((err as Error).message).toMatch(message);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
    expect(sent).toHaveLength(0);
    expect(slot.take).not.toHaveBeenCalled();
  });

  it("[bad-input] a value OpenFIGI itself refuses is the caller's, and its own words are not passed on", async () => {
    serve({ body: [{ error: "Invalid idValue format." }] });
    const err = await failure({ id_type: "ticker", identifier: "A=B", mic_code: "XNYS" });
    expect((err as Error).message).toBe("'identifier' must be a value OpenFIGI accepts as a ticker. It refused this one.");
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller" });
  });

  it("sends a CUSIP that starts with a letter as the CINS it is", async () => {
    serve({ body: [NONE] });
    await run({ id_type: "cusip", identifier: "G16962105" });
    expect(sent[0].jobs[0].idType).toBe("ID_CINS");
  });

  it("checks digits against real identifiers", () => {
    for (const v of ["US4592001014", "DE0001102580", "US0378331005", "GB0002634946"]) expect(isIsin(v)).toBe(true);
    for (const v of ["459200101", "037833100", "38259P508", "G16962105"]) expect(isCusip(v)).toBe(true);
    for (const v of ["2005973", "0263494", "B0WNLY7"]) expect(isSedol(v)).toBe(true);
    for (const v of ["BBG000BLNNH6", "BBG000BLNQ16", "BBG001S5S399", "BBG0149GDH03", "BBG00YNB36Y1"]) expect(isFigi(v)).toBe(true);
    expect([isIsin("US0000000000"), isCusip("45920010"), isSedol("200597"), isFigi("BBG000BLNNH0")]).toEqual([false, false, false, false]);
  });
});
