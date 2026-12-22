/**
 * us-company-data-cobalt: the monthly hard cap (DEC-20261221-C) is enforced
 * before the request reaches Cobalt, the key gate refuses every rail while
 * COBALT_API_KEY is unset, and every documented Cobalt answer is read into a
 * billed answer, or an unbilled throw that keeps or releases the slot as
 * Cobalt bills it (2026-12-22 response-validation review).
 *
 * Cobalt bills USD 2.00 a lookup; these tests never call it. fetch is a mock
 * fed the offline fixtures in __fixtures__/cobalt-responses.ts, and the
 * counter lives in a fake database that applies each statement atomically, as
 * Postgres does, but yields before each one so concurrent calls interleave.
 *
 * Cobalt's sandbox always answers HTTP 200 with the scenario's code in the
 * body's statusCode; the sandbox* fixtures cover that, the others use the
 * HTTP code the docs name for the answer.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const state = vi.hoisted(() => ({ counts: new Map<string, number>(), statements: 0 }));
vi.mock("../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/log.js")>()),
  logError: vi.fn(),
  logWarn: vi.fn(),
}));
vi.mock("../db/index.js", () => ({ getDb: () => ({ execute }) }));

async function execute(q: any) {
  const { sql: text, params } = new PgDialect().sqlToQuery(q);
  state.statements++;
  await new Promise((r) => setTimeout(r, 0));
  const [bucket, start, max] = params as [string, string, string];
  const key = `${bucket}|${start}`;
  const count = state.counts.get(key) ?? 0;
  if (/^\s*INSERT INTO rate_limit_counters/.test(text)) {
    if (count >= Number(max)) return [];
    state.counts.set(key, count + 1);
    return [{ count: count + 1 }];
  }
  if (/^\s*UPDATE rate_limit_counters/.test(text)) {
    if (count > 0) state.counts.set(key, count - 1);
    return [];
  }
  throw new Error(`unexpected statement: ${text}`);
}

import type { CapabilityExecutor } from "./index.js";
import { outcomeFromError, outcomeFromOutput } from "../lib/execution-outcome.js";
import { hasMissingRequiredCredential } from "../lib/dependency-manifest.js";
import { executeWithTransientRetry } from "../lib/retry.js";
import { COBALT_MONTHLY_CAP } from "../lib/vendor-monthly-cap.js";
import { setCostDeadline, withCallCost } from "../lib/call-cost.js";
import { cobaltResponse, type CobaltFixtureName } from "./__fixtures__/cobalt-responses.js";

const SLUG = "us-company-data-cobalt";
let exec: CapabilityExecutor;
let fetchMock: ReturnType<typeof vi.fn>;
let timing: Record<string, number>;
let timingDefaults: Record<string, number>;
const INPUT = { company_name: "Acme Roofing LLC", state: "TX" };
const used = () => [...state.counts.values()].reduce((a, b) => a + b, 0);
const urlOf = (i: number) => new URL(String(fetchMock.mock.calls[i][0]));
const reply = (...names: CobaltFixtureName[]) => {
  for (const n of names) fetchMock.mockImplementationOnce(async () => cobaltResponse(n));
};
const settle = (input: Record<string, unknown> = INPUT) =>
  exec(input).then((r) => ({ ok: true as const, output: r.output, error: null }), (error: unknown) => ({ ok: false as const, output: null, error }));
const billed = (r: Awaited<ReturnType<typeof settle>>) =>
  r.ok ? outcomeFromOutput(SLUG, r.output).billable : outcomeFromError(r.error).billable;

beforeAll(async () => {
  const index = await import("./index.js");
  const mod = await import("./us-company-data-cobalt.js");
  // `?? {}` lets this file run against an executor without the knobs (the
  // pre-fix one, for the fail-before receipt).
  timing = ((mod as Record<string, unknown>).cobaltTiming ?? {}) as Record<string, number>;
  timingDefaults = { ...timing };
  exec = index.getDirectExecutor(SLUG)!;
  expect(exec).toBeTypeOf("function");
});
beforeEach(() => {
  state.counts.clear();
  state.statements = 0;
  // No polling unless a test asks for it (maxPolls 0); a short budget that
  // still clears a short floor. defaultBudgetMs is the pre-review knob name,
  // set too so this file also runs against the reviewed commit dfb03e72.
  Object.assign(timing, { maxBudgetMs: 200, defaultBudgetMs: 200, minBudgetMs: 50, pollIntervalMs: 1_000, marginMs: 0, minPollMs: 1, maxPolls: 0 });
  fetchMock = vi.fn(async () => cobaltResponse("found"));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("COBALT_API_KEY", "test-key-not-real");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(() => {
  Object.assign(timing, timingDefaults);
});

describe("us-company-data-cobalt monthly cap", () => {
  it("sends 25 lookups a month to Cobalt and refuses the 26th before fetch, unbilled", async () => {
    const cap = COBALT_MONTHLY_CAP.maxCallsPerMonth;
    for (let i = 0; i < cap; i++) await expect(exec(INPUT)).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(cap);

    for (let i = 0; i < 5; i++) {
      const err = await exec(INPUT).then(() => null, (e: unknown) => e);
      expect(err).toMatchObject({ code: "monthly_budget_spent", ownBudget: true, retryable: false });
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "strale", counts_against_capability: false });
    }
    expect(fetchMock).toHaveBeenCalledTimes(cap);
  });

  it("40 concurrent calls send exactly 25 requests to Cobalt", async () => {
    const results = await Promise.allSettled(Array.from({ length: 40 }, () => exec(INPUT)));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(25);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(15);
    expect(fetchMock).toHaveBeenCalledTimes(25);
    expect(used()).toBe(25);
  });

  it("a key Cobalt rejects (unbilled) gives its slot back", async () => {
    reply("forbidden");
    await expect(exec(INPUT)).rejects.toThrow(/Cobalt rejected the API key/);
    expect(used()).toBe(0);
  });

  it("a 429 from Cobalt's gateway (unbilled) gives its slot back, unbilled to the caller", async () => {
    reply("throttle");
    const err = await exec(INPUT).then(() => null, (e: unknown) => e);
    expect(String(err)).toMatch(/HTTP 429/);
    expect(outcomeFromError(err)).toMatchObject({ billable: false });
    expect(used()).toBe(0);
    // A retry after the 429 takes one slot, not two.
    await expect(exec(INPUT)).resolves.toBeDefined();
    expect(used()).toBe(1);
  });

  it("a key with a trailing newline is trimmed before it goes in the header", async () => {
    vi.stubEnv("COBALT_API_KEY", "test-key-not-real\n");
    await expect(exec(INPUT)).resolves.toBeDefined();
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("test-key-not-real");
  });

  it("a request that may have been billed keeps its slot (timeout, 5xx)", async () => {
    fetchMock.mockImplementationOnce(async () => {
      throw Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
    });
    await expect(exec(INPUT)).rejects.toThrow();
    fetchMock.mockImplementationOnce(async () => new Response("boom", { status: 502 }));
    await expect(exec(INPUT)).rejects.toThrow(/HTTP 502/);
    expect(used()).toBe(2);
  });

  it("refuses bad input before taking a slot or calling Cobalt", async () => {
    await expect(exec({ company_name: "AB", state: "CA" })).rejects.toThrow(/'company_name' must be at least 3 characters/);
    await expect(exec({ company_id: "1", state: "CA" })).rejects.toThrow(/'company_id' must be at least 2 characters/);
    await expect(exec({ company_name: "Acme Inc" })).rejects.toThrow(/'state' is required/);
    await expect(exec({ company_name: "Acme Inc", state: "XX" })).rejects.toThrow(/'state' must be a 2-letter US state code/);
    await expect(exec({ company_name: "Acme Inc", state: "California" })).rejects.toThrow(/'state' must be/);
    await expect(exec({ company_id: "00123", state: "SC" })).rejects.toThrow(/'company_id' must be omitted for South Carolina/);
    await expect(exec({ state: "CA" })).rejects.toThrow(/is required/);
    const err = await exec({ company_name: "AB", state: "CA" }).catch((e: unknown) => e);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
    expect(state.statements).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["...", "---", "&&&", "!!! ???", "\u0301\u0301\u0301"])(
    "refuses a company_name with no letter or digit (%j), unbilled, before a slot or a Cobalt call",
    async (name) => {
      const err = await exec({ company_name: name, state: "CA" }).catch((e: unknown) => e);
      expect(String((err as Error).message)).toMatch(/'company_name' must contain at least one letter or digit/);
      expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
      expect(state.statements).toBe(0);
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("sends a name that has a letter or digit among its punctuation (control)", async () => {
    await expect(exec({ ...INPUT, company_name: "A&B" })).resolves.toBeDefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("accepts every state Cobalt supports, DC and PR included", async () => {
    for (const s of ["DC", "PR", "WY", "ak"]) await expect(exec({ company_name: "Acme Roofing LLC", state: s })).resolves.toBeDefined();
  });

  it("without COBALT_API_KEY refuses before taking a slot or calling Cobalt", async () => {
    vi.stubEnv("COBALT_API_KEY", "");
    await expect(exec(INPUT)).rejects.toThrow(/COBALT_API_KEY is required/);
    expect(state.statements).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("us-company-data-cobalt request shape", () => {
  it("a company_id lookup sends sosId, not searchQuery", async () => {
    await exec({ company_id: "0801234567", state: "TX" });
    const url = urlOf(0);
    expect(url.pathname).toBe("/v1/search");
    expect(url.searchParams.get("sosId")).toBe("0801234567");
    expect(url.searchParams.has("searchQuery")).toBe(false);
    expect(url.searchParams.get("state")).toBe("TX");
    expect(url.searchParams.get("liveData")).toBe("true");
  });
  it("a name lookup sends searchQuery", async () => {
    await exec(INPUT);
    expect(urlOf(0).searchParams.get("searchQuery")).toBe("Acme Roofing LLC");
    expect(urlOf(0).searchParams.has("sosId")).toBe(false);
  });
});

describe("us-company-data-cobalt reads the documented result fields", () => {
  it("maps filingDate, physicalAddress*, agentName, url, status, officers and documents", async () => {
    const { output, provenance } = await exec(INPUT);
    expect(output).toMatchObject({
      found: true,
      company_name: "ACME ROOFING LLC",
      company_id: "0801234567",
      state: "TX",
      status: "In existence",
      normalized_status: "Active",
      entity_type: "Domestic Limited Liability Company (LLC)",
      formed_date: "2011-03-14",
      inactive_date: null,
      address: "200 Sample Ave, Austin, TX, 78702",
      registered_agent: "SAMPLE REGISTERED AGENTS INC",
      sos_url: "https://example.invalid/sos/acme-roofing",
      last_verified_at: "2026-12-22",
      legal_name: "ACME ROOFING LLC",
      legal_form: "Domestic Limited Liability Company (LLC)",
      registered_address: "200 Sample Ave, Austin, TX, 78702",
    });
    expect(output.officers).toEqual([{ name: "JANE SAMPLE", title: "Managing Member", address: "200 Sample Ave, Austin, TX, 78702", current: "true" }]);
    expect(output.filings).toEqual([{ name: "Certificate of Formation", date: "03/14/2011", url: "https://example.invalid/doc/1", comment: null }]);
    expect(provenance).toMatchObject({ primary_source_reference: "https://example.invalid/sos/acme-roofing", source_note: expect.stringContaining("verification id") });
  });
  it("an id lookup matches the sosId, ignoring punctuation and leading zeros", async () => {
    const { output } = await exec({ company_id: "08-01234567", state: "TX" });
    expect(output).toMatchObject({ found: true, company_id: "0801234567" });
  });
  it("an id lookup whose results carry another sosId is not found", async () => {
    const { output } = await exec({ company_id: "0805555555", state: "TX" });
    expect(output).toMatchObject({ found: false, company_name: null, company_id: "0805555555" });
    expect(output.alternatives).toEqual([{ name: "ACME ROOFING LLC", company_id: "0801234567", status: "In existence" }]);
  });
  it("a name that matches after dropping legal-form words is found when it is the only such row", async () => {
    const { output } = await exec({ company_name: "Acme Roofing", state: "TX" });
    expect(output).toMatchObject({ found: true, company_name: "ACME ROOFING LLC" });
  });
});

/**
 * Every documented shape, one Cobalt answer each (no polling). `slot` is the
 * monthly-cap slots still taken after the call: 1 kept (Cobalt bills it, or
 * may have), 0 released (Cobalt documents it as not charged).
 */
