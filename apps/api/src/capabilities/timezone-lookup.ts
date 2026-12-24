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

// Major city → IANA zone.
const CITY_TIMEZONES: Record<string, string> = {
  "new york": "America/New_York", "los angeles": "America/Los_Angeles",
  "chicago": "America/Chicago", "denver": "America/Denver",
  "san francisco": "America/Los_Angeles", "seattle": "America/Los_Angeles",
  "miami": "America/New_York", "houston": "America/Chicago",
  "london": "Europe/London", "paris": "Europe/Paris", "berlin": "Europe/Berlin",
  "madrid": "Europe/Madrid", "rome": "Europe/Rome", "amsterdam": "Europe/Amsterdam",
  "brussels": "Europe/Brussels", "vienna": "Europe/Vienna", "zurich": "Europe/Zurich",
  "stockholm": "Europe/Stockholm", "oslo": "Europe/Oslo", "copenhagen": "Europe/Copenhagen",
  "helsinki": "Europe/Helsinki", "dublin": "Europe/Dublin", "lisbon": "Europe/Lisbon",
  "prague": "Europe/Prague", "warsaw": "Europe/Warsaw", "budapest": "Europe/Budapest",
  "bucharest": "Europe/Bucharest", "athens": "Europe/Athens", "istanbul": "Europe/Istanbul",
  "moscow": "Europe/Moscow", "kyiv": "Europe/Kyiv",
  "tokyo": "Asia/Tokyo", "seoul": "Asia/Seoul", "beijing": "Asia/Shanghai",
  "shanghai": "Asia/Shanghai", "hong kong": "Asia/Hong_Kong", "singapore": "Asia/Singapore",
  "mumbai": "Asia/Kolkata", "delhi": "Asia/Kolkata", "bangalore": "Asia/Kolkata",
  "dubai": "Asia/Dubai", "sydney": "Australia/Sydney", "melbourne": "Australia/Melbourne",
  "auckland": "Pacific/Auckland", "toronto": "America/Toronto", "vancouver": "America/Vancouver",
  "sao paulo": "America/Sao_Paulo", "mexico city": "America/Mexico_City",
  "cairo": "Africa/Cairo", "lagos": "Africa/Lagos", "nairobi": "Africa/Nairobi",
  "cape town": "Africa/Johannesburg", "johannesburg": "Africa/Johannesburg",
  "bangkok": "Asia/Bangkok", "jakarta": "Asia/Jakarta", "taipei": "Asia/Taipei",
  "kuala lumpur": "Asia/Kuala_Lumpur", "manila": "Asia/Manila",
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

let countryByZone: Map<string, string> | undefined;
function countryOfZone(zone: string): string | null {
  countryByZone ??= new Map(ALL_ISO_IDENTIFIERS.flatMap(({ alpha_2 }) => zonesOfCountry(alpha_2).map((z) => [z, alpha_2] as const)));
  return countryByZone.get(zone) ?? null;
}

const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

const englishNames = new Intl.DisplayNames(["en"], { type: "region" });
let countryByEnglishName: Map<string, string> | undefined;

function countryCode(text: string): string | null {
  const name = fold(text);
  const extra = Object.entries(EXTRA_COUNTRIES).find(([code, country]) => name === code.toLowerCase() || name === fold(country.name));
  // The names Node.js itself uses, for spellings ISO does not list ("St. Lucia").
  countryByEnglishName ??= new Map(ALL_ISO_IDENTIFIERS.map(({ alpha_2 }) => [fold(englishNames.of(alpha_2) ?? alpha_2), alpha_2]));
  return extra?.[0] ?? resolveCountryAlpha2(text) ?? countryByEnglishName.get(name) ?? null;
}

const COORDINATES = /^(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)$/;

interface Resolved { zones: string[]; country: string | null }

function resolve(query: string): Resolved | null {
  const point = COORDINATES.exec(query);
  if (point) {
    const [latitude, longitude] = [Number(point[1]), Number(point[2])];
    if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
      throw inputRefusal("'query' must be a latitude from -90 to 90 and a longitude from -180 to 180.", "query", "Send 'query' coordinates as 'latitude, longitude', for example '59.33, 18.07'.");
    }
    const zone = currentName(timeZoneAt(latitude, longitude));
    return { zones: [zone], country: countryOfZone(zone) };
  }

  const country = countryCode(query);
  if (country) return { zones: zonesOfCountry(country), country };

  const [place, ...rest] = query.split(",").map((part) => part.trim());
  const cityZone = CITY_TIMEZONES[fold(place)];
  if (cityZone) {
    const cityCountry = countryOfZone(cityZone);
    // "London, Ontario" is not the London in the table.
    if (rest.length === 0 || (rest.length === 1 && countryCode(rest[0]) === cityCountry)) return { zones: [cityZone], country: cityCountry };
    return null;
  }

  if (/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)+$/.test(query) && isTimeZone(query)) {
    const zone = currentName(new Intl.DateTimeFormat("en-US", { timeZone: query }).resolvedOptions().timeZone);
    return { zones: [zone], country: countryOfZone(zone) };
  }
  return null;
}

