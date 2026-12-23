import { find as findTimeZones } from "geo-tz/all";
import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { GEOAPIFY_ATTRIBUTION, geoapifyPlaces, requireGeoapifyKey, type GeoapifyResult } from "./lib/geoapify.js";
import {
  currentWeather,
  isTimeZone,
  MET_NORWAY_ATTRIBUTION,
  MET_NORWAY_SOURCE,
  metForecast,
  summarizeDays,
} from "./lib/met-norway.js";
import { ResultCache } from "./lib/result-cache.js";

// Forecast: MET Norway (lib/met-norway.ts). Place names: Geoapify
// (lib/geoapify.ts), called only when the caller gives no coordinates. Both
// allow commercial use with the credit returned in `attribution`; until
// 2026-12-23 both came from Open-Meteo's free API, which does not.

interface GeoHit {
  name: string;
  /** Other spellings the geocoder gave for the same place. */
  otherNames?: string[];
  latitude: number;
  longitude: number;
  country_code?: string;
  country?: string;
  admin1?: string;
  admin2?: string;
  admin3?: string;
  admin4?: string;
  /** IANA time zone, when the geocoder gave a usable one. */
  timezone?: string;
  /** The geocoder says the whole text matched this place, not just part of it. */
  confident?: boolean;
}

// Common ways callers name a country that neither the geocoder's `country`
// field nor COUNTRY_CODES spells out. Keys and values are lower case; values are ISO 3166-1 alpha-2.
const COUNTRY_ALIASES: Record<string, string> = {
  uk: "gb",
  "great britain": "gb",
  britain: "gb",
  usa: "us",
  "united states of america": "us",
  america: "us",
  uae: "ae",
  turkey: "tr",
  "czech republic": "cz",
  holland: "nl",
  "south korea": "kr",
};

// The geocoder spells US first-level administrative areas this way. A state
// code may also be an ISO country code (for example CA), so callers using a
// two-letter qualifier need both interpretations considered together.
const US_STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California",
  CO: "Colorado", CT: "Connecticut", DE: "Delaware", FL: "Florida", GA: "Georgia",
  HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa",
  KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri",
  MT: "Montana", NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey",
  NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio",
  OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina",
  SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont",
  VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
  DC: "District of Columbia",
};

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ").trim();

/** Compare place names without punctuation, which geocoders often add or omit. */
const exactNameMatch = (hit: GeoHit, name: string, qualifiers: string[]): boolean => {
  const withoutPunctuation = (value: string) => norm(value)
    .replace(/[-‐‑–—]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, "")
    .replace(/\s+/g, " ")
    .trim();
  // A leading "St"/"St." and "Saint" are the same word ("St Cloud" is "Saint Cloud").
  const canonical = (value: string) => withoutPunctuation(value).replace(/^st(?= |$)/, "saint");
  const lookedUpName = canonical(name);
  return [hit.name, ...(hit.otherNames ?? [])].map(canonical).some((hitName) =>
    hitName === lookedUpName || qualifiers.some((qualifier) => hitName === `${lookedUpName} ${withoutPunctuation(qualifier)}`));
};

/** English country names to lower-case ISO 3166-1 codes, from the runtime's own CLDR data. */
const COUNTRY_CODES: ReadonlyMap<string, string> = (() => {
  const names = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  const codes = new Map<string, string>();
  for (const code of letters.flatMap((a) => letters.map((b) => a + b))) {
    const name = names.of(code);
    if (name) codes.set(norm(name), code.toLowerCase());
  }
  for (const [alias, code] of Object.entries(COUNTRY_ALIASES)) codes.set(alias, code);
  return codes;
})();

const ISO_CODES = new Set(COUNTRY_CODES.values());
const US_STATE_NAMES = new Set(Object.values(US_STATES).map(norm));

/** One comma-separated part of a place string, with postal codes removed ("Michigan 48505" → "Michigan"). */
const cleanPart = (s: string) => s.replace(/\b\d{3,}(-\d+)?\b/g, " ").replace(/\s+/g, " ").trim();

/** Does any of the caller's qualifiers ("UK", "New York City", "Ontario") name this hit's country or region? */
export function hitMatchesQualifiers(hit: GeoHit, qualifiers: string[]): boolean {
  const cc = (hit.country_code ?? "").toLowerCase();
  // Each region name also counts without a leading "the" or a trailing generic
  // word, so "Pabna" names "Pabna District" and "Netherlands" "The Netherlands".
  const names = [hit.country, hit.admin1, hit.admin2, hit.admin3, hit.admin4]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .map(norm)
    .flatMap((n) => [n, n.replace(/^the /, "").replace(/ (district|division|province|state|county|region|governorate|prefecture|municipality|city)$/, "")]);
  return qualifiers.some((raw) => {
    const q = norm(raw);
    if (!q) return false;
    if (cc && (q === cc || COUNTRY_CODES.get(q) === cc)) return true;
    // The qualifier is the name, or starts with it as whole words: "new york
    // city" names admin1 "new york". Never the other way round or in the middle,
    // so "ireland" does not name "northern ireland" and "new hampshire" does not
    // name "hampshire". Single letters never match.
    return names.some((n) => n.length > 1 && (q === n || q.startsWith(`${n} `)));
  });
}

