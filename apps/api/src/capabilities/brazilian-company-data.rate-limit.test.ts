/**
 * Failed-calls round 3 (DEC-20261220-B layer 1): ReceitaWS's HTTP 429.
 *
 * A 429 is Strale's own share of ReceitaWS's per-address allowance running
 * out. It must be unbilled, not counted against brazilian-company-data, and
 * the calls behind it must not be sent into the same refusal. A short
 * Retry-After is honoured by the rail's one retry.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import * as receitaws from "./brazilian-company-data.js";
import { outcomeFromError, shouldCountAgainstCapability } from "../lib/execution-outcome.js";
import { retryAfterOf, withRetry } from "../lib/retry.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

// Optional so the same file runs against the pre-fix executor (fail-before check).
const resetReceitawsCooldownForTests = () =>
  (receitaws as { resetReceitawsCooldownForTests?: () => void }).resetReceitawsCooldownForTests?.();

const fetchMock = vi.fn();
const CNPJ = "11222333000181";

const ok = () =>
  new Response(JSON.stringify({ status: "OK", nome: "EMPRESA TESTE LTDA", cnpj: "11.222.333/0001-81", situacao: "ATIVA" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
const tooMany = (retryAfter?: string) =>
  new Response("Too many requests", { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} });

const run = () => getDirectExecutor("brazilian-company-data")!({ cnpj: CNPJ });
const failure = () => run().then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as Error);

beforeEach(() => {
  resetReceitawsCooldownForTests();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("brazilian-company-data: ReceitaWS answers HTTP 429", () => {
  it("is an unbilled upstream-unavailable failure that does not count against the tool", async () => {
    fetchMock.mockResolvedValueOnce(tooMany());
    const err = await failure();
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    const outcome = outcomeFromError(err);
    expect(outcome.billable).toBe(false);
    expect(outcome.failure_class).toBe("provider_unavailable");
    expect(outcome.fault).toBe("strale");
    expect(outcome.counts_against_capability).toBe(false);
    expect(shouldCountAgainstCapability(err)).toBe(false);
    expect(err.message).toMatch(/^Upstream unavailable: ReceitaWS: /);
    expect(err.message).not.toMatch(/not found|invalid|missing|required/i);
  });

  it("does not send the next calls while ReceitaWS's wait runs, then sends again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
    fetchMock.mockResolvedValueOnce(tooMany());
    await failure();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Inside the default 20-second wait: refused without a request.
    vi.setSystemTime(new Date("2026-12-22T10:00:05Z"));
    const held = await failure();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(held).toBeInstanceOf(UpstreamUnavailableError);
    expect((held as UpstreamUnavailableError).ownBudget).toBe(true);
    expect(held.message).toMatch(/not sent; retry in 15 seconds/);
    expect(outcomeFromError(held).counts_against_capability).toBe(false);
    expect(outcomeFromError(held).billable).toBe(false);

    // After it: sent, and answered.
    vi.setSystemTime(new Date("2026-12-22T10:00:21Z"));
    fetchMock.mockResolvedValueOnce(ok());
    const result = await run();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((result.output as Record<string, unknown>).company_name).toBe("EMPRESA TESTE LTDA");
  });

  it("holds calls for as long as Retry-After says, capped at two minutes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
    fetchMock.mockResolvedValueOnce(tooMany("60"));
    const err = await failure();
    // Longer than the rail will wait inside one call: not retried.
    expect((err as UpstreamUnavailableError).retryable).toBe(false);
    vi.setSystemTime(new Date("2026-12-22T10:00:59Z"));
    await failure();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date("2026-12-22T10:01:01Z"));
    fetchMock.mockResolvedValueOnce(ok());
    await run();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("a short Retry-After is honoured by the rail's one retry, which then succeeds", async () => {
    fetchMock.mockResolvedValueOnce(tooMany("1")).mockResolvedValueOnce(ok());
    const first = await failure();
    expect((first as UpstreamUnavailableError).retryable).toBe(true);
    expect(retryAfterOf(first)).toBe("1");

    resetReceitawsCooldownForTests();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(tooMany("1")).mockResolvedValueOnce(ok());
    const started = Date.now();
    const result = await withRetry(run, { slug: "brazilian-company-data" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(950);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((result.output as Record<string, unknown>).company_name).toBe("EMPRESA TESTE LTDA");
  });

  it("a 200 answer is unchanged", async () => {
    fetchMock.mockResolvedValueOnce(ok());
    const result = await run();
    expect((result.output as Record<string, unknown>).status).toBe("ATIVA");
  });
});
