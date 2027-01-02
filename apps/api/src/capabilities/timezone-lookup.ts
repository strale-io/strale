import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { ALL_ISO_IDENTIFIERS, resolveCountryAlpha2 } from "./lib/iso-3166.js";
import { TIME_ZONE_ATTRIBUTION, TIME_ZONE_BOUNDARIES_URL, timeZoneAt } from "./lib/time-zone-at.js";
import { isTimeZone } from "./lib/time-zone-name.js";

// Zones, offsets and daylight saving all come from the IANA time zone database
// that ships with Node.js, so they follow its updates. The tables below hold
// only what that copy does not: current spellings, Kosovo, city names and
// abbreviations.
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

// Major city → IANA zone, country, and the state, region, district or airport people write next to it.
const CITIES: Record<string, [zone: string, country: string, ...regions: string[]]> = {
  "new york": ["America/New_York", "US", "ny", "new york", "manhattan", "brooklyn", "queens", "bronx", "the bronx", "staten island", "jfk", "state"],
  "new york city": ["America/New_York", "US", "ny", "new york"],
  "los angeles": ["America/Los_Angeles", "US", "ca", "california", "hollywood", "lax"],
  "chicago": ["America/Chicago", "US", "il", "illinois", "ohare", "o'hare", "midway"],
  "denver": ["America/Denver", "US", "co", "colorado"],
  "san francisco": ["America/Los_Angeles", "US", "ca", "california"],
  "seattle": ["America/Los_Angeles", "US", "wa", "washington"],
  "miami": ["America/New_York", "US", "fl", "florida", "beach"],
  "houston": ["America/Chicago", "US", "tx", "texas"],
  "london": ["Europe/London", "GB", "england", "greater london", "heathrow", "gatwick", "stansted", "luton", "westminster"],
  "paris": ["Europe/Paris", "FR", "ile de france", "charles de gaulle", "cdg", "orly", "la defense"],
  "berlin": ["Europe/Berlin", "DE", "mitte", "brandenburg", "kreuzberg"],
  "madrid": ["Europe/Madrid", "ES", "comunidad de madrid", "community of madrid", "barajas"],
  "rome": ["Europe/Rome", "IT", "lazio", "fiumicino", "ciampino"],
  "amsterdam": ["Europe/Amsterdam", "NL", "north holland", "noord holland", "holland", "schiphol"],
  "brussels": ["Europe/Brussels", "BE"],
  "vienna": ["Europe/Vienna", "AT"],
  "zurich": ["Europe/Zurich", "CH", "zh"],
  "stockholm": ["Europe/Stockholm", "SE", "arlanda", "bromma"],
  "oslo": ["Europe/Oslo", "NO"],
  "copenhagen": ["Europe/Copenhagen", "DK", "kastrup"],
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
  "tokyo": ["Asia/Tokyo", "JP", "shibuya", "shinjuku", "haneda", "narita"],
  "seoul": ["Asia/Seoul", "KR", "korea"],
  "beijing": ["Asia/Shanghai", "CN"],
  "shanghai": ["Asia/Shanghai", "CN", "pudong"],
  "hong kong": ["Asia/Hong_Kong", "HK", "sar", "china", "kowloon", "island"],
  "singapore": ["Asia/Singapore", "SG", "changi"],
  "mumbai": ["Asia/Kolkata", "IN", "mh", "maharashtra"],
  "delhi": ["Asia/Kolkata", "IN", "ncr"],
  "new delhi": ["Asia/Kolkata", "IN", "ncr"],
  "old delhi": ["Asia/Kolkata", "IN"],
  "bangalore": ["Asia/Kolkata", "IN", "ka", "karnataka"],
  "dubai": ["Asia/Dubai", "AE", "marina"],
  "sydney": ["Australia/Sydney", "AU", "nsw", "new south wales"],
  "melbourne": ["Australia/Melbourne", "AU", "vic", "victoria"],
  "auckland": ["Pacific/Auckland", "NZ"],
  "toronto": ["America/Toronto", "CA", "on", "ontario", "gta", "pearson"],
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

// How the postcodes of the listed cities start. They only confirm a city already
// named: another code, as in "Paris 75460" (Texas), is refused, so a gap here
// costs an answer and never gives a wrong one. Hyphens are read as spaces.
const US_POSTCODES: Record<string, string> = {
  "new york": "1[01]", "new york city": "1[01]", "los angeles": "9[01]", "chicago": "60", "denver": "80",
  "san francisco": "94", "seattle": "98", "miami": "33", "houston": "77",
};
const POSTCODES: Record<string, RegExp> = {
  ...Object.fromEntries(Object.entries(US_POSTCODES).map(([city, start]) => [city, new RegExp(`^${start}\\d{3}( \\d{4})?$`)])),
  // A British code ends in a digit and two letters; London, Ontario has N6A 3K7.
  "london": /^(e|ec|n|nw|se|sw|w|wc)\d[a-z\d]? ?\d[a-z]{2}$|^(e|ec|n|nw|se|sw|w|wc)\d{1,2}$|^(sw1|w1|ec[1-4]|wc[12])[a-z]$/,
  // Berlin, New York has 12022.
  "paris": /^75[01]\d{2}$/, "berlin": /^(?!12022)1[0-4]\d{3}$/, "madrid": /^28\d{3}$/, "rome": /^00\d{3}$/,
  "amsterdam": /^1[01]\d{2}( ?[a-z]{2})?$/, "brussels": /^1\d{3}$/, "vienna": /^1\d{3}$/, "zurich": /^80\d{2}$/,
  "stockholm": /^1[0-2]\d ?\d{2}$/, "oslo": /^[01]\d{3}$/, "copenhagen": /^[12]\d{3}$/, "helsinki": /^00\d{3}$/,
  "dublin": /^(\d|1\d|2[0-4]|6w)$|^d(0\d|1\d|2[0-4]|6w)( ?[a-z\d]{4})?$/, "lisbon": /^1\d{3}( ?\d{3})?$/,
  "prague": /^1\d{2} ?\d{2}$/, "warsaw": /^0\d ?\d{3}$/, "budapest": /^1\d{3}$/, "bucharest": /^0\d{5}$/,
  "athens": /^1[01]\d ?\d{2}$/, "istanbul": /^34\d{3}$/, "moscow": /^1\d{5}$/, "kyiv": /^0\d{4}$/,
  "tokyo": /^1\d{2} ?\d{4}$/, "seoul": /^0\d{4}$/, "beijing": /^10\d{4}$/, "shanghai": /^20\d{4}$/, "singapore": /^\d{6}$/,
  "mumbai": /^400 ?\d{3}$/, "delhi": /^110 ?\d{3}$/, "new delhi": /^110 ?\d{3}$/, "old delhi": /^110 ?\d{3}$/, "bangalore": /^560 ?\d{3}$/,
  "bangkok": /^10\d{3}$/, "kuala lumpur": /^5\d{4}$/, "jakarta": /^1\d{4}$/, "taipei": /^1\d{2}(\d{2,3})?$/, "manila": /^1\d{3}$/,
  "sydney": /^2\d{3}$/, "melbourne": /^3\d{3}$/, "auckland": /^[012]\d{3}$/,
  "toronto": /^m\d[a-z]( ?\d[a-z]\d)?$/, "vancouver": /^v[56][a-z]( ?\d[a-z]\d)?$/,
  "sao paulo": /^0[1-8]\d{3} ?\d{3}$/, "mexico city": /^(0\d|1[0-6])\d{3}$/,
  "cairo": /^11\d{3}$/, "nairobi": /^00\d{3}$/, "cape town": /^[78]\d{3}$/, "johannesburg": /^2\d{3}$/,
};

// States and provinces that hold a namesake of a listed city: "Texas, Paris" is not the Paris in the table.
const NAMESAKE_STATES = new Set((
  "alabama,alaska,arizona,arkansas,california,colorado,connecticut,delaware,florida,georgia,hawaii,idaho,illinois,indiana,iowa,kansas,"
  + "kentucky,louisiana,maine,maryland,massachusetts,michigan,minnesota,mississippi,missouri,montana,nebraska,nevada,new hampshire,"
  + "new jersey,new mexico,north carolina,north dakota,ohio,oklahoma,oregon,pennsylvania,rhode island,south carolina,south dakota,"
  + "tennessee,texas,utah,vermont,virginia,washington,west virginia,wisconsin,wyoming,"
  + "alberta,british columbia,manitoba,new brunswick,newfoundland,nova scotia,ontario,quebec,saskatchewan"
).split(","));

// Words around a place in a question: "What is the current time in Greater London right now?"
const WORDS_BEFORE = new Set("what what's whats which is it the a current currently local time timezone zone now in at of for to greater central downtown metro city".split(" "));
const WORDS_AFTER = new Set("now right today tomorrow tonight please currently time timezone zone local area airport station is it centre center cbd international".split(" "));
// English words that are also country codes: "what time is it for me" does not ask about Montenegro.
const NOT_A_CODE = new Set("am as at be by do in is it me my no so to".split(" "));
// Country codes that are also US states, or Los Angeles. On its own "LA" is the code of Laos, but "time in LA" is not about Laos.
const ALSO_US_STATE = new Set("al ar az ca co de ga id il in ky la ma md me mn mo ms mt nc ne pa sc sd tn va".split(" "));

// Long names people write that neither the ISO table nor Node.js lists.
const LONG_NAMES: Record<string, string> = {
  "united states of america": "US",
  "republic of ireland": "IE",
  "russian federation": "RU",
  "republic of korea": "KR",
};

// Abbreviations with one meaning in use today, with their fixed offset in
// minutes. Read on 2026-12-24 in the tz database's theory.html and in
// Wikipedia's "List of time zone abbreviations"; one that either source gives a
// second current meaning is in SEVERAL_MEANINGS instead. A third entry marks
// summer time, or a standard time whose places also have a summer time.
export const FIXED_ABBREVIATIONS: Record<string, [name: string, minutes: number, summer?: "is" | "has"]> = {
  UTC: ["Coordinated Universal Time", 0],
  Z: ["Coordinated Universal Time", 0],
  ZULU: ["Coordinated Universal Time", 0],
  GMT: ["Greenwich Mean Time", 0],
  WET: ["Western European Time", 0, "has"],
  WEST: ["Western European Summer Time", 60, "is"],
  CET: ["Central European Time", 60, "has"],
  CEST: ["Central European Summer Time", 120, "is"],
  EET: ["Eastern European Time", 120, "has"],
  EEST: ["Eastern European Summer Time", 180, "is"],
  MSK: ["Moscow Time", 180],
  WAT: ["West Africa Time", 60],
  CAT: ["Central Africa Time", 120],
  SAST: ["South African Standard Time", 120],
  EAT: ["East Africa Time", 180],
  PKT: ["Pakistan Standard Time", 300],
  HKT: ["Hong Kong Time", 480],
  SGT: ["Singapore Time", 480],
  JST: ["Japan Standard Time", 540],
  KST: ["Korea Standard Time", 540],
  AWST: ["Australian Western Standard Time", 480],
  ACST: ["Australian Central Standard Time", 570, "has"],
  ACDT: ["Australian Central Daylight Time", 630, "is"],
  AEST: ["Australian Eastern Standard Time", 600, "has"],
  AEDT: ["Australian Eastern Daylight Time", 660, "is"],
  NZST: ["New Zealand Standard Time", 720, "has"],
  NZDT: ["New Zealand Daylight Time", 780, "is"],
  NST: ["Newfoundland Standard Time", -210, "has"],
  NDT: ["Newfoundland Daylight Time", -150, "is"],
  ADT: ["Atlantic Daylight Time", -180, "is"],
  EDT: ["Eastern Daylight Time in North America", -240, "is"],
  MDT: ["Mountain Daylight Time", -360, "is"],
  PDT: ["Pacific Daylight Time", -420, "is"],
  AKST: ["Alaska Standard Time", -540, "has"],
  AKDT: ["Alaska Daylight Time", -480, "is"],
  HST: ["Hawaii-Aleutian Standard Time", -600, "has"],
};

// Abbreviations that are refused because they mean several things; same sources.
export const SEVERAL_MEANINGS: Record<string, string> = {
  AMT: "Amazon Time (UTC-4) or Armenia Time (UTC+4)",
  AST: "Atlantic Standard Time (UTC-4) or Arabia Standard Time (UTC+3)",
  BST: "British Summer Time (UTC+1), Bangladesh Standard Time (UTC+6) or Bougainville Standard Time (UTC+11)",
  CDT: "Central Daylight Time in North America (UTC-5) or Cuba Daylight Time (UTC-4)",
  CST: "Central Standard Time in North America (UTC-6), China Standard Time (UTC+8) or Cuba Standard Time (UTC-5)",
  ECT: "Ecuador Time (UTC-5) or Eastern Caribbean Time (UTC-4)",
  EST: "Eastern Standard Time in North America (UTC-5), or Estonia by its country code",
  GST: "Gulf Standard Time (UTC+4) or South Georgia Time (UTC-2)",
  IST: "India Standard Time (UTC+5:30), Irish Standard Time (UTC+1) or Israel Standard Time (UTC+2)",
  MST: "Mountain Standard Time in North America (UTC-7) or Malaysian Standard Time (UTC+8)",
  PST: "Pacific Standard Time in North America (UTC-8) or Philippine Standard Time (UTC+8)",
};
// Abbreviations that are also words are read only in capitals, and Z only as a capital letter.
const ONLY_IN_CAPITALS = new Set(["Z", "CAT", "EAT", "WAT", "WEST"]);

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
  // Estonia's three-letter code is also Eastern Standard Time, so it names neither.
  if (name === "est") return null;
  const extra = Object.entries(EXTRA_COUNTRIES).find(([code, country]) => name === code.toLowerCase() || name === fold(country.name));
  // The names Node.js itself uses, for spellings ISO does not list ("St. Lucia").
  countryByEnglishName ??= new Map(ALL_ISO_IDENTIFIERS.map(({ alpha_2 }) => [fold(englishNames.of(alpha_2) ?? alpha_2), alpha_2]));
  return extra?.[0] ?? resolveCountryAlpha2(text) ?? countryByEnglishName.get(name) ?? LONG_NAMES[name] ?? null;
}

