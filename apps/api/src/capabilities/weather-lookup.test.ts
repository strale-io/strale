import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { getDirectExecutor } from "./index.js";
import "./weather-lookup.js";
import { clearPlaceCacheForTest, hitMatchesQualifiers } from "./lib/place-resolver.js";
import { clearMetForecastCacheForTest } from "./lib/met-norway.js";

const exec = getDirectExecutor("weather-lookup")!;

// Places by name and region. `geoapify()` below puts them in the shape
// Geoapify documents for format=json; nothing here was recorded live.
const LONDON_GB = { name: "London", latitude: 51.50853, longitude: -0.12574, country_code: "GB", country: "United Kingdom", admin1: "England", admin2: "Greater London" };
const LONDON_CA = { name: "London", latitude: 42.98339, longitude: -81.23304, country_code: "CA", country: "Canada", admin1: "Ontario" };
const LONDON_US = { name: "London", latitude: 39.88645, longitude: -83.44825, country_code: "US", country: "United States", admin1: "Ohio" };
const MANHATTAN_KS = { name: "Manhattan", latitude: 39.18361, longitude: -96.57167, country_code: "US", country: "United States", admin1: "Kansas", admin2: "Riley" };
const MANHATTAN_NY = { name: "Manhattan", latitude: 40.78343, longitude: -73.96625, country_code: "US", country: "United States", admin1: "New York", admin2: "New York County" };
const WASHINGTON_DC = { name: "Washington D.C.", latitude: 38.89511, longitude: -77.03637, country_code: "US", country: "United States", admin1: "District of Columbia", feature_code: "PPLC" };
const WASHINGTON_PA = { name: "Washington", latitude: 40.17396, longitude: -80.24617, country_code: "US", country: "United States", admin1: "Pennsylvania" };
/** Two hourly steps from the current hour: enough for the tool to answer. */
function forecast() {
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000;
  const step = (time: number) => ({
    time: new Date(time).toISOString(),
    data: {
      instant: { details: { air_temperature: 9, relative_humidity: 80, wind_speed: 1, wind_from_direction: 90 } },
      next_1_hours: { summary: { symbol_code: "cloudy" }, details: { precipitation_amount: 0 } },
    },
  });
  return { properties: { timeseries: [step(hour), step(hour + 3_600_000)] } };
}

interface Place { name: string; latitude: number; longitude: number; country_code?: string; country?: string; admin1?: string; admin2?: string; confidence?: number; level?: string }

const geoapify = (p: Place) => ({
  result_type: p.level ?? "city", city: undefined as string | undefined, state: p.admin1, county: p.admin2,
  country: p.country, [p.level ?? "city"]: p.name, country_code: p.country_code?.toLowerCase(), lat: p.latitude, lon: p.longitude,
  timezone: { name: "Europe/London" }, rank: { match_type: "full_match", confidence: p.confidence ?? 1 },
});

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });

const GEO_HOST = "api-eu.geoapify.com";
const MET_HOST = "api.met.no";

/** Routes geocoder calls by the `text` parameter and honours its country filter; every other call gets a forecast. */
function fakeUpstreams(byName: Record<string, Place[]>) {
  return vi.fn(async (url: string | URL) => {
    const u = new URL(String(url));
    if (u.hostname === GEO_HOST) {
      const only = u.searchParams.get("filter")?.replace("countrycode:", "").split(",");
      const hits = (byName[u.searchParams.get("text") ?? ""] ?? []).map(geoapify);
      return json({ results: only ? hits.filter((h) => only.includes(h.country_code ?? "")) : hits });
    }
    return json(forecast());
  });
}

const forecastCall = (m: ReturnType<typeof vi.fn>) =>
  m.mock.calls.map((c) => new URL(String(c[0]))).find((u) => u.hostname === MET_HOST)!;

beforeEach(() => {
  vi.stubEnv("GEOAPIFY_API_KEY", "test-key");
  clearPlaceCacheForTest();
  clearMetForecastCacheForTest();
});
afterEach(() => { vi.unstubAllEnvs(); });

