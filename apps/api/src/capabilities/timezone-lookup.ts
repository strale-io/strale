import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { ALL_ISO_IDENTIFIERS, resolveCountryAlpha2 } from "./lib/iso-3166.js";
import { timeZoneAt } from "./lib/time-zone-at.js";

// Zones, offsets and daylight saving all come from the IANA time zone database
// that ships with Node.js, so they follow its updates. The tables below hold
// only what that copy does not: current spellings, Kosovo and city names.
export const TIMEZONE_NAMES_CHECKED_ON = "2026-12-24";

// Node.js still lists these zones under their earlier IANA names (tz database
// 2026e, file "backward").
const CURRENT_ZONE_NAMES: Record<string, string> = {
  "Africa/Asmera": "Africa/Asmara",
  "America/Buenos_Aires": "America/Argentina/Buenos_Aires",
  "America/Catamarca": "America/Argentina/Catamarca",
  "America/Coral_Harbour": "America/Atikokan",
  "America/Cordoba": "America/Argentina/Cordoba",
  "America/Godthab": "America/Nuuk",
  "America/Indianapolis": "America/Indiana/Indianapolis",
  "America/Jujuy": "America/Argentina/Jujuy",
  "America/Louisville": "America/Kentucky/Louisville",
  "America/Mendoza": "America/Argentina/Mendoza",
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Rangoon": "Asia/Yangon",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Atlantic/Faeroe": "Atlantic/Faroe",
  "Europe/Kiev": "Europe/Kyiv",
  "Pacific/Enderbury": "Pacific/Kanton",
  "Pacific/Ponape": "Pacific/Pohnpei",
  "Pacific/Truk": "Pacific/Chuuk",
};

// The tz database has no entry for Kosovo's code (XK). Its boundary data puts
// the territory in Europe/Belgrade.
const EXTRA_COUNTRIES: Record<string, { name: string; zones: string[] }> = {
  XK: { name: "Kosovo", zones: ["Europe/Belgrade"] },
};

// Countries where every zone keeps the same time, but the first one
// alphabetically is not the one people expect. The choice changes no time.
const LEADING_ZONE: Record<string, string> = {
  AR: "America/Argentina/Buenos_Aires",
  CY: "Asia/Nicosia",
  MH: "Pacific/Majuro",
  UZ: "Asia/Tashkent",
};

// Countries where clocks differ on paper or in part of the country, but one zone
// is in general use (tz database, files "asia" and "europe"): Beijing time is the
// legal time in all of China, and Kyiv time in Ukraine.
const GENERAL_ZONE: Record<string, string> = { CN: "Asia/Shanghai", UA: "Europe/Kyiv" };

