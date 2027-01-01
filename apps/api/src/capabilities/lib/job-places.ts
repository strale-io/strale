/**
 * The countries a job's published location names, for company-open-jobs.
 *
 * Job boards give a place as free text ("San Francisco, CA • New York, NY",
 * "Remote - US", "Berlin"). A country is returned only when the text settles
 * it. Two letters after a city can be a US state or a country ("Dover, DE" and
 * "Leipzig, DE"). For every such code the city must be known (state-codes.ts),
 * and the country is otherwise left open. A job whose country stays open is
 * counted as such, never guessed.
 */
import { COUNTRIES, resolveCountryAlpha2, resolveCountryName } from "./iso-3166.js";
import { countryOfCityAndCode, GEORGIAN_CITIES } from "./state-codes.js";
import { US_STATES } from "./us-states.js";

const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/\u2019/g, "'").toLowerCase().trim();

/** Large job cities that are not capitals, and capitals under another common spelling. */
const CITIES: Record<string, string> = {
  US: "new york|new york city|nyc|sf|san francisco|south san francisco|san diego|dallas|houston|sf bay area|san francisco bay area|bay area|los angeles|seattle|chicago|boston|austin|denver|atlanta|miami|philadelphia|washington dc|washington, d.c.|palo alto|mountain view|menlo park|brooklyn",
  CA: "toronto|vancouver|montreal|calgary",
  GB: "manchester|edinburgh|glasgow|bristol|leeds",
  DE: "munich|munchen|hamburg|frankfurt|frankfurt am main|cologne|koln|dusseldorf|stuttgart|leipzig",
  FR: "lyon|toulouse|marseille|nantes|lille",
  ES: "barcelona|valencia|malaga|seville",
  IT: "milan|milano|turin|roma",
  NL: "rotterdam|utrecht|eindhoven|the hague|den haag",
  SE: "gothenburg|goteborg|malmo",
  DK: "aarhus|kobenhavn",
  CH: "zurich|geneva|basel|lausanne",
  PL: "krakow|wroclaw|gdansk|warszawa|poznan",
  PT: "porto|lisboa",
  BE: "antwerp|ghent|bruxelles",
  CZ: "brno|praha",
  IN: "bangalore|bengaluru|mumbai|delhi|gurgaon|gurugram|hyderabad|chennai|pune|noida",
  IL: "tel aviv|tel aviv-yafo|haifa|herzliya",
  AU: "sydney|melbourne|brisbane|perth",
  BR: "sao paulo|rio de janeiro",
  AE: "dubai",
  CN: "shanghai|shenzhen|guangzhou",
  JP: "osaka",
  CO: "medellin",
  MX: "cdmx|guadalajara|monterrey",
  UA: "lviv",
  VN: "ho chi minh city",
  PK: "karachi|lahore",
  MA: "casablanca|marrakesh|marrakech|tangier",
  TN: "sfax|sousse",
  ID: "bandung|surabaya|denpasar|yogyakarta",
  MT: "sliema|st julian's|gzira|birkirkara",
};

/** Capitals that share their name with well-known places elsewhere. */
const SHARED_CAPITALS = new Set(["san jose", "georgetown", "victoria", "kingston", "hamilton", "santiago", "saint john's", "st. john's"]);

const CITY_COUNTRY = new Map<string, string>();
for (const c of COUNTRIES) {
  const capital = fold(c.capital);
  if (capital && !SHARED_CAPITALS.has(capital)) CITY_COUNTRY.set(capital, c.alpha_2);
}
for (const [code, names] of Object.entries(CITIES)) for (const name of names.split("|")) CITY_COUNTRY.set(name, code);