/** The US state a two-letter qualifier names ("CA" → "California"), if any. */
const stateFor = (qualifier: string) => US_STATES[qualifier.trim().toUpperCase()];

/**
 * The hits every qualifier names. Ordinary qualifiers are applied first; then
 * each two-letter US state code is read as the state or as the country with
 * that ISO code. When both readings still have candidates the call refuses
 * rather than guess, so "Richmond, CA" refuses while "Richmond, CA, USA"
 * takes California and "Richmond, CA, Canada" takes British Columbia.
 */
function qualifiedHits(hits: GeoHit[], qualifiers: string[], input: string): GeoHit[] {
  let candidates = hits.filter((hit) => qualifiers.every((q) => stateFor(q) || hitMatchesQualifiers(hit, [q])));
  for (const qualifier of qualifiers) {
    const state = stateFor(qualifier);
    if (!state) continue;
    const code = qualifier.trim().toLowerCase();
    const stateHits = candidates.filter((hit) => (hit.country_code ?? "").toLowerCase() === "us" && norm(hit.admin1 ?? "") === norm(state));
    const countryHits = candidates.filter((hit) => (hit.country_code ?? "").toLowerCase() === code);
    if (stateHits.length && countryHits.length) {
      throw new Error(`Location "${input}" is ambiguous: "${code.toUpperCase()}" can mean a US state or a country. Write the state or country name in full, or pass latitude and longitude.`);
    }
    candidates = stateHits.length ? stateHits : countryHits;
  }
  return candidates;
}

// ── Geoapify lookups ─────────────────────────────────────────────────────────

/** Geoapify's confidence that the complete text is right, below which a differently spelled hit is not taken. */
const MIN_CONFIDENCE = 0.9;

function toGeoHit(r: GeoapifyResult & { lat: number; lon: number }): GeoHit | null {
  // The field named after the result's own level holds its name: a "city"
  // result's `city`, a "suburb" result's `suburb`.
  const fields: Record<string, unknown> = { ...r };
  const own = fields[r.result_type ?? ""];
  const names = [own, r.name].filter((v): v is string => typeof v === "string" && v.trim() !== "");
  if (names.length === 0) return null;
  return {
    name: names[0],
    otherNames: names.slice(1),
    latitude: r.lat,
    longitude: r.lon,
    country_code: r.country_code,
    country: r.country,
    admin1: r.state,
    admin2: r.county,
    admin3: r.city,
    admin4: r.district,
    timezone: isTimeZone(r.timezone?.name) ? r.timezone.name : undefined,
    confident: r.rank?.match_type === "full_match" && (r.rank.confidence ?? 0) >= MIN_CONFIDENCE,
  };
}

/** Lookups one call may make. The free plan's 3,000 a day are shared with the address tools. */
const MAX_LOOKUPS = 5;

/** "St Cloud" / "St. Cloud" → "Saint Cloud"; undefined when the first word is not "St" or "St.". */
const saintSpelling = (name: string): string | undefined => {
  const leadingSt = /^(\s*)st\.?\s+(?=\S)/i;
  return leadingSt.test(name) ? name.replace(leadingSt, "$1Saint ") : undefined;
};

/**
 * The lookups of one call. A name that starts with "St" or "St." and has no
 * hit is looked up once more with "Saint". Null once MAX_LOOKUPS is used up,
 * which is not the same as "no such place".
 */
function placeLookups() {
  const key = requireGeoapifyKey();
  let used = 0;
  const lookup = async (name: string, countryCodes?: string[]): Promise<GeoHit[] | null> => {
    if (used >= MAX_LOOKUPS) return null;
    used++;
    const results = await geoapifyPlaces(name, key, { countryCodes });
    return results.map(toGeoHit).filter((h): h is GeoHit => h !== null);
  };
  return async (name: string, countryCodes?: string[]): Promise<GeoHit[] | null> => {
    const hits = await lookup(name, countryCodes);
    const saint = saintSpelling(name);
    return hits?.length === 0 && saint ? lookup(saint, countryCodes) : hits;
  };
}

/**
 * True when the text ends in a country or US state that is not this hit's
 * ("London Japan" for London, England), or in a two-letter US state code,
 * which has to go through qualifiedHits. The longest ending decides, so
 * "Charleston West Virginia" is read as West Virginia, not Virginia.
 */
