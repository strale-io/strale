import { registerCapability, type CapabilityInput } from "./index.js";
import { nominatimThrottle } from "./address-validate.js";
import { ResultCache } from "./lib/result-cache.js";
import { inputRefusal } from "../lib/capability-refusal.js";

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
    /** True when the address was only found after dropping its leading detail. */
    match_relaxed?: boolean;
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

/** The same address with its first comma-separated part removed, at most twice. */
export function relaxedQueries(address: string): string[] {
  const segments = address.split(",").map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  for (let drop = 1; drop <= 2 && segments.length - drop >= 2; drop++) {
    out.push(segments.slice(drop).join(", "));
  }
  return out;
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

  const search = async (q: string): Promise<any[]> => {
    await nominatimThrottle();
    const params = new URLSearchParams({ q, format: "jsonv2", addressdetails: "1", limit: "1" });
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
    return (await res.json()) as any[];
  };

  let results = await search(address);
  let relaxed = false;
  // A house number or unit Nominatim does not know hides the street behind it.
  // Try the address without its leading detail before saying "not found"; the
  // answer says so (match_relaxed), so nobody mistakes a street for a doorstep.
  if (results.length === 0) {
    for (const q of relaxedQueries(address)) {
      results = await search(q);
      if (results.length > 0) { relaxed = true; break; }
    }
  }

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
    ...(relaxed ? { match_relaxed: true } : {}),
  };
  geocodeCache.set(cacheKey, { output: cachedOutput, fetchedAt });

  return {
    output: cloneCachedOutput(cachedOutput, address),
    provenance: { source: "openstreetmap-nominatim", fetched_at: fetchedAt },
  };
});
