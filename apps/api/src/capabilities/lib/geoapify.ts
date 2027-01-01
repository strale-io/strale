/**
 * Geoapify forward geocoding, shared by address-geocode, address-validate and
 * (place names only, through geoapifyPlaces) weather-lookup and
 * local-business-search.
 *
 * Why: both tools called the public OSMF Nominatim instance, whose usage
 * policy forbids "Reselling of geocoding results ... API resellers", and
 * Strale sells these calls. Petter approved moving both to Geoapify
 * (KEPTAGO LTD, Cyprus) on 2026-12-21. Its free plan allows commercial use
 * with attribution: "Powered by Geoapify" is mandatory on the free plan and
 * OpenStreetMap attribution is always required, so every answer carries
 * GEOAPIFY_ATTRIBUTION. Geoapify confirmed per-call resale in writing on
 * 2026-12-22 (docs/company/DECISION-QUEUE.md DQ-49) and Petter set
 * GEOAPIFY_API_KEY in Railway the same day, so the Nominatim path was
 * removed: Geoapify is the only source, and without the key the address tools
 * refuse every call (requireGeoapifyKey) before any request is sent.
 *
 * Failures never become an empty answer: a status, timeout, network error or
 * unparseable body throws UpstreamUnavailableError (lib/upstream-result.ts),
 * which is unbilled on every rail. 429 and 5xx are retryable; 401 and 403
 * (a bad or exhausted key) are not.
 *
 * The key travels as the `apiKey` query parameter, as Geoapify requires. No
 * error built here quotes the URL, so the key cannot reach a message or a log.
 */
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";

export const GEOAPIFY_UPSTREAM = "Geoapify Geocoding API";
export const GEOAPIFY_SOURCE = "geoapify";
// EU endpoint, approved by Petter on 2026-12-22. Geoapify documents
// api-eu.geoapify.com as its "EU-focused service-processing configuration"
// (BunnyCDN plus its EU infrastructure; the same key, path and parameters
// "generally continue to apply"):
// https://www.geoapify.com/maps-geocoding-routing-apis-gdpr-compliant-application/
// It covers processing inside Geoapify only. The Internet route is not
// EU-only, and our own server runs in the US, so this is not end-to-end
// EU residency.
export const GEOAPIFY_SEARCH_URL = "https://api-eu.geoapify.com/v1/geocode/search";
export const GEOAPIFY_ATTRIBUTION =
  "Powered by Geoapify (https://www.geoapify.com/); © OpenStreetMap contributors (https://www.openstreetmap.org/copyright)";
const GEOAPIFY_TIMEOUT_MS = 10_000;

/**
 * What the address tools throw while GEOAPIFY_API_KEY is unset, and
 * weather-lookup for a place name. It names the
 * variable and says "not configured", so the failure taxonomy files it as
 * `config` (CONFIG_ENV_RE in lib/transaction-failure-taxonomy.ts), never as
 * the caller's input; that category counts against the capability as a
 * provider fault. A throw is never billed on any rail (lib/execution-outcome.ts).
 */
export const GEOAPIFY_KEY_MISSING_MESSAGE =
  "Address lookups are unavailable: GEOAPIFY_API_KEY is not configured on this server.";

/** The Geoapify key. Throws, before any request is sent, while it is unset. */
export function requireGeoapifyKey(): string {
  const key = process.env.GEOAPIFY_API_KEY?.trim();
  if (!key) throw new Error(GEOAPIFY_KEY_MISSING_MESSAGE);
  return key;
}

/** The fields of a Geoapify `format=json` result that our tools read. */
export interface GeoapifyResult {
  name?: string;
  lat?: number;
  lon?: number;
  formatted?: string;
  result_type?: string;
  street?: string;
  housenumber?: string;
  city?: string;
  town?: string;
  village?: string;
  municipality?: string;
  suburb?: string;
  district?: string;
  county?: string;
  state?: string;
  postcode?: string;
  country?: string;
  country_code?: string;
  /** `name` is an IANA zone name. */
  timezone?: { name?: string };
  rank?: { importance?: number; confidence?: number; match_type?: string };
  bbox?: { lon1?: number; lat1?: number; lon2?: number; lat2?: number };
}

/**
 * Geoapify's result_type in the OpenStreetMap vocabulary the tools returned
 * as place_type when they ran on Nominatim, so callers that branch on it keep
 * working: a
 * building is Nominatim's "house" and a street its "road" address type.
 * city, postcode, suburb, county, state and country are spelled the same in
 * both. Values with no Nominatim equivalent (amenity, district, unknown) pass
 * through unchanged.
 */