describe("weather-lookup place resolution", () => {
  let fetchMock: ReturnType<typeof fakeUpstreams>;
  afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

  describe("with a geocoder that knows bare names only", () => {
    beforeEach(() => {
      fetchMock = fakeUpstreams({
        London: [LONDON_GB, LONDON_CA, LONDON_US],
        Manhattan: [MANHATTAN_NY, MANHATTAN_KS],
        Ogbomoso: [],
        Georgia: [{ name: "Georgia", latitude: 31.52, longitude: -85.06, country_code: "US", country: "United States", admin1: "Alabama" }],
      });
      vi.stubGlobal("fetch", fetchMock);
    });

    it("resolves 'London, UK' (a paid call that failed in production) to London, England", async () => {
      const r = await exec({ city: "London, UK" });
      expect(r.output.coordinates).toEqual({ latitude: LONDON_GB.latitude, longitude: LONDON_GB.longitude });
      expect(forecastCall(fetchMock).searchParams.get("lat")).toBe("51.5085"); // cut to 4 decimals for MET
      expect(r.output.location).toBe("London, UK");
    });

    it("takes the hit in the region the caller named, not the first hit", async () => {
      const r = await exec({ city: "London, Ontario" });
      expect(r.output.coordinates).toEqual({ latitude: LONDON_CA.latitude, longitude: LONDON_CA.longitude });
    });

    it("matches a region the caller spells longer than the geocoder ('New York City' names 'New York')", async () => {
      const r = await exec({ city: "Manhattan, New York City" });
      expect(r.output.coordinates.latitude).toBe(MANHATTAN_NY.latitude);
    });

    it("drops a postal code from a qualifier ('Ohio 43140')", async () => {
      const r = await exec({ city: "London, Ohio 43140" });
      expect(r.output.coordinates.latitude).toBe(LONDON_US.latitude);
    });

    it("refuses rather than return weather for a namesake elsewhere", async () => {
      await expect(exec({ city: "London, Japan" })).rejects.toThrow(/places named "London" exist, but none in Japan/);
      expect(fetchMock.mock.calls.some((c) => new URL(String(c[0])).hostname === MET_HOST)).toBe(false);
    });

    it("never looks a later part up on its own ('Georgia' out of 'Twiggs County, Georgia, USA' is a town in Alabama)", async () => {
      await expect(exec({ city: "Twiggs County, Georgia, USA" })).rejects.toThrow(/not found/);
      const names = fetchMock.mock.calls.map((c) => new URL(String(c[0])).searchParams.get("text"));
      expect(names).not.toContain("Georgia");
    });

    it("requires every qualifier to match, not just the country", async () => {
      await expect(exec({ city: "London, Ontario, UK" })).rejects.toThrow(/none in Ontario, UK/);
    });

    it("refuses a region given only as a postcode instead of taking the top namesake", async () => {
      await expect(exec({ city: "London, 43140" })).rejects.toThrow(/not found/);
      expect(fetchMock.mock.calls.some((c) => new URL(String(c[0])).hostname === MET_HOST)).toBe(false);
    });

    it("still refuses a place the geocoder does not know", async () => {
      await expect(exec({ city: "Ogbomosho, Nigeria" })).rejects.toThrow(/Location "Ogbomosho, Nigeria" not found\.$/);
    });

    it("bounds the upstream lookups for a string of many commas", async () => {
      await expect(exec({ city: Array.from({ length: 50 }, (_, i) => `x${i}`).join(", ") })).rejects.toThrow(/not found/);
      expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(2);
    });
  });

  it("keeps a direct hit as it was: one geocoder call, first result", async () => {
    fetchMock = fakeUpstreams({ London: [LONDON_GB, LONDON_CA] });
    vi.stubGlobal("fetch", fetchMock);
    const r = await exec({ city: "London" });
    expect(r.output.coordinates.latitude).toBe(LONDON_GB.latitude);
    const geo = fetchMock.mock.calls.filter((c) => new URL(String(c[0])).hostname === GEO_HOST);
    expect(geo).toHaveLength(1);
  });

  it("accepts place as an alias and treats a non-string city as absent", async () => {
    fetchMock = fakeUpstreams({ London: [LONDON_GB] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ place: "London" });
    expect(r.output.coordinates.latitude).toBe(LONDON_GB.latitude);
    await expect(exec({ city: 42 })).rejects.toThrow("'city' (location name) or 'latitude'/'longitude' is required.");
  });

  it("resolves a country qualifier without a comma", async () => {
    const lagosNg = { name: "Lagos", latitude: 6.45407, longitude: 3.39467, country_code: "NG", country: "Nigeria" };
    const lagosPt = { name: "Lagos", latitude: 37.10202, longitude: -8.67422, country_code: "PT", country: "Portugal" };
    fetchMock = fakeUpstreams({ "Lagos Nigeria": [], Lagos: [lagosPt, lagosNg] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Lagos Nigeria" });
    expect(r.output.coordinates).toEqual({ latitude: lagosNg.latitude, longitude: lagosNg.longitude });
  });

  it.each(["Washington DC", "Washington, DC", "Washington D.C."])("resolves the punctuation-tolerant exact name '%s' to Washington, D.C.", async (city) => {
    fetchMock = fakeUpstreams({
      [city]: city === "Washington D.C." ? [WASHINGTON_DC, WASHINGTON_PA] : [],
      Washington: [WASHINGTON_DC, WASHINGTON_PA],
    });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city });
    expect(r.output.coordinates).toEqual({ latitude: WASHINGTON_DC.latitude, longitude: WASHINGTON_DC.longitude });
  });

  it("resolves 'Washington PA' to Pennsylvania", async () => {
    fetchMock = fakeUpstreams({ "Washington PA": [], Washington: [WASHINGTON_DC, WASHINGTON_PA] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Washington PA" });
    expect(r.output.coordinates).toEqual({ latitude: WASHINGTON_PA.latitude, longitude: WASHINGTON_PA.longitude });
  });

  it("keeps the first hit for unqualified 'Washington'", async () => {
    fetchMock = fakeUpstreams({ Washington: [WASHINGTON_DC, WASHINGTON_PA] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Washington" });
    expect(r.output.coordinates).toEqual({ latitude: WASHINGTON_DC.latitude, longitude: WASHINGTON_DC.longitude });
  });

  it("ignores a loose namesake when resolving exact-name 'Sacramento, CA'", async () => {
    const sacramentoValley = { name: "Sacramento Valley", latitude: 43.45, longitude: -80.12, country_code: "CA", country: "Canada", admin1: "Ontario" };
    const sacramentoCa = { name: "Sacramento", latitude: 38.58157, longitude: -121.4944, country_code: "US", country: "United States", admin1: "California" };
    fetchMock = fakeUpstreams({ "Sacramento, CA": [], Sacramento: [sacramentoValley, sacramentoCa] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Sacramento, CA" });
    expect(r.output.coordinates).toEqual({ latitude: sacramentoCa.latitude, longitude: sacramentoCa.longitude });
  });

  it("falls back to a qualified loose-name hit for 'Bombay, IN'", async () => {
    const bombayNy = { name: "Bombay", latitude: 44.94, longitude: -74.59, country_code: "US", country: "United States", admin1: "New York" };
    const bombayNz = { name: "Bombay", latitude: -37.18, longitude: 174.99, country_code: "NZ", country: "New Zealand", admin1: "Auckland" };
    const dharaviIn = { name: "Dharavi", latitude: 19.04, longitude: 72.85, country_code: "IN", country: "India", admin1: "Maharashtra" };
    fetchMock = fakeUpstreams({ "Bombay, IN": [], Bombay: [bombayNy, bombayNz, dharaviIn] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Bombay, IN" });
    expect(r.output.coordinates).toEqual({ latitude: dharaviIn.latitude, longitude: dharaviIn.longitude });
  });

  it("matches a hyphenated geocoder name for 'Winston Salem NC'", async () => {
    const winstonSalem = { name: "Winston-Salem", latitude: 36.1, longitude: -80.24, country_code: "US", country: "United States", admin1: "North Carolina" };
    fetchMock = fakeUpstreams({ "Winston Salem NC": [], "Winston Salem": [winstonSalem], Winston: [] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Winston Salem NC" });
    expect(r.output.coordinates).toEqual({ latitude: winstonSalem.latitude, longitude: winstonSalem.longitude });
  });

  it("takes the qualified Hyderabad even when Pakistan is listed first", async () => {
    const hyderabadPk = { name: "Hyderabad", latitude: 25.39242, longitude: 68.37366, country_code: "PK", country: "Pakistan" };
    const hyderabadIn = { name: "Hyderabad", latitude: 17.38405, longitude: 78.45636, country_code: "IN", country: "India" };
    fetchMock = fakeUpstreams({ "Hyderabad India": [], Hyderabad: [hyderabadPk, hyderabadIn] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Hyderabad India" });
    expect(r.output.coordinates.latitude).toBe(hyderabadIn.latitude);
  });

  it.each(["Richmond CA", "Richmond, CA"])("refuses ambiguous state and country code in '%s'", async (city) => {
    const richmondBc = { name: "Richmond", latitude: 49.17, longitude: -123.14, country_code: "CA", country: "Canada", admin1: "British Columbia" };
    const richmondCa = { name: "Richmond", latitude: 37.94, longitude: -122.35, country_code: "US", country: "United States", admin1: "California" };
    fetchMock = fakeUpstreams({ [city]: [], Richmond: [richmondBc, richmondCa] });
    vi.stubGlobal("fetch", fetchMock);

    await expect(exec({ city })).rejects.toThrow(`Ambiguous location "${city}": "CA" can mean a US state or a country. Write the state or country name in full, or pass latitude and longitude.`);
    expect(forecastCall(fetchMock)).toBeUndefined();
  });

  it("refuses Dublin CA when both Canada and California contain a candidate", async () => {
    const dublinOn = { name: "Dublin", latitude: 43.5, longitude: -81.1, country_code: "CA", country: "Canada", admin1: "Ontario" };
    const dublinCa = { name: "Dublin", latitude: 37.7, longitude: -121.9, country_code: "US", country: "United States", admin1: "California" };
    fetchMock = fakeUpstreams({ "Dublin CA": [], Dublin: [dublinOn, dublinCa] });
    vi.stubGlobal("fetch", fetchMock);

    await expect(exec({ city: "Dublin CA" })).rejects.toThrow(/"CA" can mean a US state or a country/);
  });

  it.each([
    ["Richmond, CA, Canada", "British Columbia"],
    ["Richmond, Canada, CA", "British Columbia"],
    ["Richmond, CA, USA", "California"],
    ["Richmond, USA, CA", "California"],
  ])("lets another qualifier settle a two-letter code in '%s'", async (city, admin1) => {
    const richmondBc = { name: "Richmond", latitude: 49.17, longitude: -123.14, country_code: "CA", country: "Canada", admin1: "British Columbia" };
    const richmondCa = { name: "Richmond", latitude: 37.94, longitude: -122.35, country_code: "US", country: "United States", admin1: "California" };
    fetchMock = fakeUpstreams({ [city]: [], Richmond: [richmondBc, richmondCa] });
    vi.stubGlobal("fetch", fetchMock);

    const want = admin1 === "California" ? richmondCa : richmondBc;
    const r = await exec({ city });
    expect(r.output.coordinates).toEqual({ latitude: want.latitude, longitude: want.longitude });
  });

  it.each(["Austin TX", "Austin, TX"])("resolves a state code in '%s'", async (city) => {
    const austin = { name: "Austin", latitude: 30.27, longitude: -97.74, country_code: "US", country: "United States", admin1: "Texas" };
    fetchMock = fakeUpstreams({ [city]: [], Austin: [austin] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city });
    expect(r.output.coordinates).toEqual({ latitude: austin.latitude, longitude: austin.longitude });
  });

  it.each([
    ["Richmond California", { name: "Richmond", latitude: 37.94, longitude: -122.35, country_code: "US", country: "United States", admin1: "California" }],
    ["Paris FR", { name: "Paris", latitude: 48.85, longitude: 2.35, country_code: "FR", country: "France" }],
    ["Toronto CA", { name: "Toronto", latitude: 43.65, longitude: -79.38, country_code: "CA", country: "Canada", admin1: "Ontario" }],
    ["Sacramento CA", { name: "Sacramento", latitude: 38.58, longitude: -121.49, country_code: "US", country: "United States", admin1: "California" }],
  ])("resolves the sole interpretation of '%s'", async (city, hit) => {
    const name = city.split(" ")[0];
    fetchMock = fakeUpstreams({ [city]: [], [name]: [hit] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city });
    expect(r.output.coordinates).toEqual({ latitude: hit.latitude, longitude: hit.longitude });
  });

  it("does not repeat a lookup when the input differs only by whitespace", async () => {
    const newYork = { name: "New York", latitude: 40.71, longitude: -74.01, country_code: "US", country: "United States", admin1: "New York" };
    fetchMock = fakeUpstreams({ "New  York": [], "New York": [newYork], New: [] });
    vi.stubGlobal("fetch", fetchMock);

    await expect(exec({ city: "New  York" })).rejects.toThrow(/not found/);
    const names = fetchMock.mock.calls
      .map((c) => new URL(String(c[0])))
      .filter((u) => u.hostname === GEO_HOST)
      .map((u) => u.searchParams.get("text"));
    expect(names).not.toContain("New York");
    expect(new Set(names).size).toBe(names.length);
  });

  it("still reads a qualifier when the input has extra spaces ('Austin  TX')", async () => {
    const austin = { name: "Austin", latitude: 30.27, longitude: -97.74, country_code: "US", country: "United States", admin1: "Texas" };
    fetchMock = fakeUpstreams({ "Austin  TX": [], Austin: [austin] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Austin  TX" });
    expect(r.output.coordinates).toEqual({ latitude: austin.latitude, longitude: austin.longitude });
  });

  it("refuses a namesake outside the unpunctuated qualifier without forecasting", async () => {
    const parisFr = { name: "Paris", latitude: 48.85341, longitude: 2.3488, country_code: "FR", country: "France" };
    const parisMountain = { name: "Paris Mountain", latitude: 33.1, longitude: -95.5, country_code: "US", country: "United States", admin1: "Texas" };
    fetchMock = fakeUpstreams({ "Paris Texas": [], Paris: [parisFr, parisMountain] });
    vi.stubGlobal("fetch", fetchMock);

    await expect(exec({ city: "Paris Texas" })).rejects.toThrow(/places named "Paris" exist, but none in Texas/);
    expect(forecastCall(fetchMock)).toBeUndefined();
  });

  it("tries the next split when a longer name lookup returns a fuzzy hit", async () => {
    const charlestonWest = { name: "Charleston", latitude: 37.1, longitude: -78.2, country_code: "US", country: "United States", admin1: "Virginia" };
    const charlestonWv = { name: "Charleston", latitude: 38.34982, longitude: -81.63262, country_code: "US", country: "United States", admin1: "West Virginia" };
    fetchMock = fakeUpstreams({
      "Charleston West Virginia": [],
      "Charleston West": [charlestonWest],
      Charleston: [charlestonWv],
    });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Charleston West Virginia" });
    expect(r.output.coordinates).toEqual({ latitude: charlestonWv.latitude, longitude: charlestonWv.longitude });
  });

  it("resolves a trailing City only when the returned name is exact", async () => {
    const luxembourg = { name: "Luxembourg", latitude: 49.61167, longitude: 6.13, country_code: "LU", country: "Luxembourg" };
    const township = { name: "Springfield Township", latitude: 40.1, longitude: -75.2, country_code: "US", country: "United States" };
    fetchMock = fakeUpstreams({ "Luxembourg City": [], Luxembourg: [luxembourg], "Springfield City": [], Springfield: [township] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "Luxembourg City" });
    expect(r.output.coordinates.latitude).toBe(luxembourg.latitude);
    await expect(exec({ city: "Springfield City" })).rejects.toThrow(/not found/);
  });

  it("keeps a direct Kansas City hit to one geocoder call", async () => {
    const kansasCity = { name: "Kansas City", latitude: 39.09973, longitude: -94.57857, country_code: "US", country: "United States", admin1: "Missouri" };
    fetchMock = fakeUpstreams({ "Kansas City": [kansasCity] });
    vi.stubGlobal("fetch", fetchMock);

    await exec({ city: "Kansas City" });
    const geo = fetchMock.mock.calls.filter((c) => new URL(String(c[0])).hostname === GEO_HOST);
    expect(geo).toHaveLength(1);
  });

  it("bounds the worst-case City and postcode retries without repeating a lookup", async () => {
    fetchMock = fakeUpstreams({});
    vi.stubGlobal("fetch", fetchMock);

    await expect(exec({ city: "a b c d e City 12345" })).rejects.toThrow(/not found/);
    const geo = fetchMock.mock.calls.filter((c) => new URL(String(c[0])).hostname === GEO_HOST);
    expect(geo.length).toBeLessThanOrEqual(5);
    const names = geo.map((call) => new URL(String(call[0])).searchParams.get("text"));
    expect(new Set(names).size).toBe(names.length);
  });

  it("skips blank location aliases when choosing a place name", async () => {
    fetchMock = fakeUpstreams({ London: [LONDON_GB] });
    vi.stubGlobal("fetch", fetchMock);

    const r = await exec({ city: "   ", place: "London" });
    expect(r.output.coordinates.latitude).toBe(LONDON_GB.latitude);
  });

  it("qualifier matching: country code, alias, region name; never a single letter", () => {
    expect(hitMatchesQualifiers(LONDON_GB, ["GB"])).toBe(true);
    expect(hitMatchesQualifiers(LONDON_GB, ["UK"])).toBe(true);
    expect(hitMatchesQualifiers(LONDON_GB, ["England"])).toBe(true);
    expect(hitMatchesQualifiers(LONDON_GB, ["United Kingdom"])).toBe(true);
    expect(hitMatchesQualifiers(LONDON_CA, ["UK"])).toBe(false);
    expect(hitMatchesQualifiers(MANHATTAN_KS, ["New York City"])).toBe(false);
    expect(hitMatchesQualifiers({ ...LONDON_GB, admin1: "E" }, ["E"])).toBe(false);
    // Review of PR 968: a qualifier must not name a longer region that merely contains it, or the reverse.
    const NEWRY = { name: "Newry", latitude: 54.17, longitude: -6.34, country_code: "GB", country: "United Kingdom", admin1: "Northern Ireland" };
    expect(hitMatchesQualifiers(NEWRY, ["Ireland"])).toBe(false);
    expect(hitMatchesQualifiers(NEWRY, ["Northern Ireland"])).toBe(true);
    expect(hitMatchesQualifiers({ ...LONDON_GB, admin1: "England", admin2: "Hampshire" }, ["New Hampshire"])).toBe(false);
    expect(hitMatchesQualifiers({ name: "Example", latitude: 0, longitude: 0, country_code: "MX", country: "Mexico" }, ["New Mexico"])).toBe(false);
  });

  describe("trailing US ZIP codes and a leading 'St' (2026-11-17 paid failures)", () => {
    const us = (name: string, admin1: string, latitude: number, longitude: number) =>
      ({ name, latitude, longitude, country_code: "US", country: "United States", admin1 });
    const BROOKLYN_NY = us("Brooklyn", "New York", 40.6501, -73.94958);
    const BROOKLYN_MI = us("Brooklyn", "Michigan", 42.10587, -84.24828);
    const WILDWOOD_NJ = us("Wildwood", "New Jersey", 38.99178, -74.81489);
    const WILDWOOD_FL = us("Wildwood", "Florida", 28.86526, -82.04064);
    const SAINT_CLOUD_MN = us("Saint Cloud", "Minnesota", 45.5608, -94.16249);
    const SAINT_CLOUD_FL = us("Saint Cloud", "Florida", 28.24891, -81.28118);
    const geocoderNames = (m: ReturnType<typeof vi.fn>) => m.mock.calls
      .map((c) => new URL(String(c[0])))
      .filter((u) => u.hostname === GEO_HOST)
      .map((u) => u.searchParams.get("text"));

    it("resolves 'Brooklyn, NY 11206' to Brooklyn, New York", async () => {
      fetchMock = fakeUpstreams({ Brooklyn: [BROOKLYN_NY, BROOKLYN_MI] });
      vi.stubGlobal("fetch", fetchMock);

      const r = await exec({ city: "Brooklyn, NY 11206" });
      expect(r.output.coordinates).toEqual({ latitude: BROOKLYN_NY.latitude, longitude: BROOKLYN_NY.longitude });
    });

    it("resolves 'Wildwood, FL 34785' to Wildwood, Florida", async () => {
      fetchMock = fakeUpstreams({ Wildwood: [WILDWOOD_NJ, WILDWOOD_FL] });
      vi.stubGlobal("fetch", fetchMock);

      const r = await exec({ city: "Wildwood, FL 34785" });
      expect(r.output.coordinates).toEqual({ latitude: WILDWOOD_FL.latitude, longitude: WILDWOOD_FL.longitude });
    });

    it("reads 'St' as 'Saint' in 'St Cloud, Minnesota'", async () => {
      fetchMock = fakeUpstreams({ "Saint Cloud": [SAINT_CLOUD_MN, SAINT_CLOUD_FL] });
      vi.stubGlobal("fetch", fetchMock);

      const r = await exec({ city: "St Cloud, Minnesota" });
      expect(r.output.coordinates).toEqual({ latitude: SAINT_CLOUD_MN.latitude, longitude: SAINT_CLOUD_MN.longitude });
    });

    it("reads 'St.' as 'Saint' in 'St. Cloud MN' (no comma)", async () => {
      fetchMock = fakeUpstreams({ "Saint Cloud": [SAINT_CLOUD_FL, SAINT_CLOUD_MN] });
      vi.stubGlobal("fetch", fetchMock);

      const r = await exec({ city: "St. Cloud MN" });
      expect(r.output.coordinates).toEqual({ latitude: SAINT_CLOUD_MN.latitude, longitude: SAINT_CLOUD_MN.longitude });
      const names = geocoderNames(fetchMock);
      expect(new Set(names).size).toBe(names.length);
    });

    it("matches a hit spelled 'St. Cloud' when the caller writes 'Saint Cloud MN'", async () => {
      const stCloud = { ...SAINT_CLOUD_MN, name: "St. Cloud" };
      fetchMock = fakeUpstreams({ "Saint Cloud": [SAINT_CLOUD_FL, stCloud] });
      vi.stubGlobal("fetch", fetchMock);

      const r = await exec({ city: "Saint Cloud MN" });
      expect(r.output.coordinates).toEqual({ latitude: stCloud.latitude, longitude: stCloud.longitude });
    });

    it("reads 'St' as 'Saint' in a bare 'St Cloud'", async () => {
      fetchMock = fakeUpstreams({ "Saint Cloud": [SAINT_CLOUD_MN] });
      vi.stubGlobal("fetch", fetchMock);

      const r = await exec({ city: "St Cloud" });
      expect(r.output.coordinates).toEqual({ latitude: SAINT_CLOUD_MN.latitude, longitude: SAINT_CLOUD_MN.longitude });
      expect(geocoderNames(fetchMock)).toEqual(["St Cloud", "Saint Cloud"]);
    });

    it("reads 'St' as 'Saint' in 'St Louis City'", async () => {
      const SAINT_LOUIS_MO = us("Saint Louis", "Missouri", 38.62727, -90.19789);
      fetchMock = fakeUpstreams({ "Saint Louis": [SAINT_LOUIS_MO] });
      vi.stubGlobal("fetch", fetchMock);

      const r = await exec({ city: "St Louis City" });
      expect(r.output.coordinates).toEqual({ latitude: SAINT_LOUIS_MO.latitude, longitude: SAINT_LOUIS_MO.longitude });
    });

    it("leaves 'Stockholm' alone: no 'Saint' lookup", async () => {
      fetchMock = fakeUpstreams({});
      vi.stubGlobal("fetch", fetchMock);

      await expect(exec({ city: "Stockholm" })).rejects.toThrow(/not found/);
      expect(geocoderNames(fetchMock)).toEqual(["Stockholm"]);
    });
  });

  describe("a geocoder that always has an answer (Geoapify returns its nearest guess)", () => {
    const geoCalls = () => fetchMock.mock.calls.map((c) => new URL(String(c[0]))).filter((u) => u.hostname === GEO_HOST);
    const use = (byName: Record<string, Place[]>) => {
      fetchMock = fakeUpstreams(byName);
      vi.stubGlobal("fetch", fetchMock);
    };
    const MUNICH = { name: "Munich", latitude: 48.13743, longitude: 11.57549, country_code: "DE", country: "Germany", admin1: "Bavaria" };

    const SPRINGFIELD_IL = { name: "Springfield", latitude: 39.79902, longitude: -89.64396, country_code: "US", country: "United States", admin1: "Illinois", admin2: "Sangamon County" };
    const SPRINGFIELD_MO = { ...SPRINGFIELD_IL, latitude: 37.20817, longitude: -93.29227, admin1: "Missouri", admin2: "Greene County" };
    const PARIS_FR = { name: "Paris", latitude: 48.85889, longitude: 2.32004, country_code: "FR", country: "France", admin1: "Ile-de-France" };
    const PARIS_TX = { name: "Paris", latitude: 33.66094, longitude: -95.55551, country_code: "US", country: "United States", admin1: "Texas" };
    const AUSTRALIA = { name: "Australia", latitude: -24.77611, longitude: 134.755, country_code: "AU", country: "Australia", level: "country" };
    const WESTERN_AUSTRALIA = { name: "Western Australia", latitude: -25.23034, longitude: 121.01873, country_code: "AU", country: "Australia", level: "state" };
    const PERTH = { name: "Perth", latitude: -31.95589, longitude: 115.86059, country_code: "AU", country: "Australia", admin1: "Western Australia" };
    const names = () => geoCalls().map((u) => u.searchParams.get("text"));

    describe("which place was used, and how sure it is", () => {
      it.each([
        ["London", [LONDON_GB, LONDON_CA], { name: "London", region: "England", country: "United Kingdom", place_type: "city" }],
        ["Paris", [PARIS_FR, PARIS_TX], { name: "Paris", region: "Ile-de-France", country: "France", place_type: "city" }],
        ["Springfield", [SPRINGFIELD_IL, SPRINGFIELD_MO], { name: "Springfield", region: "Illinois", country: "United States", place_type: "city" }],
      ])("takes the best match for '%s' and says which place it is", async (city, hits, matched) => {
        use({ [city]: hits });
        const { output } = await exec({ city });
        expect(output.matched_place).toEqual(matched);
        expect(output.coordinates).toMatchObject({ latitude: hits[0].latitude });
      });

      it("gives no region for a region or country, and no place for coordinates", async () => {
        use({ "Western Australia": [{ ...WESTERN_AUSTRALIA, admin1: "Western Australia" }], Australia: [AUSTRALIA] });
        expect((await exec({ city: "Western Australia" })).output.matched_place).toEqual({ name: "Western Australia", region: null, country: "Australia", place_type: "state" });
        expect((await exec({ city: "Australia" })).output.matched_place).toEqual({ name: "Australia", region: null, country: "Australia", place_type: "country" });
        expect((await exec({ latitude: 51.5, longitude: -0.12 })).output.matched_place).toBeNull();
      });

      it.each([0.3, 0.49])("refuses a plain name matched with confidence %f, uncharged and before the forecast", async (confidence) => {
        use({ Springfield: [{ ...SPRINGFIELD_IL, confidence }, SPRINGFIELD_MO] });
        const error = await exec({ city: "Springfield" }).catch((e: unknown) => e);
        const message = 'No confident match for location "Springfield": the closest is Springfield, Illinois, United States. Add a region or country, or pass latitude and longitude.';
        expect((error as Error).message).toBe(message);
        expect(outcomeFromError(error)).toMatchObject({ billable: false, counts_against_capability: false });
        expect(isUserInputError(message)).toBe(true); // never opens the circuit breaker
        expect(forecastCall(fetchMock)).toBeUndefined();
        // The repeat costs no lookup and is still a refusal.
        await expect(exec({ city: "springfield" })).rejects.toThrow(message);
        expect(geoCalls()).toHaveLength(1);
      });

      it("takes a plain name from confidence 0.5", async () => {
        use({ Springfield: [{ ...SPRINGFIELD_IL, confidence: 0.5 }] });
        await expect(exec({ city: "Springfield" })).resolves.toBeDefined();
      });

      it("treats a match without a confidence as unsure", async () => {
        const { rank: _, ...unranked } = geoapify(SPRINGFIELD_IL);
        vi.stubGlobal("fetch", vi.fn(async () => json({ results: [unranked] })));
        await expect(exec({ city: "Springfield" })).rejects.toThrow(/^No confident match/);
      });

      it("the ambiguous-code refusal does not open the circuit breaker either", async () => {
        use({ Richmond: [PARIS_TX, LONDON_CA].map((p) => ({ ...p, name: "Richmond", admin1: p === PARIS_TX ? "California" : "Ontario" })) });
        const error = await exec({ city: "Richmond, CA" }).catch((e: unknown) => e);
        expect(isUserInputError((error as Error).message)).toBe(true);
      });

      it.each(["Springfield, Illinois", "Springfield, IL", "Springfield Illinois"])("an unsure match is taken when '%s' names its region", async (city) => {
        use({ [city]: [{ ...SPRINGFIELD_IL, confidence: 0.3 }], Springfield: [{ ...SPRINGFIELD_IL, confidence: 0.3 }] });
        expect((await exec({ city })).output.matched_place).toMatchObject({ region: "Illinois" });
      });

      it("naming only the country does not make an unsure match sure", async () => {
        use({ Springfield: [{ ...SPRINGFIELD_IL, confidence: 0.3 }] });
        await expect(exec({ city: "Springfield, USA" })).rejects.toThrow(/^No confident match for location "Springfield, USA": the closest is Springfield, Illinois/);
      });

      it.each(["Springfield 62701", "Springfield City"])("'%s' is refused when the name alone is unsure", async (city) => {
        use({ Springfield: [{ ...SPRINGFIELD_IL, confidence: 0.3 }] });
        await expect(exec({ city })).rejects.toThrow(/^No confident match/);
      });

      it("looks the name up without its postcode when the first answer is unsure", async () => {
        use({ "Springfield 62701": [{ ...SPRINGFIELD_IL, confidence: 0.3 }], Springfield: [SPRINGFIELD_IL] });
        await expect(exec({ city: "Springfield 62701" })).resolves.toBeDefined();
        expect(names()).toEqual(["Springfield 62701", "Springfield"]);
      });
    });

    describe("the first answer is only the region the caller named", () => {
      it.each([
        ["Perth, Australia", AUSTRALIA],
        ["Perth, Australia", WESTERN_AUSTRALIA],
        ["Perth, AU", AUSTRALIA],
        ["Perth Australia", AUSTRALIA],
        ["Perth Australia", WESTERN_AUSTRALIA],
        ["Perth, Western Australia", WESTERN_AUSTRALIA],
        ["Perth Western Australia", WESTERN_AUSTRALIA],
      ])("'%s' looks the town up instead of taking the region", async (city, region) => {
        use({ [city]: [region], "Perth Western": [region], Perth: [PERTH] });
        const { output } = await exec({ city });
        expect(output.matched_place).toEqual({ name: "Perth", region: "Western Australia", country: "Australia", place_type: "city" });
        expect(names().at(-1)).toBe("Perth");
      });

      it("'Toronto Ontario' is not the middle of Ontario", async () => {
        const ontario = { name: "Ontario", latitude: 50.00068, longitude: -86.00098, country_code: "CA", country: "Canada", level: "state" };
        const toronto = { name: "Toronto", latitude: 43.65348, longitude: -79.38393, country_code: "CA", country: "Canada", admin1: "Ontario" };
        use({ "Toronto Ontario": [ontario], Toronto: [toronto] });
        expect((await exec({ city: "Toronto Ontario" })).output.coordinates).toMatchObject({ latitude: toronto.latitude });
      });

      it.each(["Nowhereville, Australia", "Nowhereville Australia"])("'%s' is refused when no such town is found", async (city) => {
        use({ [city]: [AUSTRALIA], Nowhereville: [AUSTRALIA] });
        await expect(exec({ city })).rejects.toThrow(/not found/);
        expect(forecastCall(fetchMock)).toBeUndefined();
      });

      it("prefers the town to a state of the same name", async () => {
        const state = { name: "New York", latitude: 43.15617, longitude: -75.84499, country_code: "US", country: "United States", level: "state" };
        const town = { name: "New York", latitude: 40.71273, longitude: -74.00602, country_code: "US", country: "United States", admin1: "New York" };
        use({ "New York, New York": [state], "New York": [state, town] });
        expect((await exec({ city: "New York, New York" })).output.coordinates).toMatchObject({ latitude: town.latitude });
      });

      it.each(["Singapore, Singapore", "Singapore"])("still answers '%s' when the country is all there is", async (city) => {
        const singapore = { name: "Singapore", latitude: 1.35711, longitude: 103.81949, country_code: "SG", country: "Singapore", level: "country" };
        use({ [city]: [singapore], Singapore: [singapore] });
        expect((await exec({ city })).output.matched_place).toEqual({ name: "Singapore", region: null, country: "Singapore", place_type: "country" });
      });

      it.each(["Bayern, Germany", "Bayern Germany"])("still answers a region asked for by its own name ('%s')", async (city) => {
        const bavaria = { name: "Bavaria", latitude: 48.94676, longitude: 11.40387, country_code: "DE", country: "Germany", level: "state" };
        use({ [city]: [bavaria], Bayern: [bavaria] });
        expect((await exec({ city })).output.matched_place).toMatchObject({ name: "Bavaria" });
      });
    });

    describe("several hits, one of them called exactly what the caller asked for", () => {
      const inUs = (name: string, level: string, latitude: number, admin1?: string, confidence = 1) =>
        ({ name, level, latitude, longitude: -75, country_code: "US", country: "United States", admin1, confidence });
      const inCountry = (code: string, country: string) => (name: string, level: string, latitude: number) =>
        ({ name, level, latitude, longitude: 5, country_code: code, country });
      const sg = inCountry("SG", "Singapore");
      const lu = inCountry("LU", "Luxembourg");
      const NY_STATE = inUs("New York", "state", 43.15617);
      const NY_CITY = inUs("New York", "city", 40.71273, "New York");
      const WA_STATE = inUs("Washington", "state", 47.28685);
      const DC = inUs("Washington", "city", 38.89504, "District of Columbia");

      it.each([
        ["Singapore, Singapore", sg("Singapore", "country", 1.35711), sg("Bedok", "suburb", 1.32404)],
        ["New York, New York", NY_STATE, inUs("New York Mills", "city", 43.10535, "New York")],
        ["Luxembourg, Luxembourg", lu("Luxembourg", "country", 49.8153), lu("Esch-sur-Alzette", "city", 49.4958)],
      ])("'%s' is not a place of another name that merely lies there", async (city, exact, other) => {
        const name = city.split(",")[0];
        // Once from the first lookup's hits, once from the lookup of the name alone.
        for (const answers of [{ [city]: [exact, other], [name]: [exact] }, { [city]: [], [name]: [exact, other] }]) {
          clearPlaceCacheForTest();
          use(answers);
          const { output } = await exec({ city });
          expect(output.matched_place).toMatchObject({ name, place_type: exact.level });
          expect(output.coordinates).toMatchObject({ latitude: exact.latitude });
        }
      });

      it.each([
        ["New York", [NY_STATE, NY_CITY], NY_CITY],
        ["New York, USA", [NY_STATE, NY_CITY], NY_CITY],
        ["Washington", [WA_STATE, DC], DC],
        ["Singapore", [sg("Singapore", "country", 1.35711), sg("Singapore", "city", 1.28999)], sg("Singapore", "city", 1.28999)],
        ["Buenos Aires", [inCountry("AR", "Argentina")("Buenos Aires", "state", -36.6), inCountry("AR", "Argentina")("Buenos Aires", "city", -34.6)], inCountry("AR", "Argentina")("Buenos Aires", "city", -34.6)],
      ])("'%s' is the city, not the middle of the state or country listed first", async (city, hits, want) => {
        const name = hits[0].name;
        for (const answers of [{ [city]: hits, [name]: hits }, { [name]: hits }]) {
          clearPlaceCacheForTest();
          use(answers);
          const { output } = await exec({ city });
          expect(output.matched_place).toMatchObject({ name, place_type: "city" });
          expect(output.coordinates).toMatchObject({ latitude: want.latitude });
        }
      });

      it("'New York City' is the city when only the name without 'City' is found", async () => {
        use({ "New York": [NY_STATE, NY_CITY] });
        expect((await exec({ city: "New York City" })).output.matched_place).toMatchObject({ place_type: "city" });
      });

      it.each(["town", "village"])("a %s counts as a settlement too", async (level) => {
        use({ "New York": [NY_STATE, { ...NY_CITY, level }] });
        expect((await exec({ city: "New York" })).output.matched_place).toMatchObject({ place_type: level });
      });

      it.each(["New York", "New York, USA"])("'%s' stays the state when the city's match is unsure, or it is all there is", async (city) => {
        for (const hits of [[NY_STATE, { ...NY_CITY, confidence: 0.3 }], [NY_STATE], [NY_STATE, inUs("New York", "suburb", 40.7, "New York")]]) {
          clearPlaceCacheForTest();
          use({ [city]: hits, "New York": hits });
          expect((await exec({ city })).output.matched_place).toMatchObject({ place_type: "state" });
        }
      });

      it("takes a sure city over a state whose own match is unsure", async () => {
        use({ "New York": [{ ...NY_STATE, confidence: 0.3 }, NY_CITY] });
        expect((await exec({ city: "New York" })).output.matched_place).toMatchObject({ place_type: "city" });
      });

      it.each([
        ["Norway", inCountry("NO", "Norway")("Norway", "country", 64.57), inUs("Norway", "city", 44.21, "Maine")],
        ["California", inUs("California", "state", 36.7), inUs("California", "city", 40.06, "Pennsylvania")],
        ["Georgia, USA", inUs("Georgia", "state", 32.33), inUs("Georgia", "city", 44.73, "Vermont")],
      ])("'%s' is not a small town elsewhere that shares the name", async (city, region, town) => {
        use({ [city]: [region, town] });
        const { output } = await exec({ city });
        expect(output.matched_place).toMatchObject({ place_type: region.level });
        expect(output.coordinates).toMatchObject({ latitude: region.latitude });
      });

      it("a region under another spelling is not swapped for a namesake of the text", async () => {
        const de = inCountry("DE", "Germany");
        use({ Bayern: [de("Bavaria", "state", 48.94), de("Bayern", "village", 51.1)] });
        expect((await exec({ city: "Bayern" })).output.matched_place).toMatchObject({ name: "Bavaria" });
      });
    });

    it("asks the EU host for places only, in English, without favouring our server's country", async () => {
      use({ London: [LONDON_GB] });
      await exec({ city: "London" });
      expect(Object.fromEntries(geoCalls()[0].searchParams)).toEqual({
        text: "London", format: "json", type: "locality", lang: "en", limit: "20", bias: "countrycode:none", apiKey: "test-key",
      });
    });

    it("takes a qualified answer from the first lookup", async () => {
      use({ "London, Ontario": [LONDON_CA] });
      expect((await exec({ city: "London, Ontario" })).output.coordinates).toMatchObject({ latitude: LONDON_CA.latitude });
      expect(geoCalls()).toHaveLength(1);
    });

    it.each(["London Japan", "London, Japan", "London United States"])("refuses a confident namesake for '%s'", async (city) => {
      use({ [city]: [LONDON_GB], London: [LONDON_GB] });
      await expect(exec({ city })).rejects.toThrow(/places named "London" exist, but none in/);
      expect(forecastCall(fetchMock)).toBeUndefined();
    });

    it("takes a confident answer under another spelling ('München' is Munich)", async () => {
      use({ München: [MUNICH], "Muenchen Germany": [MUNICH], "München, Germany": [MUNICH] });
      for (const city of ["München", "Muenchen Germany", "München, Germany"]) {
        expect((await exec({ city })).output.coordinates).toMatchObject({ latitude: MUNICH.latitude });
      }
    });

    it("refuses an unsure answer under another name", async () => {
      use({ Xyzzyville: [{ ...MUNICH, confidence: 0.4 }] });
      await expect(exec({ city: "Xyzzyville" })).rejects.toThrow('Location "Xyzzyville" not found.');
    });

    it("refuses when only the country matched", async () => {
      const country = { result_type: "country", country: "Germany", country_code: "de", lat: 51, lon: 10, rank: { match_type: "match_by_country_or_state", confidence: 0.2 } };
      fetchMock = vi.fn(async () => json({ results: [country] }));
      vi.stubGlobal("fetch", fetchMock);
      await expect(exec({ city: "Nowheresville, Germany" })).rejects.toThrow('Location "Nowheresville, Germany" not found.');
    });

    it.each(["Richmond, CA", "Richmond CA"])("still sees both readings of '%s' when the first answer gives one", async (city) => {
      const bc = { name: "Richmond", latitude: 49.17, longitude: -123.14, country_code: "CA", country: "Canada", admin1: "British Columbia" };
      const california = { name: "Richmond", latitude: 37.94, longitude: -122.35, country_code: "US", country: "United States", admin1: "California" };
      const surrey = { name: "Richmond", latitude: 51.46, longitude: -0.3, country_code: "GB", country: "United Kingdom" };
      use({ [city]: [california], Richmond: [surrey, california, bc] });
      await expect(exec({ city })).rejects.toThrow(/"CA" can mean a US state or a country/);
      expect(geoCalls().at(-1)!.searchParams.get("filter")).toBe("countrycode:us,ca");
    });

    it("never makes more than five lookups in one call", async () => {
      use({});
      await expect(exec({ city: "St a b c d e City 12345" })).rejects.toThrow(/not found/);
      expect(geoCalls()).toHaveLength(5);
    });

    it("answers a repeated place, or a repeated refusal, without a new lookup", async () => {
      use({ London: [LONDON_GB] });
      await exec({ city: "London" });
      await exec({ city: " london " });
      expect(geoCalls()).toHaveLength(1);
      await expect(exec({ city: "Nowhere" })).rejects.toThrow(/not found/);
      const before = geoCalls().length;
      await expect(exec({ city: "Nowhere" })).rejects.toThrow('Location "Nowhere" not found.');
      expect(geoCalls()).toHaveLength(before);
    });

    it.each([403, 429, 503])("HTTP %i from the geocoder is an unbilled failure, not 'place not found', and is not remembered", async (status) => {
      vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status })));
      const error = await exec({ city: "London" }).catch((e: unknown) => e);
      expect(outcomeFromError(error)).toMatchObject({ billable: false, fault: "provider" });
      expect(String(error)).not.toMatch(/not found/);
      use({ London: [LONDON_GB] });
      await expect(exec({ city: "London" })).resolves.toBeDefined();
    });
  });
});