const COORDINATES = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/;

interface Fixed { minutes: number; abbreviation: string; isSummer: boolean }
interface Resolved { zones: string[]; country: string | null; note?: string; fixed?: Fixed }

/** "UTC+5:30"; an offset in hours and minutes, as people write it. */
function offsetText(minutes: number): string {
  const [hours, rest] = [Math.floor(Math.abs(minutes) / 60), Math.abs(minutes) % 60];
  return `UTC${minutes < 0 ? "-" : "+"}${hours}${rest ? `:${String(rest).padStart(2, "0")}` : ""}`;
}

/** The IANA zone that always keeps this offset. The database has them for whole hours only, with the sign reversed. */
const fixedZone = (minutes: number): string | null =>
  minutes % 60 !== 0 ? null : minutes === 0 ? "UTC" : `Etc/GMT${minutes > 0 ? "-" : "+"}${Math.abs(minutes) / 60}`;

const NO_FIXED_ZONE = "The IANA database has no fixed-offset (Etc) zone for this offset, so timezone is null.";

/** An offset ("UTC+1", "GMT-3:30", "+02:00") or an abbreviation ("CET"), which hold no place and never change. */
function resolveFixed(query: string): Resolved | null {
  const name = query.toUpperCase();
  if (Object.hasOwn(SEVERAL_MEANINGS, name)) {
    throw inputRefusal(`'query' must name one time zone. ${name} can mean ${SEVERAL_MEANINGS[name]}.`, "query", "Send 'query' as a city or country, such as 'Dublin', or as an offset, such as 'UTC+1'.");
  }
  if (Object.hasOwn(FIXED_ABBREVIATIONS, name) && (query === name || !ONLY_IN_CAPITALS.has(name))) {
    const [longName, minutes, summer] = FIXED_ABBREVIATIONS[name];
    const isUtc = longName === FIXED_ABBREVIATIONS.UTC[0];
    const notes = [`${name} is read as the abbreviation for ${longName}, ${offsetText(minutes)} on every date.`];
    if (name === "GMT") notes.push("The United Kingdom is an hour ahead of it in summer.");
    // These three are also names of IANA zones, and those do change.
    if (["CET", "EET", "WET"].includes(name)) notes.push(`The IANA zone with the name ${name} was not used: it changes to summer time.`);
    if (summer === "has") notes.push("Places that use it can be on summer time; send a city or coordinates for the time there.");
    if (summer === "is") notes.push("Places that use it are on it only in summer; send a city or coordinates for the time there.");
    if (fixedZone(minutes) === null) notes.push(NO_FIXED_ZONE);
    return {
      zones: [], country: null, note: isUtc ? undefined : notes.join(" "),
      fixed: { minutes, abbreviation: isUtc ? "UTC" : name, isSummer: summer === "is" },
    };
  }

  const text = query.replace(/[\u2010-\u2015\u2212]/g, "-");
  const offset = /^(?:utc|gmt) ?([+\-±]) ?(\d{1,2})(?::?([0-5]\d)|\.(\d{1,2}))?$/i.exec(text) ?? /^([+-])(\d{2}):([0-5]\d)$/.exec(text)
    ?? /^(?:utc|gmt) ?()(0)$/i.exec(text);
  if (!offset) return null;
  const [, sign, hours, clockMinutes, decimals] = offset;
  const size = Number(hours) * 60 + (decimals ? Number(`0.${decimals}`) * 60 : Number(clockMinutes ?? 0));
  const minutes = sign === "-" && size > 0 ? -size : size;
  if (minutes < -12 * 60 || minutes > 14 * 60 || minutes % 15 !== 0 || (sign === "±" && size > 0)) {
    throw inputRefusal("'query' must be an offset from UTC-12 to UTC+14, in steps of a quarter of an hour.", "query", "Send 'query' as an offset such as 'UTC+1' or 'UTC+5:30', or as a city or country.");
  }
  const zone = fixedZone(minutes);
  const ahead = `${offsetText(Math.abs(minutes)).slice(4)} ${Math.abs(minutes) === 60 ? "hour" : "hours"} ${minutes < 0 ? "behind" : "ahead of"} UTC`;
  return {
    zones: [], country: null,
    note: minutes === 0
      ? undefined
      : `Read as ${ahead} on every date. ${zone === null ? NO_FIXED_ZONE : `The IANA name for it is ${zone}: names of that kind have the sign reversed.`}`,
    fixed: { minutes, abbreviation: minutes === 0 ? "UTC" : offsetText(minutes).replace("UTC", "GMT"), isSummer: false },
  };
}