type Expect =
  | { found: boolean; slot: 0 | 1 }
  | { throws: RegExp; slot: 0 | 1; fault?: "caller" | "provider"; retryable?: boolean };
const CASES: Array<[CobaltFixtureName, Expect]> = [
  ["found", { found: true, slot: 1 }],
  ["foundExactAmongOthers", { found: true, slot: 1 }],
  ["foundNonExactOnly", { found: false, slot: 1 }],
  ["holdingsOnly", { found: false, slot: 1 }],
  ["sameNameTwoEntities", { found: false, slot: 1 }],
  ["sameNameOneEntity", { found: true, slot: 1 }],
  ["dottedLegalForm", { found: true, slot: 1 }],
  ["acmeLlcOnly", { found: false, slot: 1 }],
  ["acmeIncOnly", { found: false, slot: 1 }],
  ["limitedPartnershipDotted", { found: false, slot: 1 }],
  ["displayNameOnly", { found: false, slot: 1 }],
  ["roofingIncOnly", { found: false, slot: 1 }],
  // Its rival is ACME ROOFING INC, another form than the LLC asked for: not a rival (fourth review, second round).
  ["foundWithSameRootAlternative", { found: true, slot: 1 }],
  ["foundWithSameRootPossibleAlternative", { found: false, slot: 1 }],
  ["foundWithHarmlessAlternatives", { found: true, slot: 1 }],
  ["acmeLpLlcOnly", { found: false, slot: 1 }],
  ["smithPcPllcOnly", { found: false, slot: 1 }],
  ["acmePlcIncOnly", { found: false, slot: 1 }],
  ["acmeCoLlcOnly", { found: false, slot: 1 }],
  ["acmeLpDottedOnly", { found: false, slot: 1 }],
  ["smithPcDottedOnly", { found: false, slot: 1 }],
  ["foundWithSameRootResult", { found: true, slot: 1 }],
  ["variantWithSameRootResult", { found: true, slot: 1 }],
  ["acmePaIncOnly", { found: false, slot: 1 }],
  ["goldmanSachsCoLlc", { found: false, slot: 1 }],
  ["morganStanleyCoLlc", { found: false, slot: 1 }],
  ["bainCompanyInc", { found: false, slot: 1 }],
  ["mckinseyCompanyInc", { found: false, slot: 1 }],
  ["smithCoLlc", { found: false, slot: 1 }],
  ["acmeHoldingsCoInc", { found: false, slot: 1 }],
  ["pacCoInc", { found: false, slot: 1 }],
  ["acmePtyLtd", { found: false, slot: 1 }],
  ["acmePbcInc", { found: false, slot: 1 }],
  ["acmeCoAndCoLlc", { found: false, slot: 1 }],
  ["bainCompanyAndInc", { found: false, slot: 1 }],
  ["acmeIncAndLlc", { found: false, slot: 1 }],
  ["acmeIncAndCorp", { found: false, slot: 1 }],
  ["appleIncLlcCorporation", { found: false, slot: 1 }],
  ["foundWithSameFamilyResult", { found: false, slot: 1 }],
  ["foundWithSameFamilyAlternative", { found: false, slot: 1 }],
  ["foundWithNoFormResult", { found: false, slot: 1 }],
  ["variantWithSameFamilyAlternative", { found: false, slot: 1 }],
  ["acmeCoAndCompanyLlc", { found: false, slot: 1 }],
  ["acmeCoAndCompanyLlcRival", { found: false, slot: 1 }],
  ["fordMotorCompany", { found: false, slot: 1 }],
  ["procterGambleCompany", { found: false, slot: 1 }],
  ["jpMorganInc", { found: false, slot: 1 }],
  ["jpMorganIncAndCorp", { found: false, slot: 1 }],
  ["alternatives", { found: false, slot: 1 }],
  ["alternativesEmpty", { found: false, slot: 1 }],
  ["emptyResults", { throws: /does not recognise/, slot: 1 }],
  ["storedNoResults", { throws: /could not be searched live/, slot: 0 }],
  ["storedRecent", { throws: /does not answer from stored records/, slot: 1 }],
  ["maintenanceRecent", { throws: /does not answer from stored records/, slot: 0 }],
  ["incomplete", { throws: /still running/, slot: 1 }],
  ["incompleteNoRetryId", { throws: /still running/, slot: 1 }],
  ["incompleteHttp202", { throws: /still running/, slot: 1 }],
  ["failed", { throws: /search failed/, slot: 0 }],
  ["maintenanceFailed", { throws: /search failed/, slot: 0 }],
  ["failedWithStoredOthers", { throws: /search failed/, slot: 0 }],
  ["error500NoStatus", { throws: /search failed/, slot: 0 }],
  ["gateway502", { throws: /HTTP 502/, slot: 1 }],
  ["badRequest", { throws: /refused the request Strale sent/, slot: 0, fault: "provider" }],
  ["shortQuery", { throws: /'company_name' must be at least 3 characters/, slot: 0, fault: "caller" }],
  ["retryIdInvalid", { throws: /no longer holds/, slot: 0 }],
  ["stateNotAvailable", { throws: /cannot search TX right now/, slot: 0 }],
  ["trialLimit", { throws: /usage limit/, slot: 0, retryable: false }],
  ["usageCap", { throws: /usage limit/, slot: 0, retryable: false }],
  ["throttle", { throws: /HTTP 429/, slot: 0, retryable: true }],
  ["forbidden", { throws: /rejected the API key \(HTTP 403\)/, slot: 0 }],
  ["wrongPath", { throws: /rejected the API key \(HTTP 403\)/, slot: 0 }],
  ["unauthorized", { throws: /rejected the API key \(HTTP 401\)/, slot: 0 }],
  ["malformedJson", { throws: /does not recognise/, slot: 1 }],
  ["unexpected2xx", { throws: /does not recognise/, slot: 1 }],
  ["resultsWithoutStatus", { throws: /does not recognise/, slot: 1 }],
  ["bareArray", { throws: /does not recognise/, slot: 1 }],
  ["sandboxComplete", { found: true, slot: 1 }],
  ["sandboxIncomplete", { throws: /still running/, slot: 1 }],
  ["sandboxFailed", { throws: /search failed/, slot: 0 }],
  ["sandboxRetryIdInvalid", { throws: /no longer holds/, slot: 0 }],
  ["sandboxBadRequest", { throws: /refused the request Strale sent/, slot: 0 }],
  ["sandboxStateNotAvailable", { throws: /cannot search TX right now/, slot: 0 }],
  ["sandboxTrialLimit", { throws: /usage limit/, slot: 0 }],
];