const US_STATE_NAMES = new Set([...Object.values(US_STATES).map(fold), "d.c."]);
const PROVINCES: Record<string, string> = {
  ...Object.fromEntries("ON BC QC AB MB NB NS SK".split(" ").map((code) => [code.toLowerCase(), "CA"])),
  ontario: "CA", "british columbia": "CA", quebec: "CA", alberta: "CA", manitoba: "CA", "nova scotia": "CA", saskatchewan: "CA",
  nsw: "AU", vic: "AU", qld: "AU", "new south wales": "AU", queensland: "AU",
};

/** "Greater Boston", "Denver Metro Area" and "Downtown Chicago" are the city for this purpose. */
const cityName = (part: string) => fold(part).replace(/^(?:greater|downtown|metro) /, "").replace(/ (?:metro(?:politan)?(?: area)?|area|hq|office)$/, "");

/** On its own, or after "Remote", a code that is also a US state says too little. Boards do use DE and IN for the country. */
const CLEAR_ALONE = new Set(["DE", "IN"]);

/** The country of "City, XX", where XX is two capital letters. Null when it is not settled. */
function countryOfCode(before: string[], code: string): string | null {
  const ownCountry = resolveCountryAlpha2(code);
  if (!before.length) return code in US_STATES && ownCountry && !CLEAR_ALONE.has(code) ? null : ownCountry ?? PROVINCES[code.toLowerCase()] ?? null;
  // "London, Ontario, CA" is Canada, and "Ontario, CA" is a city in California.
  if (before.length > 1 && ownCountry && before.slice(1).some((part) => Object.hasOwn(PROVINCES, fold(part)) && PROVINCES[fold(part)] === ownCountry)) return ownCountry;
  // The part next to the code first: "Building 5, Boulder, CO".
  for (const part of before.map(cityName).reverse()) {
    const country = countryOfCityAndCode(part, code);
    if (country) return country;
    // "Chisinau, MD" is Moldova; "Vienna, VA" is settled by the pair above.
    if (ownCountry && CITY_COUNTRY.get(part) === ownCountry) return ownCountry;
  }
  if (code in US_STATES) return ownCountry ? null : "US";
  return ownCountry ?? PROVINCES[code.toLowerCase()] ?? null;
}

/** One place such as "Paris, France". Null when its country is not settled. */
function countryOfPlace(place: string): string | null {
  const parts = place.split(",").map((p) => p.trim()).filter(Boolean);
  const last = parts.at(-1);
  if (!last) return null;
  const before = parts.slice(0, -1);

  if (/^[A-Z]{2}$/.test(last) && !CITY_COUNTRY.has(fold(last))) return countryOfCode(before, last);
  if (/^[A-Z]{3}$/.test(last)) return resolveCountryAlpha2(last) ?? PROVINCES[last.toLowerCase()] ?? CITY_COUNTRY.get(fold(last)) ?? null;

  const name = fold(last);
  // Georgia is a country and a US state.
  if (name === "georgia") {
    const cities = before.map(cityName);
    if (cities.some((city) => GEORGIAN_CITIES.has(city))) return "GE";
    return before.some((part) => /^(?:US|USA)$/.test(part) || resolveCountryName(part) === "US") || cities.some((city) => countryOfCityAndCode(city, "GA") === "US") ? "US" : null;
  }
  const country = resolveCountryName(last);
  if (country) return country;
  if (US_STATE_NAMES.has(name) && (parts.length > 1 || !CITY_COUNTRY.has(name))) return "US";
  return (Object.hasOwn(PROVINCES, name) ? PROVINCES[name]! : null) ?? CITY_COUNTRY.get(name) ?? null;
}

const REGIONS = new Set(["europe", "asia", "africa", "north america", "south america", "latin america", "middle east", "scandinavia", "bay area"]);

/** Whether a name is a place: a known city, state, country or part of the world. */
export const isPlace = (name: string): boolean => {
  const plain = fold(name);
  return CITY_COUNTRY.has(plain) || SHARED_CAPITALS.has(plain) || US_STATE_NAMES.has(plain) || REGIONS.has(plain) || (plain.length > 3 && Object.hasOwn(PROVINCES, plain)) || resolveCountryName(name) !== null;
};

