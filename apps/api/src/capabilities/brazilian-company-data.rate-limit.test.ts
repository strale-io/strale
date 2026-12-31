/**
 * Failed-calls round 3 (DEC-20261220-B layer 1): OpenCNPJ's HTTP 429.
 *
 * A 429 OpenCNPJ returned is unbilled and counts against
 * brazilian-company-data (a lasting block must reach the quality floor). The
 * calls behind it are not sent into the same refusal: those are Strale's own
 * choice, unbilled and not counted. A short Retry-After is honoured by the
 * rail's one retry; an unusable one means the 20-second default.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { resetCnpjCooldownForTests, retryAfterSeconds } from "./brazilian-company-data.js";
import { outcomeFromError, shouldCountAgainstCapability } from "../lib/execution-outcome.js";
import { finalAdvice } from "../lib/failure-advice.js";
import { retryAfterOf, withRetry } from "../lib/retry.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const fetchMock = vi.fn();
const CNPJ = "11222333000181";

const ok = () =>
  new Response(JSON.stringify({ cnpj: CNPJ, razao_social: "EMPRESA TESTE LTDA", situacao_cadastral: "Ativa" }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
const tooMany = (retryAfter?: string) =>
  new Response("Too many requests", { status: 429, headers: retryAfter ? { "retry-after": retryAfter } : {} });

const run = () => getDirectExecutor("brazilian-company-data")!({ cnpj: CNPJ });
const failure = () => run().then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as Error);

beforeEach(() => {
  resetCnpjCooldownForTests();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("brazilian-company-data: OpenCNPJ answers HTTP 429", () => {
  it("is an unbilled provider failure that counts against the tool, so a lasting block reaches the quality floor", async () => {
    fetchMock.mockResolvedValueOnce(tooMany());
    const err = await failure();
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(err.message).toMatch(/retry in 20 seconds/);
    expect(finalAdvice(err)).toBeUndefined();
    const outcome = outcomeFromError(err);
    expect(outcome.billable).toBe(false);
    expect(outcome.failure_class).toBe("provider_unavailable");
    expect((err as UpstreamUnavailableError).ownBudget).toBe(false);
    expect(outcome.fault).toBe("provider");
    expect(outcome.counts_against_capability).toBe(true);
    expect(shouldCountAgainstCapability(err)).toBe(true);
    expect(err.message).toMatch(/^Upstream unavailable: OpenCNPJ: /);
    expect(err.message).not.toMatch(/not found|invalid|missing|required/i);
  });

  it("does not send the next calls while OpenCNPJ's wait runs, then sends again", async () => {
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
    // 15 seconds left, plus up to two seconds of jitter.
    expect(held.message).toMatch(/not sent; retry in 1[5-7] seconds/);
    expect(outcomeFromError(held).fault).toBe("strale");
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

    resetCnpjCooldownForTests();
    fetchMock.mockReset();
    fetchMock.mockResolvedValueOnce(tooMany("1")).mockResolvedValueOnce(ok());
    const started = Date.now();
    const result = await withRetry(run, { slug: "brazilian-company-data" });
    expect(Date.now() - started).toBeGreaterThanOrEqual(950);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((result.output as Record<string, unknown>).company_name).toBe("EMPRESA TESTE LTDA");
  });

  it.each(["-1", "0", "1.5", "  ", "Wed, 21 Oct 2015 07:28:00 GMT"])(
    "an unusable Retry-After (%j) means the 20-second default",
    async (header) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
      expect(retryAfterSeconds(header, Date.now())).toBeNull();
      fetchMock.mockResolvedValueOnce(tooMany(header));
      const err = (await failure()) as UpstreamUnavailableError;
      expect(err.retryable).toBe(false);
      expect(err.message).toMatch(/retry in 20 seconds/);
      vi.setSystemTime(new Date("2026-12-22T10:00:19Z"));
      await failure();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("reads delta-seconds and a future HTTP date", () => {
    const now = Date.parse("2026-12-22T10:00:00Z");
    expect(retryAfterSeconds("7", now)).toBe(7);
    expect(retryAfterSeconds("Tue, 22 Dec 2026 10:00:30 GMT", now)).toBe(30);
    expect(retryAfterSeconds(null, now)).toBeNull();
  });

  it("a 200 answer is unchanged", async () => {
    fetchMock.mockResolvedValueOnce(ok());
    const result = await run();
    expect((result.output as Record<string, unknown>).status).toBe("ATIVA");
  });
});