// Major city → IANA zone, country, and the state or region people write after it.
const CITIES: Record<string, [zone: string, country: string, ...regions: string[]]> = {
  "new york": ["America/New_York", "US", "ny", "new york"],
  "new york city": ["America/New_York", "US", "ny", "new york"],
  "los angeles": ["America/Los_Angeles", "US", "ca", "california"],
  "chicago": ["America/Chicago", "US", "il", "illinois"],
  "denver": ["America/Denver", "US", "co", "colorado"],
  "san francisco": ["America/Los_Angeles", "US", "ca", "california"],
  "seattle": ["America/Los_Angeles", "US", "wa", "washington"],
  "miami": ["America/New_York", "US", "fl", "florida"],
  "houston": ["America/Chicago", "US", "tx", "texas"],
  "london": ["Europe/London", "GB", "england", "greater london", "heathrow"],
  "paris": ["Europe/Paris", "FR", "ile de france"],
  "berlin": ["Europe/Berlin", "DE"],
  "madrid": ["Europe/Madrid", "ES", "comunidad de madrid", "community of madrid"],
  "rome": ["Europe/Rome", "IT", "lazio"],
  "amsterdam": ["Europe/Amsterdam", "NL", "north holland", "noord holland", "holland"],
  "brussels": ["Europe/Brussels", "BE"],
  "vienna": ["Europe/Vienna", "AT"],
  "zurich": ["Europe/Zurich", "CH", "zh"],
  "stockholm": ["Europe/Stockholm", "SE"],
  "oslo": ["Europe/Oslo", "NO"],
  "copenhagen": ["Europe/Copenhagen", "DK"],
  "helsinki": ["Europe/Helsinki", "FI"],
  "dublin": ["Europe/Dublin", "IE", "county dublin", "co dublin", "leinster"],
  "lisbon": ["Europe/Lisbon", "PT"],
  "prague": ["Europe/Prague", "CZ"],
  "warsaw": ["Europe/Warsaw", "PL"],
  "budapest": ["Europe/Budapest", "HU"],
  "bucharest": ["Europe/Bucharest", "RO"],
  "athens": ["Europe/Athens", "GR", "attica"],
  "istanbul": ["Europe/Istanbul", "TR"],
  "moscow": ["Europe/Moscow", "RU"],
  "kyiv": ["Europe/Kyiv", "UA"],
  "tokyo": ["Asia/Tokyo", "JP"],
  "seoul": ["Asia/Seoul", "KR", "korea"],
  "beijing": ["Asia/Shanghai", "CN"],
  "shanghai": ["Asia/Shanghai", "CN"],
  "hong kong": ["Asia/Hong_Kong", "HK", "sar", "china"],
  "singapore": ["Asia/Singapore", "SG"],
  "mumbai": ["Asia/Kolkata", "IN", "mh", "maharashtra"],
  "delhi": ["Asia/Kolkata", "IN"],
  "new delhi": ["Asia/Kolkata", "IN"],
  "bangalore": ["Asia/Kolkata", "IN", "ka", "karnataka"],
  "dubai": ["Asia/Dubai", "AE"],
  "sydney": ["Australia/Sydney", "AU", "nsw", "new south wales"],
  "melbourne": ["Australia/Melbourne", "AU", "vic", "victoria"],
  "auckland": ["Pacific/Auckland", "NZ"],
  "toronto": ["America/Toronto", "CA", "on", "ontario"],
  "vancouver": ["America/Vancouver", "CA", "bc", "british columbia"],
  "sao paulo": ["America/Sao_Paulo", "BR", "sp", "sao paulo"],
  "mexico city": ["America/Mexico_City", "MX", "cdmx"],
  "cairo": ["Africa/Cairo", "EG"],
  "lagos": ["Africa/Lagos", "NG", "lagos state"],
  "nairobi": ["Africa/Nairobi", "KE"],
  "cape town": ["Africa/Johannesburg", "ZA", "wc", "western cape"],
  "johannesburg": ["Africa/Johannesburg", "ZA", "gp", "gauteng"],
  "bangkok": ["Asia/Bangkok", "TH"],
  "jakarta": ["Asia/Jakarta", "ID"],
  "taipei": ["Asia/Taipei", "TW"],
  "kuala lumpur": ["Asia/Kuala_Lumpur", "MY"],
  "manila": ["Asia/Manila", "PH", "metro manila"],
};
const CITY_NAMES = Object.keys(CITIES).sort((x, y) => y.length - x.length);

// Words around a place in a question: "What is the current time in Greater London right now?"
const WORDS_BEFORE = new Set("what what's whats is it the a current currently local time timezone zone now in at of for to greater central downtown metro city".split(" "));
const WORDS_AFTER = new Set("now right today tomorrow tonight please currently time timezone zone local area airport station is it".split(" "));
// English words that are also country codes: "what time is it for me" does not ask about Montenegro.
const NOT_A_CODE = new Set("am as at be by do in is it me my no so to".split(" "));

// Long names people write that neither the ISO table nor Node.js lists.
const LONG_NAMES: Record<string, string> = {
  "united states of america": "US",
  "republic of ireland": "IE",
  "russian federation": "RU",
  "republic of korea": "KR",
};

const currentName = (zone: string) => CURRENT_ZONE_NAMES[zone] ?? zone;

/** Every IANA zone of a country; empty for the uninhabited territories that have none. */
export function zonesOfCountry(code: string): string[] {
  if (EXTRA_COUNTRIES[code]) return EXTRA_COUNTRIES[code].zones;
  // Node.js 22 has the list as a property, later versions as a method.
  const locale = new Intl.Locale("und", { region: code }) as Intl.Locale & {
    timeZones?: string[];
    getTimeZones?: () => string[] | undefined;
  };
  const zones = (locale.getTimeZones?.() ?? locale.timeZones ?? []).map(currentName).sort();
  const lead = LEADING_ZONE[code];
  return lead && zones.includes(lead) ? [lead, ...zones.filter((z) => z !== lead)] : zones;
}

