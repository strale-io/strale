import { registerCapability, type CapabilityInput } from "./index.js";
import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { GEOAPIFY_ATTRIBUTION, geoapifyPlaces, requireGeoapifyKey, type GeoapifyResult } from "./lib/geoapify.js";
import {
  currentWeather,
  hourlyForecast,
  MAX_FORECAST_HOURS,
  MET_NORWAY_ATTRIBUTION,
  MET_NORWAY_SOURCE,
  metForecast,
  summarizeDays,
} from "./lib/met-norway.js";
import { ResultCache } from "./lib/result-cache.js";
import { isTimeZone, timeZoneAt } from "./lib/time-zone-at.js";
import { US_STATES } from "./lib/us-states.js";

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
  /** The geocoder's result_type: "city", "state", "country" and so on. */
  level?: string;
  /** The geocoder says the whole text matched this place, not just part of it. */
  confident?: boolean;
  /** The geocoder's confidence in the match is below MIN_NAME_CONFIDENCE, or it gave none. */
  uncertain?: boolean;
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

/** A region name in the forms callers use: without a leading "the" or a trailing generic word. */
const regionNames = (name: string): string[] => {
  const n = norm(name);
  return [n, n.replace(/^the /, "").replace(/ (district|division|province|state|county|region|governorate|prefecture|municipality|city)$/, "")];
};

/** Does any of the caller's qualifiers ("UK", "New York City", "Ontario") name this hit's country or region? */
export function hitMatchesQualifiers(hit: GeoHit, qualifiers: string[]): boolean {
  const cc = (hit.country_code ?? "").toLowerCase();
  // Each region name also counts without a leading "the" or a trailing generic
  // word, so "Pabna" names "Pabna District" and "Netherlands" "The Netherlands".
  const names = [hit.country, hit.admin1, hit.admin2, hit.admin3, hit.admin4]
    .filter((v): v is string => typeof v === "string" && v.length > 0)
    .flatMap(regionNames);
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

// "Ambiguous " and "No confident " open the messages that count as refusals
// (lib/capability-refusal.ts), so that a run of vague names cannot open the
// circuit breaker for everyone.
const placeRefusal = (message: string, fix: string) =>
  new CapabilityRefusalError(`${message} ${fix}`, { field: "city", fix });

/** A country, state or county, whose coordinates are its middle and not a town's. */
const isRegion = (hit: GeoHit): boolean => ["country", "state", "county"].includes(hit.level ?? "");

const SETTLEMENTS = ["city", "town", "village"];

/**
 * Does a settlement stand in for the state or country whose name it shares?
 * New York City does for New York, and Singapore's city for the country.
 * Norway, Maine does not for Norway. Many US states share their name with a
 * small town in another state (California, Pennsylvania), so there the town
 * has to be in the state, except for Washington, which mostly means D.C.
 */
function standsInFor(town: GeoHit, region: GeoHit): boolean {
  if (norm(town.country_code ?? "") !== norm(region.country_code ?? "")) return false;
  const state = norm(region.name);
  return !US_STATE_NAMES.has(state) || state === "washington" || norm(town.admin1 ?? "") === state;
}

/**
 * `hit`, or the settlement of the same name when `hit` is a state or country,
 * whose coordinates are its middle. `named` are the hits that carry the name
 * the caller gave.
 */
function townRather(hit: GeoHit | undefined, named: GeoHit[], accepted: (hit: GeoHit) => boolean): GeoHit | undefined {
  if (!hit || !named.includes(hit) || !["state", "country"].includes(hit.level ?? "")) return hit;
  return named.find((other) => SETTLEMENTS.includes(other.level ?? "") && accepted(other) && standsInFor(other, hit)) ?? hit;
}

/** Is this hit only the region the text ends in: Ontario for "Toronto Ontario"? */
const isTrailingRegion = (hit: GeoHit, text: string): boolean =>
  isRegion(hit) && regionNames(hit.name).some((n) => norm(text).endsWith(` ${n}`));

/** Is this hit the very place a qualifier names: the country itself for "Perth, Australia"? */
function isQualifierItself(hit: GeoHit, qualifier: string): boolean {
  const country = COUNTRY_CODES.get(norm(qualifier)) ?? norm(qualifier);
  if (hit.level === "country" && country === (hit.country_code ?? "").toLowerCase()) return true;
  const spellings = [...regionNames(qualifier), ...regionNames(stateFor(qualifier) ?? "")];
  return [hit.name, ...(hit.otherNames ?? [])].flatMap(regionNames).some((n) => n !== "" && spellings.includes(n));
}

/** Does a qualifier name a region of this hit, and not only its country? */
const regionConfirmed = (hit: GeoHit, qualifiers: string[]): boolean =>
  qualifiers.some((q) => hitMatchesQualifiers({ ...hit, country: undefined, country_code: undefined }, [q])
    || norm(stateFor(q) ?? "-") === norm(hit.admin1 ?? ""));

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
      throw placeRefusal(
        `Ambiguous location "${input}": "${code.toUpperCase()}" can mean a US state or a country.`,
        "Write the state or country name in full, or pass latitude and longitude.",
      );
    }
    candidates = stateHits.length ? stateHits : countryHits;
  }
  return candidates;
}