/** "Etc/GMT+1" is behind UTC, not ahead of it. */
function reversedSignNote(zone: string): string | undefined {
  const [, sign, hours] = /^Etc\/GMT([+-])([1-9]\d?)$/.exec(zone) ?? [];
  if (!sign) return undefined;
  const is = sign === "+" ? "behind" : "ahead of";
  // No clock is more than 12 hours behind UTC.
  const other = sign === "+" || Number(hours) <= 12 ? ` For the other direction, send UTC${sign}${hours}.` : "";
  return `${zone} is ${hours} ${hours === "1" ? "hour" : "hours"} ${is} UTC: IANA names of this kind have the sign reversed.${other}`;
}

/** A listed city with nothing but its own region, postcode or country around it. */
function cityIn(text: string): { name: string; zone: string; country: string } | null {
  for (const name of CITY_NAMES) {
    const at = ` ${text} `.indexOf(` ${name} `);
    if (at < 0) continue;
    const [zone, country, ...regions] = CITIES[name];
    const belongs = (rest: string): boolean => {
      const words = rest.split(" ");
      return !rest || words.some((_, i) => {
        const part = words.slice(0, i + 1).join(" ").replace(/^the /, "");
        const known = part === "city" || regions.includes(part) || POSTCODES[name]?.test(part) || countryCode(part) === country;
        return known && belongs(words.slice(i + 1).join(" "));
      });
    };
    // "London, Ontario" is not the London in the table.
    if (belongs(text.slice(0, at).trim()) && belongs(text.slice(at + name.length).trim())) return { name, zone, country };
  }
  return null;
}