describe("us-company-data-cobalt: each documented Cobalt answer", () => {
  it.each(CASES)("%s", async (name, want) => {
    reply(name);
    const r = await settle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(used()).toBe(want.slot);
    if ("found" in want) {
      expect(r.error).toBeNull();
      expect(r.output).toMatchObject({ found: want.found, state: "TX" });
      // Never a different company under found: true.
      if (want.found) expect(r.output!.company_id).toBe("0801234567");
      else expect(Array.isArray(r.output!.alternatives)).toBe(true);
      expect(billed(r)).toBe(true);
    } else {
      expect(r.ok).toBe(false);
      expect(String((r.error as Error).message)).toMatch(want.throws);
      expect(billed(r)).toBe(false);
      const outcome = outcomeFromError(r.error);
      expect(outcome.fault).toBe(want.fault ?? "provider");
      // A kept slot must never be retried: one caller call, one slot.
      if (want.slot === 1 || want.retryable === false) expect(outcome.retryable).toBe(false);
      if (want.retryable === true) expect(outcome.retryable).toBe(true);
      // Upstream wording must not read as the caller's fault downstream.
      if (outcome.fault === "provider") expect((r.error as Error).message).not.toMatch(/not found|invalid|missing|required/i);
    }
  });

  it("the no-match answer lists the close matches, never one of them as found", async () => {
    reply("alternatives");
    const { output } = await exec(INPUT);
    expect(output).toMatchObject({ found: false, company_name: "Acme Roofing LLC", status: null, registered_agent: null });
    expect(output).not.toHaveProperty("officers");
    expect(output.alternatives).toEqual([
      { name: "ACME ROOFING SUPPLY CO", company_id: "0809999999", status: "Active" },
      { name: "ACME ROOF REPAIR LLC", company_id: "0807777777", status: "Active" },
    ]);
  });
});

