import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { createNominatimThrottle, resetNominatimThrottleForTest } from "./address-validate.js";
import { clearGeocodeCacheForTest, GEOCODE_CACHE_TTL_MS } from "./address-geocode.js";
import { isRefusalMessage } from "../lib/capability-refusal.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";

// 2026-11-23: a paying buyer sent address-geocode calls concurrently. The old
// throttle let them all through at once and Nominatim refused every call for
// 16 minutes. These tests fail against that throttle.

beforeEach(() => {
  clearGeocodeCacheForTest();
  resetNominatimThrottleForTest();
});

afterEach(() => {
  clearGeocodeCacheForTest();
  resetNominatimThrottleForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Nominatim throttle", () => {
  it("spaces concurrent address-geocode calls at least 1.1 s apart", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "performance"] });
    const sentAt: number[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        sentAt.push(performance.now());
        return new Response(JSON.stringify([]), { status: 200 });
      }),
    );
    const geocode = getDirectExecutor("address-geocode")!;
    const calls = [0, 1, 2, 3].map((i) => geocode({ address: `Street ${i}, Stockholm` }));
    await vi.advanceTimersByTimeAsync(4_000);
    await Promise.all(calls);

    expect(sentAt).toHaveLength(4);
    for (let i = 1; i < sentAt.length; i++) {
      expect(sentAt[i] - sentAt[i - 1]).toBeGreaterThanOrEqual(1100);
    }
  });

  it("refuses at once, reserving nothing, when the queue is longer than the cap", async () => {
    let t = 0;
    const throttle = createNominatimThrottle(1000, 2500, () => t);
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const ok = [throttle(), throttle(), throttle(), throttle()]; // slots 0, 1000, 2000 ... 3000 is over the cap
    const refused = await ok[3].catch((e: Error) => e);
    expect((refused as Error).message).toMatch(/retry in 3 seconds/);
    // Unbilled and invisible to the breaker and the quality floor: the source is healthy.
    expect(isRefusalMessage((refused as Error).message)).toBe(true);
    expect(isUserInputError((refused as Error).message)).toBe(true);
    expect(classifyTransactionFailure((refused as Error).message)).toBe("caller_input");
    await vi.advanceTimersByTimeAsync(3000);
    await Promise.all(ok.slice(0, 3));
    // The refused caller reserved nothing: the next free slot is still 3000.
    t = 3000;
    await expect(throttle()).resolves.toBeUndefined();
  });

  it("caches identical normalized address-geocode lookups with original fetched_at and expires after TTL", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "performance"] });
    vi.setSystemTime(new Date("2026-12-18T12:00:00.000Z"));
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify([{
          lat: "59.3293",
          lon: "18.0686",
          display_name: "Stockholm, Sweden",
          type: "city",
          boundingbox: ["59.2", "59.4", "17.9", "18.2"],
        }]),
        { status: 200 },
      ),
    );
    vi.stubGlobal("fetch", fetchMock);

    const geocode = getDirectExecutor("address-geocode")!;
    const first = await geocode({ address: "  Stockholm,   Sweden " });
    const firstFetchedAt = first.provenance.fetched_at;

    // Advance 5 minutes: cache hit must preserve original fetched_at and skip Nominatim.
    await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
    const second = await geocode({ address: "stockholm, sweden" });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second.output.latitude).toBeCloseTo(59.3293, 4);
    expect(second.output.input_address).toBe("stockholm, sweden");
    expect(second.provenance.fetched_at).toBe(firstFetchedAt);
    // Mutating returned nested bounding_box must not poison the cached entry.
    (second.output.bounding_box as { south: number }).south = 0;
    const third = await geocode({ address: "stockholm, sweden" });
    expect((third.output.bounding_box as { south: number }).south).toBeCloseTo(59.2, 4);

    // Advance past TTL: cache must expire and re-fetch from Nominatim.
    await vi.advanceTimersByTimeAsync(GEOCODE_CACHE_TTL_MS + 1000);
    const afterExpiry = await geocode({ address: "stockholm, sweden" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(afterExpiry.provenance.fetched_at).not.toBe(firstFetchedAt);
  });

  it("does not cache empty (not-found) Nominatim responses", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "performance"] });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify([]), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);

    const geocode = getDirectExecutor("address-geocode")!;
    const p1 = geocode({ address: "Nowhere Atlas 99999" });
    await vi.advanceTimersByTimeAsync(2_000);
    const r1 = await p1;
    expect(r1.output.found).toBe(false);

    const p2 = geocode({ address: "Nowhere Atlas 99999" });
    await vi.advanceTimersByTimeAsync(2_000);
    await p2;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