/** The country a zone name belongs to; null when none or several list it, as Serbia and Kosovo do Europe/Belgrade. */
function countryOfZone(zone: string): string | null {
  const countries = ALL_ISO_IDENTIFIERS.filter(({ alpha_2 }) => zonesOfCountry(alpha_2).includes(zone));
  return countries.length === 1 ? countries[0].alpha_2 : null;
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

const englishNames = new Intl.DisplayNames(["en"], { type: "region" });
let countryByEnglishName: Map<string, string> | undefined;

function countryCode(text: string): string | null {
  const name = fold(text);
  const extra = Object.entries(EXTRA_COUNTRIES).find(([code, country]) => name === code.toLowerCase() || name === fold(country.name));
  // The names Node.js itself uses, for spellings ISO does not list ("St. Lucia").
  countryByEnglishName ??= new Map(ALL_ISO_IDENTIFIERS.map(({ alpha_2 }) => [fold(englishNames.of(alpha_2) ?? alpha_2), alpha_2]));
  return extra?.[0] ?? resolveCountryAlpha2(text) ?? countryByEnglishName.get(name) ?? LONG_NAMES[name] ?? null;
}

const COORDINATES = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/;

interface Resolved { zones: string[]; country: string | null }

/** Whether the words after a city name its own country, once or twice ("Great Britain, UK"). */
function isCountry(text: string, country: string): boolean {
  const words = text.replace(/^the /, "").split(" ");
  return words.some((_, i) => {
    const rest = words.slice(i + 1).join(" ");
    return countryCode(words.slice(0, i + 1).join(" ")) === country && (!rest || isCountry(rest, country));
  });
}

/** A listed city, alone or with its own state, region or country after it. */
function resolveCity(query: string): Resolved | null {
  const text = fold(query.replace(/\./g, "").replace(/[-,;()]/g, " "));
  const city = CITY_NAMES.find((name) => text === name || text.startsWith(`${name} `));
  if (!city) return null;
  const [zone, country, ...regions] = CITIES[city];
  let rest = text.slice(city.length).replace(/^ city\b/, "").trim();
  const region = regions.find((name) => rest === name || rest.startsWith(`${name} `));
  if (region) rest = rest.slice(region.length).trim();
  if (region && country === "US") rest = rest.replace(/^\d{5}\b/, "").trim();
  // "London, Ontario" is not the London in the table.
  return !rest || isCountry(rest, country) ? { zones: [zone], country } : null;
}

function resolve(query: string): Resolved | null {
  const point = COORDINATES.exec(query);
  if (point) {
    const [latitude, longitude] = [Number(point[1]), Number(point[2])];
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      throw inputRefusal("'query' must be a latitude from -90 to 90 and a longitude from -180 to 180.", "query", "Send 'query' coordinates as 'latitude, longitude', for example '59.33, 18.07'.");
    }
    // The boundary data merges countries that keep the same time, so it gives the
    // zone but not the country: Hanoi lies in Asia/Bangkok.
    return { zones: [currentName(timeZoneAt(latitude, longitude))], country: null };
  }

  const country = countryCode(query);
  if (country) return { zones: zonesOfCountry(country), country };

  const city = resolveCity(query);
  if (city) return city;

  if (/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/.test(query) && isTimeZone(query)) {
    const zone = currentName(new Intl.DateTimeFormat("en-US", { timeZone: query }).resolvedOptions().timeZone);
    return { zones: [zone], country: countryOfZone(zone) };
  }
  return null;
}

/** The place inside a question or a longer phrase: "time in Tokyo right now?" gives "Tokyo". */
function placeIn(query: string): string {
  const words = query.replace(/[?!.\s]+$/, "").split(/\s+/);
  while (words.length > 1 && WORDS_BEFORE.has(words[0].toLowerCase())) words.shift();
  while (words.length > 1 && WORDS_AFTER.has(words.at(-1)!.toLowerCase())) words.pop();
  const place = words.join(" ").replace(/,$/, "");
  return NOT_A_CODE.has(place) ? "" : place;
}