describe("review 2026-12-22: a different company is never sold as found (finding 1)", () => {
  it('"Acme Roofing LLC" against the one row "ACME ROOFING HOLDINGS LLC" is not found', async () => {
    reply("holdingsOnly");
    const r = await settle({ company_name: "Acme Roofing LLC", state: "TX" });
    expect(r.output).toMatchObject({ found: false, company_name: "Acme Roofing LLC" });
    expect(r.output!.alternatives).toEqual([{ name: "ACME ROOFING HOLDINGS LLC", company_id: "0808888888", status: "In existence" }]);
    expect(billed(r)).toBe(true);
  });
  it('"Acme Inc" against the one row "THE ACME GROUP COMPANY" is not found', async () => {
    reply("groupCompanyOnly");
    const r = await settle({ company_name: "Acme Inc", state: "TX" });
    expect(r.output).toMatchObject({ found: false, company_name: "Acme Inc" });
    expect(r.output!.alternatives).toEqual([{ name: "THE ACME GROUP COMPANY", company_id: "0806666666", status: "In existence" }]);
  });
  it("legal-form spellings still match: \"Acme Roofing\" and \"acme roofing, l.l.c.\" find \"ACME ROOFING LLC\"", async () => {
    // "Acme Roofing Inc." matched here until the third review; a corporation
    // is not an LLC (see "third review ... finding 2").
    for (const name of ["Acme Roofing", "acme roofing, l.l.c."]) {
      reply("found");
      expect((await settle({ company_name: name, state: "TX" })).output).toMatchObject({ found: true, company_id: "0801234567" });
    }
  });
});

describe("review 2026-12-22: two registrations with the same name are not one answer (finding 2)", () => {
  it("returns found:false listing both, the exact-name rows first", async () => {
    reply("sameNameTwoEntities");
    const r = await settle();
    expect(r.output).toMatchObject({ found: false });
    expect(r.output!.alternatives).toEqual([
      { name: "ACME ROOFING LLC", company_id: "0800000001", status: "Forfeited" },
      { name: "ACME ROOFING LLC", company_id: "0801234567", status: "In existence" },
    ]);
    expect(billed(r)).toBe(true);
    expect(used()).toBe(1);
  });
  it("one registration listed twice is still found", async () => {
    reply("sameNameOneEntity");
    expect((await settle()).output).toMatchObject({ found: true, company_id: "0801234567" });
  });
});

describe("review 2026-12-22: time budget (finding 3)", () => {
  const inScope = <T>(deadlineMs: number, run: () => Promise<T>) =>
    withCallCost(async () => {
      setCostDeadline(deadlineMs);
      return run();
    }, 1.08);

  it("refuses a budget under the floor before taking a slot or calling Cobalt, unbilled, the caller's", async () => {
    Object.assign(timing, { minBudgetMs: 25_000, maxBudgetMs: 90_000, defaultBudgetMs: 90_000 });
    const r = await inScope(5_000, () => settle());
    expect(String((r.error as Error)?.message)).toMatch(/^'timeout_seconds' must be at least 25 for this lookup/);
    expect(outcomeFromError(r.error)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
    expect(state.statements).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the caller's whole budget, not 30 s, up to the cap", async () => {
    const mod = await import("./us-company-data-cobalt.js");
    Object.assign(timing, { maxBudgetMs: 90_000, defaultBudgetMs: 90_000 });
    const budget = (mod as Record<string, unknown>).cobaltBudgetMs as (() => number) | undefined;
    expect(budget).toBeTypeOf("function");
    expect(await inScope(60_000, async () => budget!())).toBeGreaterThan(59_000);
    expect(budget!()).toBe(90_000);
  });

  it("with timeout_seconds 60, a search answered on its third request (45 s) completes and bills one slot", async () => {
    // Cobalt takes 15 s per answer on a fake clock; real waits stay tiny.
    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      // defaultBudgetMs: 30_000 is what the reviewed commit capped every call at.
      Object.assign(timing, { minBudgetMs: 25_000, maxBudgetMs: 90_000, defaultBudgetMs: 30_000, pollIntervalMs: 1, minPollMs: 3_000, marginMs: 500, maxPolls: 20 });
      const answers: CobaltFixtureName[] = ["incomplete", "incompleteNoRetryId", "found"];
      fetchMock.mockImplementation(async () => {
        clock += 15_000;
        return cobaltResponse(answers.shift() ?? "found");
      });
      const r = await inScope(60_000, () => settle());
      expect(r.output).toMatchObject({ found: true, company_id: "0801234567" });
      expect(billed(r)).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(used()).toBe(1);
    } finally {
      now.mockRestore();
    }
  });

  it("spaces polls by Cobalt's interval when the budget allows", async () => {
    Object.assign(timing, { maxBudgetMs: 3_000, defaultBudgetMs: 3_000, pollIntervalMs: 60, minPollMs: 1, marginMs: 0, maxPolls: 20 });
    const at: number[] = [];
    const answers: CobaltFixtureName[] = ["incomplete", "incompleteNoRetryId", "found"];
    fetchMock.mockImplementation(async () => {
      at.push(Date.now());
      return cobaltResponse(answers.shift() ?? "found");
    });
    expect((await settle()).output).toMatchObject({ found: true });
    expect(at).toHaveLength(3);
    expect(at[1] - at[0]).toBeGreaterThanOrEqual(55);
    expect(at[2] - at[1]).toBeGreaterThanOrEqual(55);
  });
});

