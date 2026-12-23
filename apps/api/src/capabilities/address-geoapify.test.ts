/**
 * address-geocode and address-validate on Geoapify (DQ-49).
 *
 * The public Nominatim instance's usage policy forbids reselling its results,
 * so both tools run on Geoapify only; the Nominatim path was removed on
 * 2026-12-22, once GEOAPIFY_API_KEY was set in Railway. Without the key both
 * tools refuse, unbilled, before any request. No network: fetch is a stub
 * that answers with recorded-shape Geoapify bodies (format=json, as
 * documented at https://apidocs.geoapify.com/docs/geocoding/forward-geocoding/).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import "./address-validate.js";
import { clearGeocodeCacheForTest, GEOCODE_CACHE_TTL_MS, geocodeCacheKey, seedGeocodeCacheForTest } from "./address-geocode.js";
import { GEOAPIFY_ATTRIBUTION, GEOAPIFY_KEY_MISSING_MESSAGE } from "./lib/geoapify.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";

const TEST_KEY = "test-geoapify-key";

/** A Geoapify result for the manifest's known_answer input, trimmed to the fields Geoapify returns for it. */
const EIFFEL = {
  datasource: { sourcename: "openstreetmap", attribution: "© OpenStreetMap contributors", license: "Open Database License" },
  name: "Eiffel Tower",
  country: "France",
  country_code: "fr",
  state: "Ile-de-France",
  city: "Paris",
  postcode: "75007",
  street: "Avenue Gustave Eiffel",
  housenumber: "5",
  lon: 2.2944813,
  lat: 48.8582603,
  formatted: "Eiffel Tower, 5 Avenue Gustave Eiffel, 75007 Paris, France",
  result_type: "amenity",
  rank: { importance: 0.73, popularity: 9.99, confidence: 1, confidence_city_level: 1, match_type: "full_match" },
  place_id: "51abc",
  bbox: { lon1: 2.2933084, lat1: 48.8574753, lon2: 2.2956897, lat2: 48.8590465 },
};

const DOWNING = {
  country: "United Kingdom",
  country_code: "gb",
  state: "England",
  city: "London",
  postcode: "SW1A 2AA",
  street: "Downing Street",
  housenumber: "10",
  lon: -0.1276965,
  lat: 51.5034878,
  formatted: "10 Downing Street, London, SW1A 2AA, United Kingdom",
  result_type: "building",
  rank: { importance: 0.55, popularity: 9.4, confidence: 0.95, confidence_street_level: 1, match_type: "full_match" },
};

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fetchMock = vi.fn();
const geocode = (input: Record<string, unknown>) => getDirectExecutor("address-geocode")!(input);
const validate = (input: Record<string, unknown>) => getDirectExecutor("address-validate")!(input);
const requested = () => fetchMock.mock.calls.map((c) => new URL(String(c[0])));

async function failure(p: Promise<unknown>): Promise<Error & { retryable?: boolean }> {
  return p.then(
    (r) => { throw new Error(`expected a throw, got a billable answer: ${JSON.stringify(r)}`); },
    (e: unknown) => e as Error & { retryable?: boolean },
  );
}

const saved = process.env.GEOAPIFY_API_KEY;
beforeEach(() => {
  clearGeocodeCacheForTest();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  process.env.GEOAPIFY_API_KEY = TEST_KEY;
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  if (saved === undefined) delete process.env.GEOAPIFY_API_KEY;
  else process.env.GEOAPIFY_API_KEY = saved;
});