/** Minutes ahead of UTC in a zone at each of the given moments. */
function offsetsAt(zone: string, moments: Date[]): number[] {
  const formatter = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" });
  return moments.map((at) => {
    const name = formatter.formatToParts(at).find((p) => p.type === "timeZoneName")!.value;
    const match = /^GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(name)!;
    return match[1] ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
  });
}

/** Now and every ten days for a year, forwards or backwards. */
const yearFrom = (now: Date, direction: 1 | -1) =>
  Array.from({ length: 37 }, (_, i) => new Date(now.getTime() + direction * i * 10 * 86_400_000));

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    // degraded-ok: a classifier, not a fetch: Intl throws for a name it does not know.
    return false;
  }
}

// Short names that Node.js gives in US English, with their offset in hours.
const NAMED_OFFSETS: Record<string, number> = {
  AST: -4, ADT: -3, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7, AKST: -9, AKDT: -8, HST: -10, HDT: -9, UTC: 0, GMT: 0,
};

function describeZone(zone: string, now: Date) {
  const coming = offsetsAt(zone, yearFrom(now, 1));
  const past = offsetsAt(zone, yearFrom(now, -1));
  const hours = coming[0] / 60;
  // Summer time is a clock that went forward and will go back. One that only
  // went forward, as Vancouver's did in 2026, keeps a new standard time.
  const isDst = coming[0] > Math.min(...coming) && coming[0] > Math.min(...past);

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZoneName: "short",
  }).formatToParts(now);
  // Node.js can keep an old name after a clock change was abolished, such as
  // "PDT" for Vancouver. Such a name is replaced by the plain offset.
  const name = parts.find((p) => p.type === "timeZoneName")!.value;
  const nameFits = name.startsWith("GMT") || (NAMED_OFFSETS[name] === hours && /DT$/.test(name) === isDst);
  const abbreviation = nameFits
    ? name
    : new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(now).find((p) => p.type === "timeZoneName")!.value;

  return {
    clock: coming.join(),
    zone: {
      timezone: zone,
      utc_offset: `UTC${hours >= 0 ? "+" : ""}${hours}`,
      utc_offset_hours: hours,
      is_dst: isDst,
      current_local_time: parts.map((p) => (p.type === "timeZoneName" ? abbreviation : p.value)).join(""),
      abbreviation,
    },
  };
}

registerCapability("timezone-lookup", async (input: CapabilityInput) => {
  const raw = input.query ?? input.task;
  const query = typeof raw === "string" ? raw.trim() : "";
  if (!query) throw inputRefusal("'query' is required. Provide a country code, city name, or coordinates.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07') or an IANA zone ('Europe/Stockholm').");

  // "Can you tell me what time it is in Tokyo?" names its place after the last "in".
  const asked = /^.*\bin\s+(.+)$/i.exec(query)?.[1];
  const found = resolve(query) ?? resolve(placeIn(query)) ?? (asked ? resolve(placeIn(asked)) : null);
  if (!found) {
    throw inputRefusal("'query' must be a country, a major city, coordinates or an IANA time zone that this tool knows. No time zone was found for this one.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07') or an IANA zone ('Europe/Stockholm').");
  }
  if (found.zones.length === 0) {
    throw inputRefusal("'query' must be a place with a time zone. The IANA time zone database lists none for this uninhabited territory.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07') or an IANA zone ('Europe/Stockholm').");
  }

  const now = new Date();
  const described = found.zones.map((zone) => describeZone(zone, now));
  const timezones = described.map((d) => d.zone);
  const sameTime = new Set(described.map((d) => d.clock)).size === 1;
  const general = found.country ? GENERAL_ZONE[found.country] : undefined;
  const single = sameTime
    ? timezones[0]
    : { timezone: null, utc_offset: null, utc_offset_hours: null, is_dst: null, current_local_time: null, abbreviation: null };

  return {
    output: {
      query,
      ...single,
      country_code: found.country,
      timezone_count: timezones.length,
      timezones,
      note: sameTime
        ? null
        : `This country has more than one time. Every zone is in timezones; send a city or coordinates to get one.${general ? ` The one in general use is ${general}.` : ""}`,
    },
    provenance: { source: "iana-tz-database", fetched_at: now.toISOString() },
  };
});