describe("review 2026-12-22: input types (finding 4)", () => {
  it("refuses an object or array before a slot, and never sends [object Object]", async () => {
    for (const bad of [{ company_name: { a: 1 }, state: "TX" }, { company_id: ["1"], state: "TX" }, { company_name: "Acme Roofing LLC", state: { s: "TX" } }]) {
      const r = await settle(bad);
      expect(outcomeFromError(r.error)).toMatchObject({ billable: false, fault: "caller" });
    }
    expect(state.statements).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("accepts a numeric company_id", async () => {
    await exec({ company_id: 801234567, state: "TX" });
    expect(urlOf(0).searchParams.get("sosId")).toBe("801234567");
  });
});

describe("us-company-data-cobalt polls an Incomplete search with its retryId", () => {
  beforeEach(() => {
    Object.assign(timing, { maxBudgetMs: 2_000, defaultBudgetMs: 2_000, pollIntervalMs: 5, minPollMs: 1, maxPolls: 20 });
  });

  it("collects the completed result without a second slot", async () => {
    reply("incomplete", "found");
    const r = await settle();
    expect(r.output).toMatchObject({ found: true, company_name: "ACME ROOFING LLC" });
    expect(billed(r)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(urlOf(1).searchParams.get("retryId")).toBe("retry-0000");
    expect(urlOf(1).searchParams.has("searchQuery")).toBe(false);
    expect(used()).toBe(1);
  });

  it("keeps polling with the first retryId when a later 202 omits it", async () => {
    reply("sandboxIncomplete", "incompleteNoRetryId", "alternatives");
    const r = await settle();
    expect(r.output).toMatchObject({ found: false });
    expect(urlOf(2).searchParams.get("retryId")).toBe("sandbox-retry");
    expect(used()).toBe(1);
  });

  it("gives up unbilled when the budget ends, keeping the slot Cobalt bills", async () => {
    Object.assign(timing, { maxBudgetMs: 60, defaultBudgetMs: 60, pollIntervalMs: 10 });
    fetchMock.mockImplementation(async () => cobaltResponse("incomplete"));
    const r = await settle();
    expect(String(r.error)).toMatch(/still running/);
    expect(billed(r)).toBe(false);
    expect(outcomeFromError(r.error).retryable).toBe(false);
    expect(fetchMock.mock.calls.length).toBeGreaterThan(1);
    for (let i = 1; i < fetchMock.mock.calls.length; i++) expect(urlOf(i).searchParams.has("searchQuery")).toBe(false);
    expect(used()).toBe(1);
  });

  it("a poll that fails (not charged) releases the slot", async () => {
    reply("incomplete", "failed");
    expect(String((await settle()).error)).toMatch(/search failed/);
    expect(used()).toBe(0);
  });

  it("a poll Cobalt answers Retry Id invalid keeps the slot (the search was charged)", async () => {
    reply("incomplete", "retryIdInvalid");
    const r = await settle();
    expect(String(r.error)).toMatch(/no longer holds/);
    expect(billed(r)).toBe(false);
    expect(used()).toBe(1);
  });

  it("a throttled poll is not retried and keeps the slot", async () => {
    reply("incomplete", "throttle");
    const r = await settle();
    expect(outcomeFromError(r.error)).toMatchObject({ billable: false, retryable: false });
    expect(used()).toBe(1);
  });

  it("a poll that answers from stored data keeps the slot of a charged answer", async () => {
    reply("incomplete", "storedRecent");
    expect(String((await settle()).error)).toMatch(/stored records/);
    expect(used()).toBe(1);
  });
});

describe("us-company-data-cobalt under the rail's transient retry (lib/retry.ts)", () => {
  const cap = { slug: SLUG, capabilityType: "live" };
  const run = () => executeWithTransientRetry(exec, INPUT, cap);

  it("a gateway 5xx is not retried, so one call takes one slot", async () => {
    fetchMock.mockImplementation(async () => cobaltResponse("gateway502"));
    await expect(run()).rejects.toThrow(/HTTP 502/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(used()).toBe(1);
  });

  it("a timeout or reset connection is not retried", async () => {
    fetchMock.mockImplementation(async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    });
    await expect(run()).rejects.toThrow(/ECONNRESET/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(used()).toBe(1);
  });

  it("a throttle 429 is retried once and the call still takes one slot", async () => {
    reply("throttle", "found");
    await expect(run()).resolves.toMatchObject({ output: { found: true } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(used()).toBe(1);
  });

  it("a connection that never reached Cobalt gives its slot back and may be retried", async () => {
    fetchMock.mockImplementationOnce(async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    });
    await expect(run()).resolves.toMatchObject({ output: { found: true } });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(used()).toBe(1);
  });
});

describe("us-company-data-cobalt key gate", () => {
  it("every rail refuses before payment while COBALT_API_KEY is unset, and serves once it is set", () => {
    vi.stubEnv("COBALT_API_KEY", "");
    expect(hasMissingRequiredCredential("us-company-data-cobalt")).toBe(true);
    vi.stubEnv("COBALT_API_KEY", "   ");
    expect(hasMissingRequiredCredential("us-company-data-cobalt")).toBe(true);
    vi.stubEnv("COBALT_API_KEY", "test-key-not-real");
    expect(hasMissingRequiredCredential("us-company-data-cobalt")).toBe(false);
  });
});

describe("second review 2026-12-22: PA, PC, LP and PLC are name words (finding A)", () => {
  it.each([
    ["Acme PC", "TX", "acmeLlcOnly", { name: "ACME LLC", company_id: "0805555555", status: "In existence" }],
    ["Acme PA Inc", "PA", "acmeIncOnly", { name: "ACME INC", company_id: "0804444444", status: "In existence" }],
    ["Acme LP LLC", "TX", "acmeLlcOnly", { name: "ACME LLC", company_id: "0805555555", status: "In existence" }],
  ] as const)('"%s" (%s) is not sold as found', async (company_name, st, fixture, alternative) => {
    reply(fixture);
    const r = await settle({ company_name, state: st });
    expect(r.output).toMatchObject({ found: false, company_name, state: st });
    expect(r.output!.alternatives).toEqual([alternative]);
    expect(billed(r)).toBe(true);
    expect(used()).toBe(1);
  });
  it("controls: another spelling of the same form, a dotted form and a dotted LP still match", async () => {
    for (const [name, fixture, id] of [
      ["Acme Roofing Corporation", "roofingIncOnly", "0807777777"],
      ["Acme Roofing LLC", "dottedLegalForm", "0801234567"],
      ["acme roofing, l.l.c.", "found", "0801234567"],
      ["Acme Roofing LP", "limitedPartnershipDotted", "0803333333"],
    ] as const) {
      reply(fixture);
      expect((await settle({ company_name: name, state: "TX" })).output, name).toMatchObject({ found: true, company_id: id });
    }
  });
});

describe("second review 2026-12-22: nits", () => {
  it("matches on the registered name (title) only; display names are shown, not matched", async () => {
    reply("displayNameOnly");
    const r = await settle();
    expect(r.output).toMatchObject({ found: false });
    expect(r.output!.alternatives).toEqual([{ name: "ACME ROOFING SUPPLY CO", company_id: "0809999999", status: "In existence" }]);
  });
  it("a request fetch refuses to build (a causeless TypeError) gives the slot back, unbilled, not retried", async () => {
    fetchMock.mockImplementation(async () => {
      throw new TypeError("Headers.append: \"bad\\n\" is an invalid header value.");
    });
    const r = await settle();
    expect(String((r.error as Error)?.message)).toMatch(/could not be built, so nothing was sent/);
    expect(outcomeFromError(r.error)).toMatchObject({ billable: false, fault: "provider" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(used()).toBe(0);
  });
});

describe("second review 2026-12-22: the x402 budget stays under common 60 s client timeouts (finding C)", () => {
  it("the shipped cap is 55 s, with no call deadline (x402) and under /v1/do's 60 s", async () => {
    const mod = await import("./us-company-data-cobalt.js");
    const budget = (mod as Record<string, unknown>).cobaltBudgetMs as () => number;
    Object.assign(timing, timingDefaults);
    expect(timing.maxBudgetMs).toBe(55_000);
    expect(budget()).toBe(55_000);
    expect(await withCallCost(async () => { setCostDeadline(60_000); return budget(); }, 1.08)).toBe(55_000);
    expect(timing.minBudgetMs).toBeLessThan(timing.maxBudgetMs);
  });
});

describe("third review 2026-12-22: a different legal form is a different company (finding 2)", () => {
  it.each([
    ["Acme LLP", "acmeLlcOnly", { name: "ACME LLC", company_id: "0805555555", status: "In existence" }],
    ["Acme Inc", "acmeLlcOnly", { name: "ACME LLC", company_id: "0805555555", status: "In existence" }],
    ["Acme Roofing LLC", "roofingIncOnly", { name: "ACME ROOFING INC", company_id: "0807777777", status: "In existence" }],
    ["Acme Roofing Inc.", "found", { name: "ACME ROOFING LLC", company_id: "0801234567", status: "In existence" }],
  ] as const)('"%s" against the one row of %s is found:false, the row listed', async (company_name, fixture, alternative) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: false, company_name });
    expect(r.output!.alternatives).toEqual([alternative]);
    expect(billed(r)).toBe(true);
    expect(used()).toBe(1);
  });

  it.each([
    ["Acme Roofing LLC", "found", "0801234567", "exact"],
    ["ACME ROOFING, LLC", "found", "0801234567", "exact"],
    ["Acme Roofing L.L.C.", "found", "0801234567", "legal_form_variant"],
    ["Acme Roofing Corporation", "roofingIncOnly", "0807777777", "legal_form_variant"],
    ["Acme Corp", "acmeIncOnly", "0804444444", "legal_form_variant"],
    ["Acme", "acmeLlcOnly", "0805555555", "legal_form_variant"],
  ] as const)('"%s" against %s is found, name_match %s', async (company_name, fixture, id, nameMatch) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: true, company_id: id, name_match: nameMatch });
  });

  it("a company_id lookup reports name_match null", async () => {
    reply("found");
    expect((await settle({ company_id: "0801234567", state: "TX" })).output).toMatchObject({ found: true, name_match: null });
  });

  it.each([
    // ACME ROOFING INC beside "Acme Roofing LLC" is another form, so no longer a rival
    // (fourth review, second round); the same-form rival takes its place.
    ["foundWithSameFamilyAlternative", { name: "ACME ROOFING, L.L.C.", company_id: "0800000003", status: "Active" }],
    ["foundWithSameRootPossibleAlternative", { name: "Acme Roofing, L.L.C.", company_id: "0800000002", status: "Active" }],
  ] as const)("an exact row with a same-root, same-form, different-sosId registration in %s is ambiguous: found:false, both listed", async (fixture, rival) => {
    reply(fixture);
    const r = await settle();
    expect(r.output).toMatchObject({ found: false });
    expect(r.output!.alternatives).toEqual([{ name: "ACME ROOFING LLC", company_id: "0801234567", status: "In existence" }, rival]);
    expect(billed(r)).toBe(true);
    expect(used()).toBe(1);
  });

  it("control: an alternative that is the same registration, or another root name, does not make it ambiguous", async () => {
    reply("foundWithHarmlessAlternatives");
    expect((await settle()).output).toMatchObject({ found: true, company_id: "0801234567", name_match: "exact" });
  });
});

describe("fourth review 2026-12-22: a request ending in an undropped form word names that form (S1)", () => {
  it.each([
    ["Acme LP", "acmeLpLlcOnly", { name: "ACME LP LLC", company_id: "0802000001", status: "In existence" }],
    ["Smith PC", "smithPcPllcOnly", { name: "SMITH PC PLLC", company_id: "0802000002", status: "In existence" }],
    ["Acme PLC", "acmePlcIncOnly", { name: "ACME PLC INC", company_id: "0802000003", status: "In existence" }],
    ["Acme PA", "acmePaIncOnly", { name: "ACME PA INC", company_id: "0802000010", status: "In existence" }],
  ] as const)('"%s" against a row that adds a form word (%s) is found:false, the row listed, billed', async (company_name, fixture, alternative) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: false, company_name });
    expect(r.output!.alternatives).toEqual([alternative]);
    expect(billed(r)).toBe(true);
    expect(used()).toBe(1);
  });

  it.each([
    // The same name in a dotted spelling, no form word added.
    ["Acme LP", "acmeLpDottedOnly", "0802000005", "legal_form_variant"],
    ["Smith PC", "smithPcDottedOnly", "0802000006", "legal_form_variant"],
    ["Acme Roofing LP", "limitedPartnershipDotted", "0803333333", "legal_form_variant"],
    // A request with no form word still matches any single form of its root.
    ["Acme", "acmeLlcOnly", "0805555555", "legal_form_variant"],
    ["Acme", "acmeIncOnly", "0804444444", "legal_form_variant"],
    ["Acme Roofing", "found", "0801234567", "legal_form_variant"],
    // Families unchanged.
    ["Acme Corp", "acmeIncOnly", "0804444444", "legal_form_variant"],
    ["Acme Roofing L.L.C.", "found", "0801234567", "legal_form_variant"],
  ] as const)('control: "%s" against %s is still found, name_match %s', async (company_name, fixture, id, nameMatch) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: true, company_id: id, name_match: nameMatch });
  });
});