describe("with GEOAPIFY_API_KEY set", () => {
  it("address-geocode calls Geoapify once and maps onto the existing output shape", async () => {
    fetchMock.mockResolvedValue(json({ results: [EIFFEL], query: { text: "Eiffel Tower, Paris" } }));
    const r = await geocode({ address: "Eiffel Tower, Paris" });

    const [url] = requested();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(`${url.origin}${url.pathname}`).toBe("https://api-eu.geoapify.com/v1/geocode/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({ text: "Eiffel Tower, Paris", format: "json", limit: "1", apiKey: TEST_KEY });
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal).toBeInstanceOf(AbortSignal);

    expect(r.output).toEqual({
      latitude: 48.8582603,
      longitude: 2.2944813,
      display_name: "Eiffel Tower, 5 Avenue Gustave Eiffel, 75007 Paris, France",
      bounding_box: { south: 48.8574753, north: 48.8590465, west: 2.2933084, east: 2.2956897 },
      place_type: "amenity",
      importance_score: 0.73,
      found: true,
      confidence: 1,
      attribution: GEOAPIFY_ATTRIBUTION,
      input_address: "Eiffel Tower, Paris",
    });
    expect(r.provenance).toMatchObject({ source: "geoapify" });
  });

  it("address-geocode flags a coarser Geoapify match as relaxed, and answers found:false on no results", async () => {
    fetchMock.mockResolvedValueOnce(json({ results: [{ ...EIFFEL, result_type: "street", rank: { confidence: 0.6, match_type: "match_by_street" } }] }));
    const relaxed = await geocode({ address: "Flat 4, Avenue Gustave Eiffel 5, Paris" });
    expect(relaxed.output).toMatchObject({ found: true, match_relaxed: true, confidence: 0.6 });

    fetchMock.mockResolvedValueOnce(json({ results: [] }));
    const none = await geocode({ address: "Nowhere at all" });
    expect(none.output).toEqual({
      latitude: null, longitude: null, display_name: null, bounding_box: null, place_type: null,
      importance_score: null, input_address: "Nowhere at all", found: false, attribution: GEOAPIFY_ATTRIBUTION,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("address-validate maps Geoapify onto the existing output shape, with rank.confidence and the country filter", async () => {
    fetchMock.mockResolvedValue(json({ results: [DOWNING] }));
    const r = await validate({ address: "10 Downing Street, London, UK", country_code: "GB" });

    const [url] = requested();
    expect(url.hostname).toBe("api-eu.geoapify.com");
    expect(url.searchParams.get("filter")).toBe("countrycode:gb");
    expect(url.searchParams.get("text")).toBe("10 Downing Street, London, UK");
    expect(r.output).toEqual({
      valid: true,
      confidence: 0.95,
      formatted_address: "10 Downing Street, London, SW1A 2AA, United Kingdom",
      components: {
        street: "Downing Street",
        house_number: "10",
        city: "London",
        state: "England",
        postal_code: "SW1A 2AA",
        country: "United Kingdom",
        country_code: "GB",
      },
      latitude: 51.5034878,
      longitude: -0.1276965,
      match_type: "exact",
      input_address: "10 Downing Street, London, UK",
      attribution: GEOAPIFY_ATTRIBUTION,
    });
    expect(r.provenance).toMatchObject({ source: "geoapify" });
  });

  it("both tools carry Geoapify's and OpenStreetMap's attribution", async () => {
    expect(GEOAPIFY_ATTRIBUTION).toContain("Powered by Geoapify (https://www.geoapify.com/)");
    expect(GEOAPIFY_ATTRIBUTION).toContain("© OpenStreetMap contributors");
    fetchMock.mockImplementation(async () => json({ results: [DOWNING] }));
    expect((await geocode({ address: "10 Downing Street" })).output).toMatchObject({ attribution: GEOAPIFY_ATTRIBUTION });
    expect((await validate({ address: "10 Downing Street" })).output).toMatchObject({ attribution: GEOAPIFY_ATTRIBUTION });
  });

  it.each([401, 403])("HTTP %i (bad or exhausted key) is an unbilled upstream failure, not retried, and leaks no key", async (code) => {
    for (const run of [geocode, validate]) {
      fetchMock.mockResolvedValueOnce(json({ statusCode: code, error: "Unauthorized" }, code));
      const err = await failure(run({ address: "10 Downing Street, London" }));
      expect(err.name).toBe("UpstreamUnavailableError");
      expect(err.retryable).toBe(false);
      expect(err.message).not.toContain(TEST_KEY);
      expect(outcomeFromError(err)).toMatchObject({ billable: false });
    }
  });

  it("HTTP 429 is an unbilled, retryable upstream failure", async () => {
    for (const run of [geocode, validate]) {
      fetchMock.mockResolvedValueOnce(json({ statusCode: 429, message: "Too Many Requests" }, 429));
      const err = await failure(run({ address: "10 Downing Street, London" }));
      expect(err.name).toBe("UpstreamUnavailableError");
      expect(err.retryable).toBe(true);
      expect(outcomeFromError(err)).toMatchObject({ billable: false, failure_class: "provider_unavailable" });
    }
  });

  it.each([500, 502, 503])("HTTP %i is an unbilled, retryable upstream failure", async (code) => {
    for (const run of [geocode, validate]) {
      fetchMock.mockResolvedValueOnce(json({ statusCode: code, error: "Server Error" }, code));
      const err = await failure(run({ address: "10 Downing Street, London" }));
      expect(err.name).toBe("UpstreamUnavailableError");
      expect(err.retryable).toBe(true);
      expect(err.message).not.toContain(TEST_KEY);
      expect(outcomeFromError(err)).toMatchObject({ billable: false });
    }
  });

  it.each([
    ["a timeout", () => new DOMException("The operation was aborted due to timeout", "TimeoutError")],
    ["an abort", () => new DOMException("This operation was aborted", "AbortError")],
    ["a network error", () => new TypeError("fetch failed")],
  ])("%s is an unbilled, retryable upstream failure", async (_label, makeError) => {
    for (const run of [geocode, validate]) {
      fetchMock.mockRejectedValueOnce(makeError());
      const err = await failure(run({ address: "10 Downing Street, London" }));
      expect(err.name).toBe("UpstreamUnavailableError");
      expect(err.retryable).toBe(true);
      expect(err.message).not.toContain(TEST_KEY);
      expect(outcomeFromError(err)).toMatchObject({ billable: false });
    }
  });

  it.each([
    ["building", "house"],
    ["street", "road"],
    ["city", "city"],
    ["postcode", "postcode"],
    ["suburb", "suburb"],
    ["country", "country"],
    ["amenity", "amenity"],
    ["district", "district"],
  ])("address-geocode reports Geoapify result_type %s as place_type %s, Nominatim's vocabulary", async (resultType, placeType) => {
    fetchMock.mockResolvedValueOnce(json({ results: [{ ...EIFFEL, result_type: resultType }] }));
    expect((await geocode({ address: `Eiffel Tower ${resultType}` })).output).toMatchObject({ place_type: placeType });
  });

  it("address-geocode reports a missing result_type as place_type null", async () => {
    const { result_type: _omit, ...noType } = EIFFEL;
    fetchMock.mockResolvedValueOnce(json({ results: [noType] }));
    expect((await geocode({ address: "Eiffel Tower" })).output).toMatchObject({ place_type: null });
  });

  it.each([
    ["gb,ie", "countrycode:gb,ie"],
    ["GB, IE", "countrycode:gb,ie"],
    ["gb,", "countrycode:gb"],
    [" se ", "countrycode:se"],
  ])("address-validate passes country_code %j to Geoapify as %s", async (countryCode, filter) => {
    fetchMock.mockResolvedValueOnce(json({ results: [DOWNING] }));
    await validate({ address: "10 Downing Street, London", country_code: countryCode });
    expect(requested()[0].searchParams.get("filter")).toBe(filter);
  });

  it("address-validate accepts an address of exactly 500 characters on Geoapify", async () => {
    fetchMock.mockResolvedValueOnce(json({ results: [DOWNING] }));
    const address = "10 Downing Street, London ".padEnd(500, "x");
    expect((await validate({ address })).output).toMatchObject({ input_address: address });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("a body without results, or a match without coordinates, is an upstream failure, not found:false", async () => {
    fetchMock.mockResolvedValueOnce(json({ features: [] }));
    expect((await failure(geocode({ address: "10 Downing Street" }))).name).toBe("UpstreamUnavailableError");
    fetchMock.mockResolvedValueOnce(json({ results: [{ formatted: "x" }] }));
    expect((await failure(validate({ address: "10 Downing Street" }))).name).toBe("UpstreamUnavailableError");
  });

  it.each([
    ["address-geocode", {}],
    ["address-geocode", { address: "a" }],
    ["address-validate", {}],
    ["address-validate", { address: "   " }],
    ["address-validate", { address: "x" }],
    ["address-validate", { address: "10 Downing Street", country_code: "United Kingdom" }],
    ["address-validate", { address: "10 Downing Street", country_code: "gb,ireland" }],
    ["address-validate", { address: "10 Downing Street", country_code: "," }],
    ["address-validate", { address: "x".repeat(501) }],
  ])("%s refuses %j before any fetch", async (slug, input) => {
    const err = await failure(getDirectExecutor(slug)!(input));
    expect(classifyTransactionFailure(err.message)).toBe("caller_input");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("the address-geocode cache", () => {
  it("serves an identical normalized lookup with its original fetched_at, and expires after the TTL", async () => {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout"] });
    vi.setSystemTime(new Date("2026-12-22T12:00:00.000Z"));
    fetchMock.mockImplementation(async () => json({ results: [EIFFEL] }));

    const first = await geocode({ address: "  Eiffel Tower,   Paris " });
    vi.setSystemTime(new Date("2026-12-22T12:05:00.000Z"));
    const second = await geocode({ address: "eiffel tower, paris" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second.output).toMatchObject({ latitude: 48.8582603, input_address: "eiffel tower, paris", attribution: GEOAPIFY_ATTRIBUTION });
    expect(second.provenance).toEqual(first.provenance);

    // Mutating a returned bounding_box must not poison the cached entry.
    (second.output.bounding_box as { south: number }).south = 0;
    expect((await geocode({ address: "eiffel tower, paris" })).output.bounding_box).toMatchObject({ south: 48.8574753 });

    vi.setSystemTime(new Date(Date.parse("2026-12-22T12:05:00.000Z") + GEOCODE_CACHE_TTL_MS + 1000));
    const afterExpiry = await geocode({ address: "eiffel tower, paris" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(afterExpiry.provenance.fetched_at).not.toBe(first.provenance.fetched_at);
  });

  it("does not cache a found:false answer", async () => {
    fetchMock.mockImplementation(async () => json({ results: [] }));
    expect((await geocode({ address: "Nowhere Atlas 99999" })).output).toMatchObject({ found: false });
    await geocode({ address: "Nowhere Atlas 99999" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("never serves a cached answer whose source is Nominatim, under either key it could sit at", async () => {
    const nominatimEntry = {
      output: {
        latitude: 1, longitude: 2, display_name: "From Nominatim", bounding_box: null,
        place_type: "house", importance_score: 0.5, found: true as const,
      },
      fetchedAt: "2026-12-21T10:00:00.000Z",
      source: "openstreetmap-nominatim",
    };
    // The key the Geoapify path reads, and the bare key the Nominatim path wrote.
    seedGeocodeCacheForTest(geocodeCacheKey("10 Downing Street, London"), nominatimEntry);
    seedGeocodeCacheForTest("10 downing street, london", nominatimEntry);
    fetchMock.mockResolvedValue(json({ results: [DOWNING] }));

    const r = await geocode({ address: "10 Downing Street, London" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(requested()[0].hostname).toBe("api-eu.geoapify.com");
    expect(r.provenance).toMatchObject({ source: "geoapify" });
    expect(r.output).toMatchObject({ display_name: "10 Downing Street, London, SW1A 2AA, United Kingdom", attribution: GEOAPIFY_ATTRIBUTION });

    // The Geoapify answer replaced the entry, so the next call is a Geoapify hit.
    expect((await geocode({ address: "10 Downing Street, London" })).provenance).toMatchObject({ source: "geoapify" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("with GEOAPIFY_API_KEY unset", () => {
  it.each([
    ["undefined", undefined],
    ["empty", ""],
    ["blank", "   "],
  ])("both tools refuse, unbilled and as our configuration fault, before any fetch (key %s)", async (_label, value) => {
    if (value === undefined) delete process.env.GEOAPIFY_API_KEY;
    else process.env.GEOAPIFY_API_KEY = value;
    fetchMock.mockResolvedValue(json({ results: [DOWNING] }));
    for (const run of [geocode, validate]) {
      const err = await failure(run({ address: "10 Downing Street, London" }));
      expect(err.message).toBe(GEOAPIFY_KEY_MISSING_MESSAGE);
      expect(classifyTransactionFailure(err.message)).toBe("config");
      expect(outcomeFromError(err)).toMatchObject({ billable: false });
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("a cached Geoapify answer is not served while the key is unset", async () => {
    fetchMock.mockResolvedValue(json({ results: [DOWNING] }));
    await geocode({ address: "10 Downing Street, London" });
    delete process.env.GEOAPIFY_API_KEY;
    expect((await failure(geocode({ address: "10 Downing Street, London" }))).message).toBe(GEOAPIFY_KEY_MISSING_MESSAGE);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("no request reaches the public Nominatim instance", async () => {
    delete process.env.GEOAPIFY_API_KEY;
    await failure(geocode({ address: "a, b" }));
    await failure(validate({ address: "10 Downing Street" }));
    process.env.GEOAPIFY_API_KEY = TEST_KEY;
    fetchMock.mockImplementation(async () => json({ results: [] }));
    await geocode({ address: "Flat 4, Drottninggatan 1, Stockholm" });
    await validate({ address: "Flat 4, Drottninggatan 1, Stockholm" });
    expect(requested().map((u) => u.hostname)).toEqual(["api-eu.geoapify.com", "api-eu.geoapify.com"]);
  });
});