const SEPARATORS = /\s*[•;|/]\s*|\s+(?:or|and|&)\s+/i;
const WORK_MODE = /\b(?:fully\s+)?(?:remote|hybrid|on-?site|in-?office|anywhere)\b(?:\s+(?:in|within|from))?/gi;

const KNOWN = (part: string) => CITY_COUNTRY.get(fold(part)) ?? (/^georgia$/i.test(part) ? null : resolveCountryName(part));

const NOT_ONLY_A_COUNTRY = (code: string) => code in US_STATES || code.toLowerCase() in PROVINCES;

/**
 * "US, Canada" and "London, UK, Germany" name several countries. A code that
 * is also a state ("DE, FR") counts only beside two clear countries, or where
 * the entry starts with a code, which no city does.
 */
function listedCountries(parts: string[]): string[] {
  const clear = new Set<string>(), unsure = new Set<string>();
  for (const part of parts) {
    const isCode = /^(?:[A-Z]{2}|USA)$/.test(part);
    const country = isCode ? resolveCountryAlpha2(part) : resolveCountryName(part);
    if (country) ((isCode && NOT_ONLY_A_COUNTRY(part)) || /^georgia$/i.test(part) ? unsure : clear).add(country);
  }
  const startsWithCode = /^[A-Z]{2}$/.test(parts[0]!) && [...clear].some((country) => country !== "US");
  const all = clear.size > 1 || startsWithCode ? new Set([...clear, ...unsure]) : clear;
  return all.size > 1 ? [...all] : [];
}

/** The countries of one entry, which is a place ("Paris, France") or a list ("Seattle, Toronto, London"). */
function countriesOfEntry(entry: string): string[] {
  const parts = entry.split(",").map((p) => p.replace(/^[\s–—-]+|[\s–—-]+$/g, "")).filter(Boolean);
  if (parts.length > 1) {
    const listed = listedCountries(parts);
    if (listed.length) return listed;
  }
  // "Paris, Texas" has one known city; two or more make a list, whose unknown parts stay open.
  const cityLast = parts.length === 2 && CITY_COUNTRY.has(fold(parts[1]!)) && !resolveCountryName(parts[1]!);
  if (parts.length > 1 && (cityLast || parts.filter((part) => CITY_COUNTRY.has(fold(part))).length > 1)) {
    const known = parts.map(KNOWN).filter((c): c is string => c !== null);
    if (known.length) return known;
  }
  const country = countryOfPlace(entry);
  if (country) return [country];
  // "US - Chicago", "US-SF", "MX- Mexico City", "Chicago - Illinois".
  const sides = entry.split(/\s*[–—-]\s*/).filter(Boolean);
  if (sides.length < 2) return [];
  const found = KNOWN(sides.at(-1)!) ?? (/^(?:US|USA|UK)$/.test(sides[0]!) ? resolveCountryAlpha2(sides[0]!) : KNOWN(sides[0]!)) ?? countryOfPlace(sides.at(-1)!);
  return found ? [found] : [];
}

/** Every country the text settles. Empty when it settles none. */
export function countriesIn(text: string): string[] {
  // "Trinidad and Tobago" and the like hold a word the list is split on.
  const whole = countryOfPlace(text);
  if (whole && !text.includes(",")) return [whole];
  const countries = new Set<string>();
  for (const segment of text.split(SEPARATORS)) {
    const entry = segment.replace(WORK_MODE, " ").replace(/[()[\]:]/g, " ").replace(/\bthe\s+(?=U)/gi, "").replace(/\s+/g, " ")
      .replace(/^[\s,–—-]+|[\s,–—-]+$/g, "").replace(/,[\s,–—-]*,/g, ",").replace(/,\s*[–—-]\s*/g, ", ");
    if (entry) for (const country of countriesOfEntry(entry)) countries.add(country);
  }
  return [...countries];
}