function endsInAnotherRegion(hit: GeoHit, text: string): boolean {
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  for (let n = Math.min(3, words.length - 1); n >= 1; n--) {
    const ending = words.slice(-n).join(" ");
    if (n === 1 && stateFor(ending)) return true;
    const known = COUNTRY_CODES.has(norm(ending)) || US_STATE_NAMES.has(norm(ending));
    if (known) return !hitMatchesQualifiers(hit, [ending]);
  }
  return false;
}

/**
 * The hit for text read as one place name: the first one if it carries that
 * name, or if the geocoder is confident of the whole text ("München" is
 * Munich); otherwise the first that carries the name.
 */
function wholeTextHit(hits: GeoHit[], text: string): GeoHit | undefined {
  const [first] = hits;
  if (first?.confident && !text.includes(",") && !endsInAnotherRegion(first, text)) return first;
  return hits.find((hit) => exactNameMatch(hit, text, []));
}

/**
 * Callers overwhelmingly write "place, region, country". Geoapify reads such
 * text, but answers with its nearest guess when nothing fits, so its answer is
 * never taken on trust: a qualified string is split, the leading part must
 * name the hit, and the hit's country or regions must match every later part.
 * If none does, the call refuses rather than returning weather for a
 * different place of that name.
 */
async function findPlace(city: string): Promise<GeoHit> {
  const lookup = placeLookups();
  const direct = (await lookup(city)) ?? [];
  const whole = wholeTextHit(direct, city);
  if (whole) return whole;

  const notFound = () => new Error(`Location "${city}" not found.`);
  const noneIn = (name: string, region: string) =>
    new Error(`Location "${city}" not found: places named "${name}" exist, but none in ${region}. Pass latitude and longitude for an exact location.`);

  /**
   * The hit called `name` that every qualifier names. The first lookup's hits
   * are tried before a new lookup, except when a two-letter code is the only
   * qualifier and could be a US state or a country: then both countries are
   * searched, so that qualifiedHits sees both readings.
   */
  const qualified = async (name: string, qualifiers: string[], allowOtherSpelling: boolean) => {
    const pick = (hits: GeoHit[]) =>
      qualifiedHits(hits.filter((hit) => exactNameMatch(hit, name, qualifiers)), qualifiers, city)[0]
      ?? (allowOtherSpelling ? qualifiedHits(hits.filter((hit) => hit.confident), qualifiers, city)[0] : undefined);
    const twoReadings = qualifiers.every(stateFor)
      ? qualifiers.map((q) => q.trim().toLowerCase()).filter((q) => ISO_CODES.has(q))
      : [];
    if (twoReadings.length === 0) {
      const match = pick(direct);
      if (match) return { match, nameExists: true };
    }
    const found = await lookup(name, twoReadings.length ? ["us", ...twoReadings] : undefined);
    // Out of lookups: one reading may be missing, so nothing is taken.
    if (found === null) return { match: undefined, nameExists: false };
    const pool = [...direct, ...found];
    return { match: pick(pool), nameExists: pool.some((hit) => exactNameMatch(hit, name, qualifiers)) };
  };

  const parts = city.split(",").map(cleanPart).filter(Boolean);

  if (parts.length >= 2) {
    // Only the leading part is looked up. Looking up a later part on its own
    // ("Georgia" out of "Twiggs County, Georgia, USA") finds a different
    // place of that name, so it is never done.
    const [name, ...qualifiers] = parts;
    const { match, nameExists } = await qualified(name, qualifiers, true);
    if (match) return match;
    throw nameExists ? noneIn(name, qualifiers.join(", ")) : notFound();
  }

  // "Springfield, 62701" named a region by postcode; guessing the top
  // Springfield would ignore it, so that refuses.
  if (parts.length === 0 || city.includes(",")) throw notFound();

  // A postcode without a comma ("Flint 48505") is dropped. Compared with
  // spaces collapsed, so input that differs only by spacing ("New  York")
  // does not repeat the same lookup.
  const [text] = parts;
  if (text !== city.replace(/\s+/g, " ").trim()) {
    const bare = wholeTextHit(direct, text) ?? wholeTextHit((await lookup(text)) ?? [], text);
    if (bare) return bare;
  }

  // Some callers append "City" to an unambiguous city name, while the
  // geocoder stores the place without that suffix. The returned name must be
  // exact so a related municipality is never substituted.
  const words = text.split(" ");
  const endsInCity = words.length > 1 && norm(words.at(-1)!) === "city";
  if (endsInCity) {
    const name = words.slice(0, -1).join(" ");
    const match = (await lookup(name))?.find((hit) => exactNameMatch(hit, name, []));
    if (match) return match;
  }

  // Try the last one, two, then three words as a country or region. Each
  // hit is accepted only when the qualifier identifies it.
  let mismatch: Error | undefined;
  for (let n = endsInCity ? 2 : 1; n <= Math.min(3, words.length - 1); n++) {
    const name = words.slice(0, -n).join(" ");
    const qualifier = words.slice(-n).join(" ");
    const { match, nameExists } = await qualified(name, [qualifier], false);
    if (match) return match;
    if (nameExists) mismatch ??= noneIn(name, qualifier);
  }
  throw mismatch ?? notFound();
}