describe("fourth review 2026-12-22: a same-root rival makes a pick ambiguous wherever Cobalt lists it (N1)", () => {
  const PICK = { name: "ACME ROOFING LLC", company_id: "0801234567", status: "In existence" };
  it.each([
    ["results", "foundWithSameFamilyResult", { name: "ACME ROOFING, L.L.C.", company_id: "0800000003", status: "In existence" }],
    ["alternativeResults", "foundWithSameFamilyAlternative", { name: "ACME ROOFING, L.L.C.", company_id: "0800000003", status: "Active" }],
    ["possibleAlternatives", "foundWithSameRootPossibleAlternative", { name: "Acme Roofing, L.L.C.", company_id: "0800000002", status: "Active" }],
    ["results, with no form", "foundWithNoFormResult", { name: "ACME ROOFING", company_id: "0800000004", status: "In existence" }],
  ] as const)("an exact row with a same-root, same-form, different-sosId row in %s: found:false, both listed, billed", async (_where, fixture, rival) => {
    reply(fixture);
    const r = await settle();
    expect(r.output).toMatchObject({ found: false });
    expect(r.output!.alternatives).toEqual([PICK, rival]);
    expect(billed(r)).toBe(true);
    expect(used()).toBe(1);
  });

  it("a legal-form-variant pick with a same-form rival is ambiguous too", async () => {
    reply("variantWithSameFamilyAlternative");
    const r = await settle({ company_name: "Acme Roofing Corporation", state: "TX" });
    expect(r.output).toMatchObject({ found: false });
    expect(r.output!.alternatives).toEqual([
      { name: "ACME ROOFING INC", company_id: "0807777777", status: "In existence" },
      { name: "ACME ROOFING CORP", company_id: "0800000005", status: "Active" },
    ]);
  });

  it.each([
    ["the same registration listed twice in results", "sameNameOneEntity"],
    ["another root name in results", "foundExactAmongOthers"],
    ["the same registration and another root name in the alternatives", "foundWithHarmlessAlternatives"],
  ] as const)("control: %s does not make it ambiguous", async (_what, fixture) => {
    reply(fixture);
    expect((await settle()).output).toMatchObject({ found: true, company_id: "0801234567", name_match: "exact" });
  });
});