const OSM_PLACE_TYPES: Record<string, string> = {
  building: "house",
  street: "road",
};

/** Geoapify's result_type as an OSM-style place_type (see OSM_PLACE_TYPES). */
export function osmPlaceType(r: GeoapifyResult): string | null {
  if (typeof r.result_type !== "string" || r.result_type === "") return null;
  return OSM_PLACE_TYPES[r.result_type] ?? r.result_type;
}

/** Geoapify match levels coarser than the address asked for. */
const COARSER_MATCHES = new Set([
  "match_by_street",
  "match_by_postcode",
  "match_by_city_or_disrict", // Geoapify's own spelling
  "match_by_city_or_district",
  "match_by_country_or_state",
]);

/** True when Geoapify matched only a coarser level than the address given. */
export function isCoarserMatch(r: GeoapifyResult): boolean {
  return typeof r.rank?.match_type === "string" && COARSER_MATCHES.has(r.rank.match_type);
}

const finite = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Geoapify's bbox (lon1/lat1/lon2/lat2) in the tools' south/north/west/east shape. */
export function boundingBox(r: GeoapifyResult): { south: number; north: number; west: number; east: number } | null {
  const b = r.bbox;
  const lat1 = finite(b?.lat1), lat2 = finite(b?.lat2), lon1 = finite(b?.lon1), lon2 = finite(b?.lon2);
  if (lat1 === null || lat2 === null || lon1 === null || lon2 === null) return null;
  return { south: Math.min(lat1, lat2), north: Math.max(lat1, lat2), west: Math.min(lon1, lon2), east: Math.max(lon1, lon2) };
}

function unparseable(): UpstreamUnavailableError {
  return new UpstreamUnavailableError(GEOAPIFY_UPSTREAM, "the response was not in the expected shape.", {
    code: "unparseable",
    retryable: false,
  });
}

/** One search request (one credit, whatever its limit): Geoapify's results, best first. */
async function searchRequest(params: URLSearchParams): Promise<GeoapifyResult[]> {
  let res: Response;
  try {
    res = await fetch(`${GEOAPIFY_SEARCH_URL}?${params}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(GEOAPIFY_TIMEOUT_MS),
    });
  } catch (err) {
    throw fetchUnavailable(GEOAPIFY_UPSTREAM, err);
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw httpUnavailable(GEOAPIFY_UPSTREAM, res.status);
  }

  let body: unknown;
  try {
    body = await readJsonWithLimit(res);
  } catch (err) {
    throw fetchUnavailable(GEOAPIFY_UPSTREAM, err);
  }
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) throw unparseable();
  return results as GeoapifyResult[];
}

const hasCoordinates = (r: GeoapifyResult | null | undefined): r is GeoapifyResult & { lat: number; lon: number } =>
  !!r && finite(r.lat) !== null && finite(r.lon) !== null;

/**
 * The best Geoapify match for `text`, or null when Geoapify found nothing.
 * `countryCodes` must already be validated two-letter lower-case codes; more
 * than one becomes Geoapify's comma-separated `filter=countrycode:gb,ie`.
 */
export async function geoapifySearch(
  text: string,
  apiKey: string,
  options: { countryCodes?: string[] } = {},
): Promise<GeoapifyResult | null> {
  const params = new URLSearchParams({ text, format: "json", limit: "1", apiKey });
  if (options.countryCodes?.length) params.set("filter", `countrycode:${options.countryCodes.join(",")}`);
  const results = await searchRequest(params);
  if (results.length === 0) return null;
  // A match without coordinates is a malformed answer, not a negative one.
  if (!hasCoordinates(results[0])) throw unparseable();
  return results[0];
}

/**
 * Up to 20 towns, regions, postcodes or countries matching `text`, best first,
 * with English names; empty when Geoapify found none.
 *
 * `bias=countrycode:none` matters: Geoapify's default is "countrycode:auto",
 * the country of the requesting IP address, which for us is our server's.
 */
export async function geoapifyPlaces(
  text: string,
  apiKey: string,
  options: { countryCodes?: string[] } = {},
): Promise<Array<GeoapifyResult & { lat: number; lon: number }>> {
  const params = new URLSearchParams({
    text, format: "json", type: "locality", lang: "en", limit: "20", bias: "countrycode:none", apiKey,
  });
  if (options.countryCodes?.length) params.set("filter", `countrycode:${options.countryCodes.join(",")}`);
  const results = await searchRequest(params);
  const usable = results.filter(hasCoordinates);
  if (results.length > 0 && usable.length === 0) throw unparseable();
  return usable;
}