/** Minutes ahead of UTC in a zone at a moment. */
function offsetMinutes(zone: string, at: Date): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" })
    .formatToParts(at).find((p) => p.type === "timeZoneName")!.value;
  const match = /^GMT(?:([+-])(\d{2}):(\d{2}))?/.exec(name)!;
  return match[1] ? (match[1] === "-" ? -1 : 1) * (Number(match[2]) * 60 + Number(match[3])) : 0;
}

/** Offsets in January and July of the current year: standard time is the lower one. */
function yearOffsets(zone: string, now: Date): number[] {
  return [0, 6].map((month) => offsetMinutes(zone, new Date(Date.UTC(now.getUTCFullYear(), month, 1))));
}

function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    // degraded-ok: a classifier, not a fetch: Intl throws for a name it does not know.
    return false;
  }
}

function describeZone(zone: string, now: Date) {
  const minutes = offsetMinutes(zone, now);
  const hours = minutes / 60;
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hourCycle: "h23", timeZoneName: "short",
  });
  return {
    timezone: zone,
    utc_offset: `UTC${hours >= 0 ? "+" : ""}${hours}`,
    utc_offset_hours: hours,
    is_dst: minutes > Math.min(...yearOffsets(zone, now)),
    current_local_time: formatter.format(now),
    abbreviation: formatter.formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? null,
  };
}

registerCapability("timezone-lookup", async (input: CapabilityInput) => {
  const raw = input.query ?? input.task;
  const query = typeof raw === "string" ? raw.trim() : "";
  if (!query) throw inputRefusal("'query' is required. Provide a country code, city name, or coordinates.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07') or an IANA zone ('Europe/Stockholm').");

  // "What time is it in Tokyo?" names its place after the last "in".
  const asked = /^.*\bin\s+(.+?)\s*\?*$/i.exec(query)?.[1];
  const found = resolve(query) ?? (asked ? resolve(asked) : null);
  if (!found) {
    throw inputRefusal("'query' must be a country, a major city, coordinates or an IANA time zone that this tool knows. No time zone was found for this one.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07') or an IANA zone ('Europe/Stockholm').");
  }
  if (found.zones.length === 0) {
    throw inputRefusal("'query' must be a place with a time zone. The IANA time zone database lists none for this uninhabited territory.", "query", "Send 'query' as a country name or code ('SE'), a major city ('Stockholm'), coordinates ('59.33, 18.07') or an IANA zone ('Europe/Stockholm').");
  }

  const now = new Date();
  const timezones = found.zones.map((zone) => describeZone(zone, now));
  const clocks = new Set(found.zones.map((zone, i) => [timezones[i].utc_offset_hours, ...yearOffsets(zone, now)].join()));
  const sameTime = clocks.size === 1;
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
        : "This country has more than one time. Every zone is in timezones; send a city or coordinates to get one.",
    },
    provenance: { source: "iana-tz-database", fetched_at: now.toISOString() },
  };
});
