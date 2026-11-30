import { afterEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { createEutilsPacer, resetEutilsPacerForTests } from "./pubmed-search.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

// 2026-11-30: a registered buyer's overlapping pubmed-search calls went over
// NCBI's 3-requests-a-second limit; 13 of 338 calls in 14 days failed on
// HTTP 429, eight as a bare "PubMed summary returned HTTP 429." These tests
// fail against the executor without the pacer and the typed failures.

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// The module-level pacer starts empty in each test.
async function freshPubmed() {
  resetEutilsPacerForTests();
  return getDirectExecutor("pubmed-search")!;
}

function eutilsFetch(sentAt: number[], summaryStatus = 200) {
  return vi.fn(async (url: string | URL) => {
    sentAt.push(performance.now());
    const u = String(url);
    if (u.includes("esearch")) {
      return new Response(JSON.stringify({ esearchresult: { count: "1", idlist: ["1"] } }), { status: 200 });
    }
    if (summaryStatus !== 200) return new Response("Too Many Requests", { status: summaryStatus });
    return new Response(JSON.stringify({ result: { "1": { uid: "1", title: "T" } } }), { status: 200 });
  });
}

describe("pubmed-search pacing", () => {
  it("spaces concurrent calls' E-utilities requests at least 350 ms apart", async () => {
    const pubmed = await freshPubmed();
    vi.useFakeTimers({ toFake: ["setTimeout", "performance"] });
    const sentAt: number[] = [];
    vi.stubGlobal("fetch", eutilsFetch(sentAt));
    const calls = [0, 1, 2].map((i) => pubmed({ query: `crispr ${i}` }));
    await vi.advanceTimersByTimeAsync(5_000);
    await Promise.all(calls);

    expect(sentAt).toHaveLength(6);
    const sorted = [...sentAt].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(350);
    }
  });

  it("does not send a request whose slot is past the cap, and that is Strale's limit, unbilled", async () => {
    let t = 0;
    const pace = createEutilsPacer(1000, 2500, () => t);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const ok = [pace(), pace(), pace()]; // slots 0, 1000, 2000
    const refused = await pace().catch((e: unknown) => e); // slot 3000 > 2500
    expect(refused).toBeInstanceOf(UpstreamUnavailableError);
    const outcome = outcomeFromError(refused);
    expect(outcome.billable).toBe(false);
    expect(outcome.fault).toBe("strale");
    expect(outcome.counts_against_capability).toBe(false);
    expect(outcome.retryable).toBe(false);
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all(ok);
    t = 3000; // the refused request reserved nothing
    await expect(pace()).resolves.toBeUndefined();
  });

  it("a 429 on the summary step is a typed upstream failure, not a bare error", async () => {
    const pubmed = await freshPubmed();
    vi.useFakeTimers({ toFake: ["setTimeout", "performance"] });
    vi.stubGlobal("fetch", eutilsFetch([], 429));
    const call = pubmed({ query: "crispr" }).catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(5_000);
    const err = await call;
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect((err as UpstreamUnavailableError).code).toBe("HTTP 429");
    expect((err as Error).message).toMatch(/^Upstream unavailable: PubMed/);
    const outcome = outcomeFromError(err);
    expect(outcome.billable).toBe(false);
    expect(outcome.retryable).toBe(true);
  });

  it("a 400 is not retried; a 503 is", async () => {
    for (const [status, retryable] of [[400, false], [503, true]] as const) {
      const pubmed = await freshPubmed();
      vi.useFakeTimers({ toFake: ["setTimeout", "performance"] });
      vi.stubGlobal("fetch", eutilsFetch([], status));
      const call = pubmed({ query: "crispr" }).catch((e: unknown) => e);
      await vi.advanceTimersByTimeAsync(5_000);
      const err = (await call) as UpstreamUnavailableError;
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect(err.retryable).toBe(retryable);
      vi.useRealTimers();
    }
  });
});
