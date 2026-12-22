import { registerCapability, type CapabilityInput } from "./index.js";
import { ResultCache } from "./lib/result-cache.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import {
  boundingBox,
  GEOAPIFY_ATTRIBUTION,
  GEOAPIFY_SOURCE,
  geoapifySearch,
  isCoarserMatch,
  osmPlaceType,
  requireGeoapifyKey,
} from "./lib/geoapify.js";

// Bounded short-TTL cache (15 min, max 1000 entries) reuses `ResultCache` so
// repeated lookups spare Geoapify credits (the free plan has a daily allowance)
// while keeping address RAM retention brief and preserving the original
// `fetched_at` provenance. Only Geoapify answers are cached and served: a hit
// whose source is anything else (an entry written when these tools ran on the
// public Nominatim instance, whose terms forbid reselling its results) is
// never returned.
export const GEOCODE_CACHE_TTL_MS = 15 * 60 * 1000;
const GEOCODE_CACHE_MAX = 1000;

export interface CachedGeocodeEntry {
  output: {
    latitude: number | null;
    longitude: number | null;
    display_name: string | null;
    bounding_box: { south: number; north: number; west: number; east: number } | null;
    place_type: string | null;
    importance_score: number | null;
    found: true;
    /** True when Geoapify matched only a coarser level than the address given. */
    match_relaxed?: boolean;
    /** Geoapify's match confidence, 0 to 1. */
    confidence?: number | null;
    /** Required credit line for the data. */
    attribution?: string;
  };
  fetchedAt: string;
  /** provenance.source of the answer this entry caches. */
  source: string;
}

const geocodeCache = new ResultCache<CachedGeocodeEntry>({
  ttlMs: GEOCODE_CACHE_TTL_MS,
  maxEntries: GEOCODE_CACHE_MAX,
  now: () => Date.now(),
});

export function clearGeocodeCacheForTest(): void {
  geocodeCache.clear();
}

/** The cache key for an address: normalized, under the Geoapify namespace. */
export function geocodeCacheKey(address: string): string {
  return `geoapify:${address.trim().toLowerCase().replace(/\s+/g, " ")}`;
}

/** Test-only: write an entry under a raw key, to prove what is never served. */
export function seedGeocodeCacheForTest(key: string, entry: CachedGeocodeEntry): void {
  geocodeCache.set(key, entry);
}

function cloneCachedOutput(value: CachedGeocodeEntry["output"], inputAddress: string) {
  return {
    ...value,
    bounding_box: value.bounding_box ? { ...value.bounding_box } : null,
    input_address: inputAddress,
  };
}

const FREE_TEXT_FIELDS = ["address", "query", "location", "q", "place", "task"] as const;
const STRUCTURED_FIELDS = ["street", "house_number", "postal_code", "postcode", "zip", "city", "state", "country"] as const;

/**
 * The address as one line. Callers send it as 'address', as an alias, as a
 * number-or-object by mistake, or as separate street/city/country fields; all
 * of those used to end as "'address' is required" or a TypeError.
 */
export function addressFromInput(input: CapabilityInput): string {
  for (const key of FREE_TEXT_FIELDS) {
    const v = input[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  const parts: string[] = [];
  for (const key of STRUCTURED_FIELDS) {
    const v = input[key];
    if (typeof v === "string" || typeof v === "number") {
      const t = String(v).trim();
      if (t) parts.push(t);
    }
  }
  return parts.join(", ");
}

registerCapability("address-geocode", async (input: CapabilityInput) => {
  const address = addressFromInput(input);
  if (!address) {
    throw inputRefusal(
      "'address' is required. Provide an address or place name to geocode.",
      "address",
      "Send 'address' as one line such as 'Drottninggatan 1, Stockholm, Sweden', or as street, postal_code, city and country.",
    );
  }
  if (address.length > 500) {
    throw inputRefusal("'address' must be 500 characters or fewer.", "address", "Send 'address' as one line of at most 500 characters, not a document.");
  }
  if (address.length < 2) {
    throw inputRefusal("'address' must be at least 2 characters.", "address", "Send 'address' as a full address or place name, such as Drottninggatan 1, Stockholm, Sweden.");
  }

  const apiKey = requireGeoapifyKey();
  const cacheKey = geocodeCacheKey(address);
  const hit = geocodeCache.get(cacheKey);
  if (hit && hit.value.source === GEOAPIFY_SOURCE) {
    return {
      output: cloneCachedOutput(hit.value.output, address),
      provenance: { source: hit.value.source, fetched_at: hit.value.fetchedAt },
    };
  }

  // One request: Geoapify falls back to a coarser level itself (street,
  // postcode, city) and says so in rank.match_type, which becomes match_relaxed.
  const r = await geoapifySearch(address, apiKey);
  if (!r) {
    // Not cached, so a transient miss is never pinned.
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
        attribution: GEOAPIFY_ATTRIBUTION,
      },
      provenance: { source: GEOAPIFY_SOURCE, fetched_at: new Date().toISOString() },
    };
  }

  const fetchedAt = new Date().toISOString();
  const cachedOutput: CachedGeocodeEntry["output"] = {
    latitude: r.lat ?? null,
    longitude: r.lon ?? null,
    display_name: r.formatted ?? null,
    bounding_box: boundingBox(r),
    place_type: osmPlaceType(r),
    importance_score: typeof r.rank?.importance === "number" ? r.rank.importance : null,
    found: true,
    ...(isCoarserMatch(r) ? { match_relaxed: true } : {}),
    confidence: typeof r.rank?.confidence === "number" ? r.rank.confidence : null,
    attribution: GEOAPIFY_ATTRIBUTION,
  };
  geocodeCache.set(cacheKey, { output: cachedOutput, fetchedAt, source: GEOAPIFY_SOURCE });

  return {
    output: cloneCachedOutput(cachedOutput, address),
    provenance: { source: GEOAPIFY_SOURCE, fetched_at: fetchedAt },
  };
});