/** Whether a part of an address before the city names another place: "Tokyo, London", "Texas, Paris". */
function namesAnotherPlace(part: string, city: { zone: string; country: string }): boolean {
  const country = countryCode(part);
  if (country ? country !== city.country : NAMESAKE_STATES.has(part) && !["US", "CA"].includes(city.country)) return true;
  return CITY_NAMES.some((name) => ` ${part}`.endsWith(` ${name}`) && CITIES[name][0] !== city.zone);
}

/** A listed city, alone, with its own surroundings, or last in an address ("10 Downing Street, London"). */
function resolveCity(query: string): Resolved | null {
  if (query.length > 200) return null;
  const parts = query.replace(/\./g, "").split(",").map((part) => fold(part.replace(/[-;()]/g, " ")));
  for (let i = 0; i < parts.length; i++) {
    const city = cityIn(parts.slice(i).join(" ").trim());
    if (city) return parts.slice(0, i).some((part) => namesAnotherPlace(part, city)) ? null : { zones: [city.zone], country: city.country };
  }
  return null;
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

  const fixed = resolveFixed(query);
  if (fixed) return fixed;

  const country = countryCode(query);
  if (country) return { zones: zonesOfCountry(country), country };

  const city = resolveCity(query);
  if (city) return city;

  if (/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/.test(query) && isTimeZone(query)) {
    const zone = currentName(new Intl.DateTimeFormat("en-US", { timeZone: query }).resolvedOptions().timeZone);
    return { zones: [zone], country: countryOfZone(zone), note: reversedSignNote(zone) };
  }
  return null;
}

