/** Failed-calls layer 1: address-geocode input shapes and the looser retry. */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./address-validate.js", () => ({ nominatimThrottle: async () => {} }));

import { getDirectExecutor } from "./index.js";
import { addressFromInput, clearGeocodeCacheForTest, relaxedQueries } from "./address-geocode.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";

const HIT = [{ lat: "59.33", lon: "18.06", display_name: "Drottninggatan, Stockholm", boundingbox: ["1", "2", "3", "4"], type: "residential", importance: 0.5 }];
const fetchMock = vi.fn();
const run = (input: Record<string, unknown>) => getDirectExecutor("address-geocode")!(input);
const asked = () => fetchMock.mock.calls.map((c) => new URL(String(c[0])).searchParams.get("q"));
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  clearGeocodeCacheForTest();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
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
    fetchMock.mockResolvedValue(json(HIT));
    await run(input);
    expect(asked()[0]).toBe(expected);
  });

  it("an empty request is a refusal naming the field, not an error of ours", async () => {
    const err = await run({}).then(() => { throw new Error("expected a failure"); }, (e: unknown) => e as Error);
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("address-geocode looser retry", () => {
  it("drops leading detail at most twice", () => {
    expect(relaxedQueries("Flat 4, Drottninggatan 1, Stockholm, Sweden")).toEqual([
      "Drottninggatan 1, Stockholm, Sweden",
      "Stockholm, Sweden",
    ]);
    expect(relaxedQueries("Stockholm")).toEqual([]);
    expect(relaxedQueries("Stockholm, Sweden")).toEqual([]);
  });

  it("finds the street when the unit is unknown, and says the match was relaxed", async () => {
    fetchMock.mockResolvedValueOnce(json([])).mockResolvedValueOnce(json(HIT));
    const r = await run({ address: "Flat 4, Drottninggatan 1, Stockholm" });
    expect(asked()).toEqual(["Flat 4, Drottninggatan 1, Stockholm", "Drottninggatan 1, Stockholm"]);
    expect(r.output).toMatchObject({ found: true, match_relaxed: true });
  });

  it("still answers found:false when nothing matches at any level", async () => {
    fetchMock.mockImplementation(async () => json([]));
    const r = await run({ address: "A, B, C, D" });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(r.output).toMatchObject({ found: false });
  });
});
