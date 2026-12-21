/**
 * us-company-data-cobalt: the monthly hard cap (DEC-20261221-C) is enforced
 * before the request reaches Cobalt, and the key gate refuses every rail
 * while COBALT_API_KEY is unset.
 *
 * Cobalt bills USD 2.00 a lookup; these tests never call it. fetch is a mock
 * and the counter lives in a fake database that applies each statement
 * atomically, as Postgres does, but yields before each one so concurrent
 * calls interleave.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PgDialect } from "drizzle-orm/pg-core";

const state = vi.hoisted(() => ({ counts: new Map<string, number>(), statements: 0 }));
vi.mock("../lib/log.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/log.js")>()),
  logError: vi.fn(),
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
import { outcomeFromError } from "../lib/execution-outcome.js";
import { hasMissingRequiredCredential } from "../lib/dependency-manifest.js";
import { COBALT_MONTHLY_CAP } from "../lib/vendor-monthly-cap.js";

let exec: CapabilityExecutor;
let fetchMock: ReturnType<typeof vi.fn>;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const FOUND = { results: [{ title: "Acme Inc", status: "Active" }] };
const INPUT = { company_name: "Acme Inc", state: "CA" };
const used = () => [...state.counts.values()].reduce((a, b) => a + b, 0);

beforeAll(async () => {
  const index = await import("./index.js");
  await import("./us-company-data-cobalt.js");
  exec = index.getDirectExecutor("us-company-data-cobalt")!;
  expect(exec).toBeTypeOf("function");
});
beforeEach(() => {
  state.counts.clear();
  state.statements = 0;
  fetchMock = vi.fn(async () => json(FOUND));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("COBALT_API_KEY", "test-key-not-real");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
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
    fetchMock.mockImplementationOnce(async () => json({ message: "Forbidden" }, 403));
    await expect(exec(INPUT)).rejects.toThrow(/Cobalt rejected the API key/);
    expect(used()).toBe(0);
  });

  it("a 429 from Cobalt's gateway (unbilled) gives its slot back, unbilled to the caller", async () => {
    fetchMock.mockImplementationOnce(async () => json({ message: "Too Many Requests" }, 429));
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
    await expect(exec({ company_name: "A", state: "CA" })).rejects.toThrow(/at least 2 characters/);
    await expect(exec({ company_name: "Acme Inc" })).rejects.toThrow(/'state' is required/);
    await expect(exec({ state: "CA" })).rejects.toThrow(/is required/);
    expect(state.statements).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("without COBALT_API_KEY refuses before taking a slot or calling Cobalt", async () => {
    vi.stubEnv("COBALT_API_KEY", "");
    await expect(exec(INPUT)).rejects.toThrow(/COBALT_API_KEY is required/);
    expect(state.statements).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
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