/** The place inside a question or a longer phrase: "time in Tokyo right now?" gives "Tokyo". */
function placeIn(query: string): string {
  const words = query.replace(/[?!.\s]+$/, "").split(/\s+/);
  const before: string[] = [];
  while (words.length > 1 && WORDS_BEFORE.has(words[0].toLowerCase().replace(/:$/, ""))) before.push(words.shift()!.toLowerCase());
  // "What timezone is Sydney in?", but not "Vienna, IN" or "time in Vienna in".
  if (words.length > 1 && words.at(-1) === "in" && before.includes("is") && !before.includes("in") && !words.at(-2)!.endsWith(",")) words.pop();
  while (words.length > 1 && WORDS_AFTER.has(words.at(-1)!.toLowerCase())) words.pop();
  const place = words.join(" ").replace(/,$/, "");
  return NOT_A_CODE.has(place) || ALSO_US_STATE.has(place.toLowerCase()) ? "" : place;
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

// Short names that Node.js gives in US English, with their offset in hours.
const NAMED_OFFSETS: Record<string, number> = {
  AST: -4, ADT: -3, EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7, AKST: -9, AKDT: -8, HST: -10, HDT: -9, UTC: 0, GMT: 0,
};

const LOCAL_TIME = {
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
  hourCycle: "h23", timeZoneName: "short",
} as const;

function describeFixed({ minutes, abbreviation, isSummer }: Fixed, now: Date) {
  const parts = new Intl.DateTimeFormat("en-US", { ...LOCAL_TIME, timeZone: "UTC" }).formatToParts(new Date(now.getTime() + minutes * 60_000));
  return {
    timezone: fixedZone(minutes),
    utc_offset: `UTC${minutes >= 0 ? "+" : ""}${minutes / 60}`,
    utc_offset_hours: minutes / 60,
    is_dst: isSummer,
    current_local_time: parts.map((p) => (p.type === "timeZoneName" ? abbreviation : p.value)).join(""),
    abbreviation,
  };
}

function describeZone(zone: string, now: Date) {
  const coming = offsetsAt(zone, yearFrom(now, 1));
  const past = offsetsAt(zone, yearFrom(now, -1));
  const hours = coming[0] / 60;
  // Summer time is a clock that went forward and will go back. One that only
  // went forward, as Vancouver's did in 2026, keeps a new standard time.
  const isDst = coming[0] > Math.min(...coming) && coming[0] > Math.min(...past);

  const parts = new Intl.DateTimeFormat("en-US", { ...LOCAL_TIME, timeZone: zone }).formatToParts(now);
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

const MAX_LENGTH = 1000;

registerCapability("timezone-lookup", async (input: CapabilityInput) => {
  const raw = input.query ?? input.task;
  const query = typeof raw === "string" ? raw.trim() : "";
  if (!query) throw inputRefusal("'query' is required. Provide a country code, city name, or coordinates.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07') or an IANA zone ('Europe/Stockholm').");

  if (query.length > MAX_LENGTH) throw inputRefusal(`'query' must be at most ${MAX_LENGTH} characters.`, "query", "Send 'query' as a country, a city, coordinates or an offset such as 'UTC+1'.");

  // "Can you tell me what time it is in Tokyo?" names its place after the last "in".
  const asked = /^.*\bin\s+(.+)$/i.exec(query)?.[1];
  const found = resolve(query) ?? resolve(placeIn(query)) ?? (asked ? resolve(placeIn(asked)) : null);
  if (!found) {
    throw inputRefusal("'query' must be a country, a major city, coordinates, an IANA time zone, a UTC offset or an abbreviation that this tool knows. No time zone was found for this one.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07'), an IANA zone ('Europe/Stockholm') or an offset ('UTC+1').");
  }
  if (found.zones.length === 0 && !found.fixed) {
    throw inputRefusal("'query' must be a place with a time zone. The IANA time zone database lists none for this uninhabited territory.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07') or an IANA zone ('Europe/Stockholm').");
  }

  const now = new Date();
  const described = found.zones.map((zone) => describeZone(zone, now));
  const timezones = found.fixed ? [describeFixed(found.fixed, now)] : described.map((d) => d.zone);
  const sameTime = new Set(described.map((d) => d.clock)).size <= 1;
  const general = found.country ? GENERAL_ZONE[found.country] : undefined;
  // The single fields hold the one time a country keeps, or the one in general use.
  const single = (sameTime ? timezones[0] : timezones.find((z) => z.timezone === general))
    ?? { timezone: null, utc_offset: null, utc_offset_hours: null, is_dst: null, current_local_time: null, abbreviation: null };

  return {
    output: {
      query,
      timezone: single.timezone,
      utc_offset: single.utc_offset,
      utc_offset_hours: single.utc_offset_hours,
      is_dst: single.is_dst,
      current_local_time: single.current_local_time,
      abbreviation: single.abbreviation,
      country_code: found.country,
      timezone_count: timezones.length,
      timezones,
      note: sameTime
        ? found.note ?? null
        : `This country has more than one time. Every zone is in timezones; send a city or coordinates to get one.${general ? ` The one in general use is ${general}, and the single fields show it.` : ""}`,
    },
    provenance: COORDINATES.test(query)
      ? {
          source: "iana-tz-database; timezone-boundary-builder",
          source_url: TIME_ZONE_BOUNDARIES_URL,
          fetched_at: now.toISOString(),
          upstream_vendor: "OpenStreetMap contributors (timezone-boundary-builder)",
          attribution: TIME_ZONE_ATTRIBUTION,
          license: "ODbL-1.0",
          license_url: "https://opendatacommons.org/licenses/odbl/1-0/",
        }
      // Everything else is worked out from the time zone database inside the runtime.
      : { source: "iana-tz-database", fetched_at: now.toISOString(), acquisition_method: "computed", data_access_lane: "not_applicable" },
  };
});