// ── Geoapify lookups ─────────────────────────────────────────────────────────

/** Geoapify's confidence that the complete text is right, below which a differently spelled hit is not taken. */
const MIN_CONFIDENCE = 0.9;

/**
 * Geoapify's confidence below which even a hit of the right name is refused,
 * unless the caller also named its region. Geoapify's own example code
 * declines below 0.2 and accepts from 0.95 up.
 */
const MIN_NAME_CONFIDENCE = 0.5;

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
    level: r.result_type,
    uncertain: !((r.rank?.confidence ?? 0) >= MIN_NAME_CONFIDENCE),
    confident: r.rank?.match_type === "full_match" && (r.rank.confidence ?? 0) >= MIN_CONFIDENCE,
  };
}

interface MatchedPlace {
  name: string;
  region: string | null;
  country: string | null;
  /** The geocoder's level: "city", "state", "country" and so on. */
  place_type: string | null;
}

/** The place a name was matched to, as the caller sees it. */
function matchedPlace(hit: GeoHit): MatchedPlace {
  // A state's own `state` field, or a county's `county`, is its own name.
  const above = { country: undefined, state: undefined, county: hit.admin1 };
  const region = isRegion(hit) ? above[hit.level as keyof typeof above] : hit.admin1 ?? hit.admin2;
  return { name: hit.name, region: region || null, country: hit.country || null, place_type: hit.level || null };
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
 * True when the end of the text names a region and this hit is not the place
 * in it: the hit lies elsewhere ("London Japan" for London, England), or is
 * itself a region ("Perth Australia" for Australia). Also true for a two-letter
 * US state code, which has to go through qualifiedHits. The longest ending
 * decides, so "Charleston West Virginia" is read as West Virginia, not Virginia.
 */
function missesNamedRegion(hit: GeoHit, text: string): boolean {
  if (COUNTRY_CODES.has(norm(text))) return false;
  if (isTrailingRegion(hit, text)) return true;
  const words = text.replace(/\s+/g, " ").trim().split(" ");
  for (let n = Math.min(3, words.length - 1); n >= 1; n--) {
    const ending = words.slice(-n).join(" ");
    if (n === 1 && stateFor(ending)) return true;
    const known = COUNTRY_CODES.has(norm(ending)) || US_STATE_NAMES.has(norm(ending));
    if (known) return isRegion(hit) || isQualifierItself(hit, ending) || !hitMatchesQualifiers(hit, [ending]);
  }
  return false;
}

/**
 * The hit for text read as one place name: the first one if it carries that
 * name, or if the geocoder is confident of the whole text ("München" is
 * Munich); otherwise the first that carries the name. A settlement goes before
 * a state or country when both carry it.
 */
function wholeTextHit(hits: GeoHit[], text: string): GeoHit | undefined {
  const [first] = hits;
  const named = hits.filter((hit) => exactNameMatch(hit, text, []));
  const best = first?.confident && !text.includes(",") && !missesNamedRegion(first, text) ? first : named[0];
  return townRather(best, named, (hit) => !hit.uncertain);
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
  /** The best match for a plain name, refused when the geocoder is not sure of it. */
  const sure = (hit: GeoHit): GeoHit => {
    if (!hit.uncertain) return hit;
    const { name, region, country } = matchedPlace(hit);
    throw placeRefusal(
      `No confident match for location "${city}": the closest is ${[name, region, country].filter(Boolean).join(", ")}.`,
      "Add a region or country, or pass latitude and longitude.",
    );
  };

  const direct = (await lookup(city)) ?? [];
  const whole = wholeTextHit(direct, city);
  // With a comma the later parts still have to be checked against the hit.
  if (whole && !(whole.uncertain && city.includes(","))) return sure(whole);

  const notFound = () => new Error(`Location "${city}" not found.`);
  const noneIn = (name: string, region: string) =>
    new Error(`Location "${city}" not found: places named "${name}" exist, but none in ${region}. Pass latitude and longitude for an exact location.`);

  /**
   * The hit called `name` that every qualifier names. The first lookup's hits
   * are tried before a new lookup, except when a two-letter code is the only
   * qualifier and could be a US state or a country: then both countries are
   * searched, so that qualifiedHits sees both readings.
   *
   * The region a qualifier names is not the place in it, so "New York, New
   * York" takes the state only when no town of that name is found. A hit with
   * another spelling is never the qualifier's own region, and a country, state
   * or county is taken so only from a lookup of the name alone ("Bayern").
   * No other spelling is taken once a hit in the right region carries the name
   * itself: "Singapore, Singapore" is not Bedok, a suburb of it.
   */
  const qualified = async (name: string, qualifiers: string[], allowOtherSpelling: boolean) => {
    const within = (hits: GeoHit[]) => qualifiedHits(hits, qualifiers, city);
    const isItself = (hit: GeoHit) => qualifiers.some((q) => isQualifierItself(hit, q));
    const named = (hits: GeoHit[]) => within(hits.filter((hit) => exactNameMatch(hit, name, qualifiers)));
    const accepted = (hit: GeoHit) => !hit.uncertain || regionConfirmed(hit, qualifiers);
    const townNamed = (hits: GeoHit[]) => named(hits).filter((hit) => !(isRegion(hit) && isItself(hit)));
    const town = (hits: GeoHit[]) => townRather(townNamed(hits).find(accepted), townNamed(hits), accepted);
    const otherSpelling = (hits: GeoHit[], seen: GeoHit[]) =>
      allowOtherSpelling && named(seen).length === 0 ? within(hits.filter((hit) => hit.confident && !isItself(hit) && !isTrailingRegion(hit, city)))[0] : undefined;

    const twoReadings = qualifiers.every(stateFor)
      ? qualifiers.map((q) => q.trim().toLowerCase()).filter((q) => ISO_CODES.has(q))
      : [];
    if (twoReadings.length === 0) {
      const match = town(direct) ?? otherSpelling(direct.filter((hit) => !isRegion(hit)), direct);
      if (match) return { match, nameExists: true };
    }
    const found = await lookup(name, twoReadings.length ? ["us", ...twoReadings] : undefined);
    // Out of lookups: one reading may be missing, so nothing is taken.
    if (found === null) return { match: undefined, nameExists: false };
    const pool = [...direct, ...found];
    const best = town(pool)
      ?? otherSpelling([...direct.filter((hit) => !isRegion(hit)), ...found], pool)
      ?? named(pool)[0];
    return {
      match: best && (accepted(best) ? best : sure(best)),
      nameExists: pool.some((hit) => exactNameMatch(hit, name, qualifiers)),
    };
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
    const first = wholeTextHit(direct, text);
    const bare = first && !first.uncertain ? first : wholeTextHit((await lookup(text)) ?? [], text) ?? first;
    if (bare) return sure(bare);
  }

  // Some callers append "City" to an unambiguous city name, while the
  // geocoder stores the place without that suffix. The returned name must be
  // exact so a related municipality is never substituted.
  const words = text.split(" ");
  const endsInCity = words.length > 1 && norm(words.at(-1)!) === "city";
  if (endsInCity) {
    const name = words.slice(0, -1).join(" ");
    const named = (await lookup(name))?.filter((hit) => exactNameMatch(hit, name, [])) ?? [];
    const match = townRather(named[0], named, (hit) => !hit.uncertain);
    if (match) return sure(match);
  }

  // Try the last one, two, then three words as a country or region. Each
  // hit is accepted only when the qualifier identifies it.
  let mismatch: Error | undefined;
  for (let n = endsInCity ? 2 : 1; n <= Math.min(3, words.length - 1); n++) {
    const name = words.slice(0, -n).join(" ");
    const qualifier = words.slice(-n).join(" ");
    const { match, nameExists } = await qualified(name, [qualifier], COUNTRY_CODES.has(norm(qualifier)));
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
const placeCache = new ResultCache<GeoHit | { refusal: Error }>({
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
  if (known && "refusal" in known.value && known.ageMs < REFUSAL_TTL_MS) throw known.value.refusal;
  try {
    const place = await findPlace(city);
    placeCache.set(key, place);
    return place;
  } catch (err) {
    // Only findPlace's own refusals; never an upstream failure or a missing key.
    if (err instanceof Error && /^(Location|Ambiguous location|No confident match for location) "/.test(err.message)) {
      placeCache.set(key, { refusal: err });
    }
    throw err;
  }
}

// ── The tool ─────────────────────────────────────────────────────────────────

const TIME_ZONE_ATTRIBUTION =
  "Time zone boundaries © OpenStreetMap contributors (https://www.openstreetmap.org/copyright)";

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

/** "59.33, 18.07" where a place name was expected. Decimals are required, so a postcode or a pair of whole numbers is never read as a position. */
const COORDINATE_PAIR = /^\(?\s*([+-]?\d{1,3}\.\d+)\s*[,;]\s*([+-]?\d{1,3}\.\d+)\s*\)?$/;

const DEFAULT_FORECAST_HOURS = 24;

/** How many hours of the hourly forecast to return. */
function forecastHours(value: unknown): number {
  if (value === undefined || value === null || value === "") return DEFAULT_FORECAST_HOURS;
  const hours = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(hours) || hours < 0 || hours > MAX_FORECAST_HOURS) {
    throw inputRefusal(
      `'hours' must be a whole number from 0 to ${MAX_FORECAST_HOURS}.`,
      "hours",
      `Send 'hours' as a whole number from 0 to ${MAX_FORECAST_HOURS}, or leave it out for ${DEFAULT_FORECAST_HOURS}.`,
    );
  }
  return hours;
}

registerCapability("weather-lookup", async (input: CapabilityInput) => {
  const hours = forecastHours(input.hours);
  let lat = coordinate(input.latitude, input.lat);
  let lon = coordinate(input.longitude, input.lon, input.lng);
  const city = [input.city, input.location, input.place, input.task, input.query, input.q]
    .find((value): value is string => typeof value === "string" && value.trim().length > 0)
    ?.trim() ?? "";

  let timezone: string | undefined;
  let matched: MatchedPlace | null = null;

  if (isNaN(lat) || isNaN(lon)) {
    const pair = COORDINATE_PAIR.exec(city);
    if (pair) [lat, lon] = [Number(pair[1]), Number(pair[2])];
  }

  // Geocode the place name only if no coordinates were provided
  if ((isNaN(lat) || isNaN(lon)) && city) {
    if (city.length > 500) {
      throw inputRefusal("'city' must be 500 characters or fewer.", "city", "Send 'city' as a place name such as Stockholm, Sweden.");
    }
    const place = await resolvePlace(city);
    lat = place.latitude;
    lon = place.longitude;
    timezone = place.timezone;
    matched = matchedPlace(place);
  }

  if (isNaN(lat) || isNaN(lon)) {
    throw new Error("'city' (location name) or 'latitude'/'longitude' is required.");
  }
  assertInRange(lat, lon);

  timezone ??= timeZoneAt(lat, lon);
  const { steps, fetchedAt } = await metForecast(lat, lon);
  const now = Date.now();
  const attribution = [MET_NORWAY_ATTRIBUTION, matched ? GEOAPIFY_ATTRIBUTION : TIME_ZONE_ATTRIBUTION].join(" ");

  return {
    output: {
      location: city || `${lat}, ${lon}`,
      matched_place: matched,
      coordinates: { latitude: lat, longitude: lon },
      timezone,
      current: currentWeather(steps, now),
      forecast_hourly: hourlyForecast(steps, timezone, now, hours),
      forecast_7day: summarizeDays(steps, timezone, now),
      attribution,
    },
    provenance: { source: MET_NORWAY_SOURCE, fetched_at: fetchedAt, attribution },
  };
});