describe("fourth review, second round: Co, Company, Pty and PBC are part of the name (S1)", () => {
  it.each([
    ["Goldman Sachs & Co", "goldmanSachsCoLlc", "0802000011"],
    ["Morgan Stanley & Co", "morganStanleyCoLlc", "0802000012"],
    ["Bain & Company", "bainCompanyInc", "0802000013"],
    ["McKinsey & Company", "mckinseyCompanyInc", "0802000014"],
    ["Smith & Co", "smithCoLlc", "0802000015"],
    ["Acme Holdings Co", "acmeHoldingsCoInc", "0802000016"],
    ["Pac Co", "pacCoInc", "0802000017"],
    ["Acme Pty", "acmePtyLtd", "0802000018"],
    ["Acme PBC", "acmePbcInc", "0802000019"],
    ["Acme Co", "acmeCoLlcOnly", "0802000004"],
  ] as const)('"%s" against %s is found, name_match legal_form_variant', async (company_name, fixture, id) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: true, company_id: id, name_match: "legal_form_variant" });
  });

  it.each([
    ["Acme Co", "acmeCoAndCoLlc", [
      { name: "ACME CO", company_id: "0802000020", status: "In existence" },
      { name: "ACME CO LLC", company_id: "0802000004", status: "In existence" },
    ]],
    ["Bain & Company", "bainCompanyAndInc", [
      { name: "BAIN & COMPANY", company_id: "0802000021", status: "In existence" },
      { name: "BAIN & COMPANY, INC.", company_id: "0802000013", status: "In existence" },
    ]],
  ] as const)('"%s" with the bare name and the name plus a form both in results (%s) is found:false through the rival rule, billed', async (company_name, fixture, listed) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: false, company_name });
    expect(r.output!.alternatives).toEqual(listed);
    expect(billed(r)).toBe(true);
  });
});

describe("fourth review, second round: a rival in another legal form than the one asked for is a different company (N1)", () => {
  const PICK = { name: "ACME ROOFING LLC", company_id: "0801234567", status: "In existence" };
  it.each([
    ["Acme Inc", "acmeIncAndLlc", "0804444444", "exact"],
    ["Acme Roofing LLC", "foundWithSameRootResult", "0801234567", "exact"],
    ["Acme Roofing LLC", "foundWithSameRootAlternative", "0801234567", "exact"],
    ["Acme Roofing Corporation", "variantWithSameRootResult", "0807777777", "legal_form_variant"],
  ] as const)('"%s" with a same-root row in another form (%s) is found', async (company_name, fixture, id, nameMatch) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: true, company_id: id, name_match: nameMatch });
  });

  it('"Acme Inc" with ACME INC and ACME CORP (one form family) is found:false, both listed', async () => {
    reply("acmeIncAndCorp");
    const r = await settle({ company_name: "Acme Inc", state: "TX" });
    expect(r.output).toMatchObject({ found: false });
    expect(r.output!.alternatives).toEqual([
      { name: "ACME INC", company_id: "0804444444", status: "In existence" },
      { name: "ACME CORP", company_id: "0804444445", status: "In existence" },
    ]);
  });

  it('"Apple Inc" with APPLE INC., APPLE LLC and APPLE CORPORATION is found:false: CORPORATION is in the Inc family, so the two come first and APPLE LLC after them', async () => {
    reply("appleIncLlcCorporation");
    const r = await settle({ company_name: "Apple Inc", state: "TX" });
    expect(r.output).toMatchObject({ found: false });
    expect(r.output!.alternatives).toEqual([
      { name: "APPLE INC.", company_id: "0806000001", status: "In existence" },
      { name: "APPLE CORPORATION", company_id: "0806000003", status: "In existence" },
      { name: "APPLE LLC", company_id: "0806000002", status: "In existence" },
    ]);
  });

  it.each([
    ["foundWithSameRootResult", { name: "ACME ROOFING INC", company_id: "0807777777", status: "Active" }],
    ["foundWithSameRootAlternative", { name: "ACME ROOFING INC", company_id: "0807777777", status: "Active" }],
  ] as const)("a request with no form keeps the root-only rule: \"Acme Roofing\" against %s is found:false", async (fixture, other) => {
    reply(fixture);
    const r = await settle({ company_name: "Acme Roofing", state: "TX" });
    expect(r.output).toMatchObject({ found: false });
    expect(r.output!.alternatives).toEqual([PICK, other]);
  });
});

