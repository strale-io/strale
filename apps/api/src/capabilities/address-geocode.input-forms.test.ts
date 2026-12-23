/** Failed-calls layer 1: address-geocode input shapes. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { addressFromInput, clearGeocodeCacheForTest } from "./address-geocode.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";

const HIT = { lat: 59.33, lon: 18.06, formatted: "Drottninggatan, Stockholm", result_type: "street", rank: { confidence: 0.9 } };
const fetchMock = vi.fn();
const run = (input: Record<string, unknown>) => getDirectExecutor("address-geocode")!(input);
const asked = () => fetchMock.mock.calls.map((c) => new URL(String(c[0])).searchParams.get("text"));
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const savedKey = process.env.GEOAPIFY_API_KEY;
beforeEach(() => {
  clearGeocodeCacheForTest();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  process.env.GEOAPIFY_API_KEY = "test-geoapify-key";
});
afterEach(() => {
  vi.unstubAllGlobals();
  if (savedKey === undefined) delete process.env.GEOAPIFY_API_KEY;
  else process.env.GEOAPIFY_API_KEY = savedKey;
});

describe("address-geocode input shapes", () => {
  it.each([
    [{ query: "Drottninggatan 1, Stockholm" }, "Drottninggatan 1, Stockholm"],
    [{ location: "Stockholm" }, "Stockholm"],
    [{ address: "", q: "Stockholm" }, "Stockholm"],
    [{ street: "Drottninggatan 1", postal_code: "111 51", city: "Stockholm", country: "Sweden" }, "Drottninggatan 1, 111 51, Stockholm, Sweden"],
    [{ address: 12345, city: "Oslo" }, "Oslo"],
  ])("%j is read as %s", async (input, expected) => {
    expect(addressFromInput(input)).toBe(expected);
    fetchMock.mockResolvedValue(json({ results: [HIT] }));
    await run(input);
    expect(asked()[0]).toBe(expected);
  });

  it("an empty request is a refusal naming the field, not an error of ours", async () => {
    const err = await run({}).then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as Error);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
