import { registerCapability, type CapabilityInput } from "./index.js";
import { nominatimThrottle } from "./address-validate.js";
import { ResultCache } from "./lib/result-cache.js";

// OSM Nominatim Usage Policy requires clients to cache repeated queries.
// Bounded short-TTL cache (15 min, max 1000 entries) reuses `ResultCache` so
// repeated lookups spare throttle slots while keeping address RAM retention brief
// and preserving honest original `fetched_at` provenance.
export const GEOCODE_CACHE_TTL_MS = 15 * 60 * 1000;
const GEOCODE_CACHE_MAX = 1000;

interface CachedGeocodeEntry {
  output: {
    latitude: number | null;
    longitude: number | null;
    display_name: string | null;
    bounding_box: { south: number; north: number; west: number; east: number } | null;
    place_type: string | null;
    importance_score: number | null;
    found: true;
  };
  fetchedAt: string;
}

const geocodeCache = new ResultCache<CachedGeocodeEntry>({
  ttlMs: GEOCODE_CACHE_TTL_MS,
  maxEntries: GEOCODE_CACHE_MAX,
  now: () => Date.now(),
});

export function clearGeocodeCacheForTest(): void {
  geocodeCache.clear();
}

function normalizeCacheKey(address: string): string {
  return address.trim().toLowerCase().replace(/\s+/g, " ");
}

function cloneCachedOutput(value: CachedGeocodeEntry["output"], inputAddress: string) {
  return {
    ...value,
    bounding_box: value.bounding_box ? { ...value.bounding_box } : null,
    input_address: inputAddress,
  };
}

registerCapability("address-geocode", async (input: CapabilityInput) => {
  const address = ((input.address as string) ?? (input.task as string) ?? "").trim();
  if (!address) {
    throw new Error("'address' is required. Provide an address or place name to geocode.");
  }

  const cacheKey = normalizeCacheKey(address);
  const hit = geocodeCache.get(cacheKey);
  if (hit) {
    return {
      output: cloneCachedOutput(hit.value.output, address),
      provenance: {
        source: "openstreetmap-nominatim",
        fetched_at: hit.value.fetchedAt,
      },
    };
  }

  await nominatimThrottle();

  const params = new URLSearchParams({
    q: address,
    format: "jsonv2",
    addressdetails: "1",
    limit: "1",
  });

  const url = `https://nominatim.openstreetmap.org/search?${params}`;
  const res = await fetch(url, {
    headers: {
      "User-Agent": "Strale/1.0 (api; admin@strale.io)",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(10000),
  });

  if (!res.ok) {
    throw new Error(`Nominatim error: HTTP ${res.status}`);
  }

  const results = (await res.json()) as any[];

  if (results.length === 0) {
    // Do not cache empty results so transient misses are never pinned.
    return {
      output: {
        latitude: null,
        longitude: null,
        display_name: null,
        bounding_box: null,
        place_type: null,
        importance_score: null,
        input_address: address,
        found: false,
      },
      provenance: { source: "openstreetmap-nominatim", fetched_at: new Date().toISOString() },
    };
  }

  const r = results[0];

  const fetchedAt = new Date().toISOString();
  const cachedOutput: CachedGeocodeEntry["output"] = {
    latitude: parseFloat(r.lat) || null,
    longitude: parseFloat(r.lon) || null,
    display_name: r.display_name ?? null,
    bounding_box: r.boundingbox
      ? {
          south: parseFloat(r.boundingbox[0]),
          north: parseFloat(r.boundingbox[1]),
          west: parseFloat(r.boundingbox[2]),
          east: parseFloat(r.boundingbox[3]),
        }
      : null,
    place_type: r.type ?? r.addresstype ?? null,
    importance_score: r.importance ?? null,
    found: true,
  };
  geocodeCache.set(cacheKey, { output: cachedOutput, fetchedAt });

  return {
    output: cloneCachedOutput(cachedOutput, address),
    provenance: { source: "openstreetmap-nominatim", fetched_at: fetchedAt },
  };
});