describe("review round three: one spelling rule for the request, the pick and its rivals (F2, F3, F4)", () => {
  it.each([
    ["Ford Motor Co", "fordMotorCompany", "0802000023", "legal_form_variant"],
    ["Bain and Company", "bainCompanyInc", "0802000013", "legal_form_variant"],
    ["Procter & Gamble Co", "procterGambleCompany", "0802000024", "legal_form_variant"],
    ["Goldman Sachs and Co", "goldmanSachsCoLlc", "0802000011", "legal_form_variant"],
    ["The Ford Motor Company", "fordMotorCompany", "0802000023", "legal_form_variant"],
    ["JP Morgan Inc", "jpMorganInc", "0802000025", "legal_form_variant"],
    // The same text, case and punctuation aside (dots read as spaces): still labelled exact.
    ["J.P. Morgan Inc", "jpMorganInc", "0802000025", "exact"],
    ["Ford Motor Company", "fordMotorCompany", "0802000023", "exact"],
  ] as const)('"%s" against %s is found as %s, name_match %s (not a billed miss)', async (company_name, fixture, id, nameMatch) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: true, company_id: id, name_match: nameMatch });
  });

  it.each([
    ["Acme Co", "acmeCoAndCompanyLlc", [
      { name: "ACME CO LLC", company_id: "0802000004", status: "In existence" },
      { name: "ACME COMPANY LLC", company_id: "0802000022", status: "In existence" },
    ]],
    ["Acme Co", "acmeCoAndCompanyLlcRival", [
      { name: "ACME CO", company_id: "0802000020", status: "In existence" },
      { name: "ACME COMPANY LLC", company_id: "0802000022", status: "In existence" },
    ]],
    ["J.P. Morgan Inc", "jpMorganIncAndCorp", [
      { name: "J P MORGAN INC", company_id: "0802000025", status: "In existence" },
      { name: "JP MORGAN CORP", company_id: "0802000026", status: "In existence" },
    ]],
  ] as const)('"%s" against %s is found:false, both listed, billed (Company is Co; spaced initials are the initials)', async (company_name, fixture, listed) => {
    reply(fixture);
    const r = await settle({ company_name, state: "TX" });
    expect(r.output).toMatchObject({ found: false, company_name });
    expect(r.output!.alternatives).toEqual(listed);
    expect(billed(r)).toBe(true);
  });

  it.each([
    ["Acme Roofing Holdings LLC", "found"],
    ["Acme Roofing Supply", "found"],
    ["Ford Motor", "fordMotorCompany"],
  ] as const)('control: "%s" against %s is still found:false', async (company_name, fixture) => {
    reply(fixture);
    expect((await settle({ company_name, state: "TX" })).output).toMatchObject({ found: false });
  });
});

describe("third review 2026-12-22: the minimum budget covers the first hold and one poll (findings 3 and 5)", () => {
  const inScope = <T>(deadlineMs: number, run: () => Promise<T>) =>
    withCallCost(async () => {
      setCostDeadline(deadlineMs);
      return run();
    }, 1.08);

  it("the shipped floor is 40 s: Cobalt's ~20 s first hold + one 15 s poll interval + the poll's own request", () => {
    Object.assign(timing, timingDefaults);
    expect(timing.minBudgetMs).toBe(40_000);
    expect(timing.minBudgetMs).toBeGreaterThanOrEqual(20_000 + timing.pollIntervalMs + timing.minPollMs);
    expect(timing.minBudgetMs).toBeLessThan(timing.maxBudgetMs);
  });

  it("timeout_seconds 34 is refused before a slot or a request, unbilled, saying the minimum and what was left", async () => {
    Object.assign(timing, timingDefaults);
    const r = await inScope(34_000, () => settle());
    const error = r.error as { message?: string; details?: { field?: string; fix?: string } } | null;
    expect(String(error?.message)).toMatch(/^'timeout_seconds' must be at least 40 for this lookup, and this call had 3[34] seconds left/);
    expect(outcomeFromError(r.error)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
    expect(error?.details?.field).toBe("timeout_seconds");
    expect(error?.details?.fix).toMatch(/^Send 'timeout_seconds' between 40 and 60 \(on POST \/v1\/do\/batch it is per item/);
    expect(state.statements).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("timeout_seconds equal to the minimum, read a few ms later, is not refused (finding 5)", async () => {
    Object.assign(timing, timingDefaults, { minBudgetMs: 40_000, maxPolls: 0 });
    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      const r = await withCallCost(async () => {
        setCostDeadline(40_000);
        clock += 7; // the route set the deadline; the executor reads it a little later
        return settle();
      }, 1.08);
      expect(r.output).toMatchObject({ found: true });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      now.mockRestore();
    }
  });
});

describe("third review 2026-12-22: on x402 the budget is per call, not per attempt (finding 4)", () => {
  const cap = { slug: SLUG, capabilityType: "live" };
  /** What the x402 gateway does for this tool: one deadline, then the rail's retry. */
  const asX402 = async () => {
    const { x402CallBudgetMs } = await import("../lib/do/timeout.js");
    return withCallCost(async () => {
      setCostDeadline(x402CallBudgetMs(SLUG)!);
      return executeWithTransientRetry(exec, INPUT, cap).then(
        (r) => ({ ok: true as const, output: r.output, error: null }),
        (error: unknown) => ({ ok: false as const, output: null, error }),
      );
    }, 1.08);
  };

  it("the gateway sets the tool's one deadline before the retry (source order)", async () => {
    const { readFileSync } = await import("node:fs");
    const src = readFileSync(new URL("../routes/x402-gateway-v2.ts", import.meta.url), "utf8");
    const budget = src.indexOf("x402CallBudgetMs(cap.slug)");
    const set = src.indexOf("setCostDeadline(callBudgetMs)");
    const retry = src.indexOf("await executeWithTransientRetry(async input");
    expect(budget).toBeGreaterThan(-1);
    expect(set).toBeGreaterThan(budget);
    expect(retry).toBeGreaterThan(set);
    const { x402CallBudgetMs } = await import("../lib/do/timeout.js");
    expect(x402CallBudgetMs(SLUG)).toBe(55_000);
    expect(x402CallBudgetMs("email-validate")).toBeNull();
  });

  it("a 429 after 20 s leaves the retry 35 s, under the floor: refused, one request, slot given back, unbilled", async () => {
    Object.assign(timing, timingDefaults, { maxPolls: 0 });
    let clock = Date.now();
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    try {
      fetchMock.mockImplementation(async () => {
        clock += 20_000;
        return cobaltResponse("throttle");
      });
      const r = await asX402();
      expect(r.ok).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(outcomeFromError(r.error).billable).toBe(false);
      expect(used()).toBe(0);
    } finally {
      now.mockRestore();
    }
  });

  it("a 429 after 2 s: the retry runs on what is left, so the call ends within 55 s of the first attempt", async () => {
    Object.assign(timing, timingDefaults, { maxPolls: 0 });
    const mod = await import("./us-company-data-cobalt.js");
    let clock = Date.now();
    const start = clock;
    const now = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const seen: number[] = [];
    try {
      fetchMock.mockImplementationOnce(async () => {
        clock += 2_000;
        return cobaltResponse("throttle");
      });
      fetchMock.mockImplementationOnce(async () => {
        seen.push(mod.cobaltBudgetMs());
        return cobaltResponse("found");
      });
      const r = await asX402();
      expect(r.output).toMatchObject({ found: true });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(seen[0]).toBeLessThanOrEqual(55_000 - 2_000);
      expect(clock - start + seen[0]).toBeLessThanOrEqual(55_000);
      expect(used()).toBe(1);
    } finally {
      now.mockRestore();
    }
  });
});