/**
 * Answers by the place text alone, so a repeated question costs no lookup.
 * A refusal is kept for minutes only: it cost up to MAX_LOOKUPS and nobody
 * paid for it, but the place may only have been missing for a moment.
 */
const placeCache = new ResultCache<GeoHit | { refusal: string }>({
  ttlMs: 24 * 60 * 60 * 1000,
  maxEntries: 1000,
  now: () => Date.now(),
});
const REFUSAL_TTL_MS = 15 * 60 * 1000;

export function clearPlaceCacheForTest(): void {
  placeCache.clear();
}

async function resolvePlace(city: string): Promise<GeoHit> {
  const key = city.toLowerCase().replace(/\s+/g, " ").trim();
  const known = placeCache.get(key);
  if (known && !("refusal" in known.value)) return known.value;
  if (known && "refusal" in known.value && known.ageMs < REFUSAL_TTL_MS) throw new Error(known.value.refusal);
  try {
    const place = await findPlace(city);
    placeCache.set(key, place);
    return place;
  } catch (err) {
    // Only findPlace's own refusals; never an upstream failure or a missing key.
    if (err instanceof Error && err.message.startsWith('Location "')) placeCache.set(key, { refusal: err.message });
    throw err;
  }
}

// ── The tool ─────────────────────────────────────────────────────────────────

const TIME_ZONE_ATTRIBUTION =
  "Time zone boundaries © OpenStreetMap contributors (https://www.openstreetmap.org/copyright)";

/** The time zone at a point, from boundary data shipped with the server; no request is made. */
function timeZoneAt(latitude: number, longitude: number): string {
  const zone = findTimeZones(latitude, longitude).find(isTimeZone);
  if (!zone) throw new Error(`No time zone is known for ${latitude}, ${longitude}.`);
  return zone;
}

/** A coordinate given as a number or numeric text; NaN when absent. Blank text is absent, not zero. */
function coordinate(...candidates: unknown[]): number {
  const value = candidates.find((v) => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === ""));
  return typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
}

function assertInRange(latitude: number, longitude: number): void {
  if (Math.abs(latitude) > 90) {
    throw inputRefusal(
      "'latitude' must be between -90 and 90.",
      "latitude",
      "Send 'latitude' in decimal degrees, from -90 to 90.",
    );
  }
  if (Math.abs(longitude) > 180) {
    throw inputRefusal(
      "'longitude' must be between -180 and 180.",
      "longitude",
      "Send 'longitude' in decimal degrees, from -180 to 180.",
    );
  }
}

registerCapability("weather-lookup", async (input: CapabilityInput) => {
  let lat = coordinate(input.latitude, input.lat);
  let lon = coordinate(input.longitude, input.lon, input.lng);
  const city = [input.city, input.location, input.place, input.task]
    .find((value): value is string => typeof value === "string" && value.trim().length > 0)
    ?.trim() ?? "";

  let timezone: string | undefined;
  let geocoded = false;

  // Geocode the place name only if no coordinates were provided
  if ((isNaN(lat) || isNaN(lon)) && city) {
    if (city.length > 500) {
      throw inputRefusal("'city' must be 500 characters or fewer.", "city", "Send 'city' as a place name such as Stockholm, Sweden.");
    }
    const place = await resolvePlace(city);
    lat = place.latitude;
    lon = place.longitude;
    timezone = place.timezone;
    geocoded = true;
  }

  if (isNaN(lat) || isNaN(lon)) {
    throw new Error("'city' (location name) or 'latitude'/'longitude' is required.");
  }
  assertInRange(lat, lon);

  timezone ??= timeZoneAt(lat, lon);
  const { steps, fetchedAt } = await metForecast(lat, lon);
  const now = Date.now();
  const attribution = [MET_NORWAY_ATTRIBUTION, geocoded ? GEOAPIFY_ATTRIBUTION : TIME_ZONE_ATTRIBUTION].join(" ");

  return {
    output: {
      location: city || `${lat}, ${lon}`,
      coordinates: { latitude: lat, longitude: lon },
      timezone,
      current: currentWeather(steps, now),
      forecast_7day: summarizeDays(steps, timezone, now),
      attribution,
    },
    provenance: { source: MET_NORWAY_SOURCE, fetched_at: fetchedAt, attribution },
  };
});
