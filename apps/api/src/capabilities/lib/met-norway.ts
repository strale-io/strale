/**
 * MET Norway Locationforecast 2.0: the forecast source behind weather-lookup.
 *
 * Why MET: weather-lookup is a paid tool and ran on Open-Meteo's free API,
 * whose terms say "You may only use the free API services for non-commercial
 * purposes" (https://open-meteo.com/en/terms). MET's data is CC BY 4.0 / NLOD
 * 2.0 and its FAQ says "You can use our data (and within reason, our
 * services) for any purpose you like."
 *
 * What MET's terms ask of this client
 * (https://docs.api.met.no/doc/TermsOfService), and where it is done:
 * - an identifying User-Agent with a domain and a website: STRALE_REGISTRY_USER_AGENT;
 * - "truncate all coordinates to max 4 decimals": truncateCoordinate;
 * - "Never repeat requests until the time indicated in the Expires response
 *   header": the cache in metForecast, keyed by the truncated coordinates and
 *   nothing else (no caller, account or place name);
 * - "Use the If-Modified-Since request header": sent once an entry expired;
 * - log a warning on HTTP 203 (product deprecated or in beta);
 * - credit, a licence link and a note that the values are derived:
 *   MET_NORWAY_ATTRIBUTION.
 *
 * MET answers in UTC steps: hourly for about 2.5 days, then every 6 hours to
 * about day 9. It has no daily values, no feels-like temperature and no time
 * zone, so summarizeDays, feelsLikeC and the caller supply those. A value MET
 * left out stays null here; nothing is filled in.
 *
 * Every failure throws UpstreamUnavailableError, which no rail bills. An
 * expired entry is never served in place of a failed request.
 */
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "../../lib/upstream-result.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";
import { logWarn } from "../../lib/log.js";

export const MET_NORWAY_UPSTREAM = "MET Norway Locationforecast";
export const MET_NORWAY_SOURCE = "api.met.no";
// `complete`, not `compact`: only it carries the 6-hour maximum and minimum
// temperature. Without them the high of a day in the 6-hourly part of the
// forecast would be the highest of four readings.
export const MET_FORECAST_URL = "https://api.met.no/weatherapi/locationforecast/2.0/complete";
export const MET_NORWAY_ATTRIBUTION =
  "Based on data from MET Norway (The Norwegian Meteorological Institute, https://api.met.no/), licensed under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). Daily values, feels-like temperature, wind in km/h and condition texts are derived by Strale and are not the responsibility of MET Norway.";
const MET_TIMEOUT_MS = 10_000;

const HOUR_MS = 3_600_000;
/** Used only when MET sends no readable Expires header. */
const FALLBACK_TTL_MS = 10 * 60_000;
/** A wrong Expires header must not pin one forecast for days. */
const MAX_TTL_MS = 24 * HOUR_MS;
/** A parsed forecast is about 90 small objects. */
export const MET_CACHE_MAX_ENTRIES = 500;

// ── Weather symbols ──────────────────────────────────────────────────────────

interface SymbolText {
  text: string;
  /** Orders a day's symbols: thunder, then intensity, then snow over sleet over rain. */
  severity: number;
}

/**
 * The 41 symbol codes of MET's legend
 * (https://github.com/metno/weathericons/blob/main/weather/legend.csv), without
 * the _day/_night/_polartwilight suffix.
 */
const SYMBOLS: ReadonlyMap<string, SymbolText> = buildSymbols();

function buildSymbols(): Map<string, SymbolText> {
  const map = new Map<string, SymbolText>([
    ["clearsky", { text: "Clear sky", severity: 0 }],
    ["fair", { text: "Fair", severity: 1 }],
    ["partlycloudy", { text: "Partly cloudy", severity: 2 }],
    ["cloudy", { text: "Cloudy", severity: 3 }],
    ["fog", { text: "Fog", severity: 4 }],
  ]);
  const kinds = ["rain", "sleet", "snow"];
  const intensities = ["light", "", "heavy"];
  for (const [k, kind] of kinds.entries()) {
    for (const [i, intensity] of intensities.entries()) {
      for (const showers of [false, true]) {
        for (const thunder of [false, true]) {
          const code = `${intensity}${kind}${showers ? "showers" : ""}${thunder ? "andthunder" : ""}`;
          const words = `${intensity} ${kind}${showers ? " showers" : ""}${thunder ? " and thunder" : ""}`.trim();
          const entry = {
            text: words[0].toUpperCase() + words.slice(1),
            severity: (thunder ? 100 : 0) + (i + 1) * 10 + k * 2 + (showers ? 0 : 1),
          };
          map.set(code, entry);
          // MET documents these two codes with a doubled "s" and says the
          // spelling stays; the correct spelling is accepted as well.
          if (code === "lightsleetshowersandthunder") map.set("lightssleetshowersandthunder", entry);
          if (code === "lightsnowshowersandthunder") map.set("lightssnowshowersandthunder", entry);
        }
      }
    }
  }
  return map;
}

function symbolText(code: string | null): SymbolText | null {
  return code === null ? null : SYMBOLS.get(code.replace(/_(day|night|polartwilight)$/, "")) ?? null;
}

/** The condition text of a MET symbol code; "Unknown" for an absent or undocumented code. */
export function conditionText(code: string | null): string {
  return symbolText(code)?.text ?? "Unknown";
}

// ── Reading the response ─────────────────────────────────────────────────────

interface MetPeriod {
  precipitationMm: number | null;
  symbol: string | null;
  maxC: number | null;
  minC: number | null;
}

export interface MetStep {
  /** Start of the step, epoch ms. */
  time: number;
  temperatureC: number | null;
  humidityPercent: number | null;
  windSpeedMs: number | null;
  windDirectionDeg: number | null;
  /** At sea level. */
  pressureHpa: number | null;
  cloudCoverPercent: number | null;
  dewPointC: number | null;
  /** Under a clear sky: clouds lower the real one. Left out of the later, 6-hourly steps. */
  uvIndexClearSky: number | null;
  next1h: MetPeriod | null;
  next6h: MetPeriod | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const obj = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === "object" ? (v as Record<string, unknown>) : {};

function parsePeriod(raw: unknown): MetPeriod | null {
  if (raw === null || typeof raw !== "object") return null;
  const details = obj(obj(raw).details);
  const symbol = obj(obj(raw).summary).symbol_code;
  return {
    precipitationMm: num(details.precipitation_amount),
    symbol: typeof symbol === "string" && symbol !== "" ? symbol : null,
    maxC: num(details.air_temperature_max),
    minC: num(details.air_temperature_min),
  };
}

/** The usable steps of a Locationforecast body, in time order. */
export function parseSteps(body: unknown): MetStep[] {
  const series = obj(obj(body).properties).timeseries;
  if (!Array.isArray(series)) return [];
  const steps: MetStep[] = [];
  for (const raw of series) {
    const { time: rawTime, data: rawData } = obj(raw);
    const time = typeof rawTime === "string" ? Date.parse(rawTime) : NaN;
    if (!Number.isFinite(time)) continue;
    const data = obj(rawData);
    const details = obj(obj(data.instant).details);
    steps.push({
      time,
      temperatureC: num(details.air_temperature),
      humidityPercent: num(details.relative_humidity),
      windSpeedMs: num(details.wind_speed),
      windDirectionDeg: num(details.wind_from_direction),
      pressureHpa: num(details.air_pressure_at_sea_level),
      cloudCoverPercent: num(details.cloud_area_fraction),
      dewPointC: num(details.dew_point_temperature),
      uvIndexClearSky: num(details.ultraviolet_index_clear_sky),
      next1h: parsePeriod(data.next_1_hours),
      next6h: parsePeriod(data.next_6_hours),
    });
  }
  return steps.sort((a, b) => a.time - b.time);
}

// ── Fetching, with MET's caching rules ───────────────────────────────────────

export interface MetForecast {
  steps: MetStep[];
  /** When MET last sent or confirmed this forecast, ISO 8601. */
  fetchedAt: string;
}

interface CacheEntry extends MetForecast {
  expiresAt: number;
  lastModified: string | null;
}

const cache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<CacheEntry>>();

export function clearMetForecastCacheForTest(): void {
  cache.clear();
  inFlight.clear();
}

export function metForecastCacheKeysForTest(): string[] {
  return [...cache.keys()];
}

/** At most 4 decimals, cut and not rounded, as MET's terms ask. */
export function truncateCoordinate(value: number): number {
  // toFixed first: 1.0001 * 10000 is 10000.999999999998 in floating point.
  const cut = Math.trunc(Number((value * 10_000).toFixed(4))) / 10_000;
  return cut === 0 ? 0 : cut;
}

function expiryFrom(res: Response, now: number): number {
  const expires = Date.parse(res.headers.get("expires") ?? "");
  if (!Number.isFinite(expires)) return now + FALLBACK_TTL_MS;
  return Math.min(expires, now + MAX_TTL_MS);
}

async function requestForecast(lat: number, lon: number, known: CacheEntry | undefined): Promise<CacheEntry> {
  const headers: Record<string, string> = {
    "User-Agent": STRALE_REGISTRY_USER_AGENT,
    Accept: "application/json",
  };
  if (known?.lastModified) headers["If-Modified-Since"] = known.lastModified;

  let res: Response;
  try {
    res = await fetch(`${MET_FORECAST_URL}?lat=${lat}&lon=${lon}`, {
      headers,
      signal: AbortSignal.timeout(MET_TIMEOUT_MS),
    });
  } catch (err) {
    throw fetchUnavailable(MET_NORWAY_UPSTREAM, err);
  }

  const now = Date.now();
  if (res.status === 304 && known) {
    return {
      ...known,
      expiresAt: expiryFrom(res, now),
      lastModified: res.headers.get("last-modified") ?? known.lastModified,
      fetchedAt: new Date(now).toISOString(),
    };
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw httpUnavailable(MET_NORWAY_UPSTREAM, res.status);
  }
  if (res.status === 203) {
    logWarn("met-norway-product-deprecated", "MET Norway answered HTTP 203: this Locationforecast version is deprecated or in beta", {
      url: MET_FORECAST_URL,
    });
  }

  let body: unknown;
  try {
    body = await readJsonWithLimit(res);
  } catch (err) {
    throw fetchUnavailable(MET_NORWAY_UPSTREAM, err);
  }
  const steps = parseSteps(body);
  if (steps.length === 0) throw unusable("the response held no forecast steps.");
  return {
    steps,
    expiresAt: expiryFrom(res, now),
    lastModified: res.headers.get("last-modified"),
    fetchedAt: new Date(now).toISOString(),
  };
}

function unusable(detail: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(MET_NORWAY_UPSTREAM, detail, { code: "unparseable", retryable: false });
}

/** The forecast for a point, from the cache until MET's Expires time has passed. */
export async function metForecast(latitude: number, longitude: number): Promise<MetForecast> {
  const lat = truncateCoordinate(latitude);
  const lon = truncateCoordinate(longitude);
  const key = `${lat},${lon}`;

  const known = cache.get(key);
  if (known && Date.now() < known.expiresAt) return known;

  // Simultaneous calls for one point share one request.
  let pending = inFlight.get(key);
  if (!pending) {
    pending = requestForecast(lat, lon, known).finally(() => inFlight.delete(key));
    inFlight.set(key, pending);
  }
  const entry = await pending;

  cache.delete(key);
  cache.set(key, entry);
  while (cache.size > MET_CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  return entry;
}

// ── Current weather ──────────────────────────────────────────────────────────

const round1 = (v: number): number => {
  const r = Math.round(v * 10) / 10;
  return r === 0 ? 0 : r;
};
const round1OrNull = (v: number | null): number | null => (v === null ? null : round1(v));
const toKmh = (ms: number): number => ms * 3.6;

/**
 * Feels-like temperature. MET publishes none; its FAQ describes how its own
 * Yr service derives one, and this follows it: the heat index above 26 °C with
 * humidity over 40 %, the wind chill below 10 °C with wind over 1.33 m/s, the
 * air temperature otherwise. Null when a value the rule needs is missing.
 */
export function feelsLikeC(tempC: number | null, humidityPercent: number | null, windMs: number | null): number | null {
  if (tempC === null) return null;
  if (tempC > 26) {
    if (humidityPercent === null) return null;
    return humidityPercent > 40 ? round1(heatIndexC(tempC, humidityPercent)) : round1(tempC);
  }
  if (tempC < 10) {
    if (windMs === null) return null;
    return windMs > 1.33 ? round1(windChillC(tempC, windMs)) : round1(tempC);
  }
  return round1(tempC);
}

/** Wind chill, the 2001 Joint Action Group formula (°C, km/h). */
function windChillC(t: number, windMs: number): number {
  const v = toKmh(windMs) ** 0.16;
  return 13.12 + 0.6215 * t - 11.37 * v + 0.3965 * t * v;
}

/** Heat index, the US National Weather Service procedure (Rothfusz regression, °F inside). */
function heatIndexC(tC: number, rh: number): number {
  const t = tC * 1.8 + 32;
  const simple = (0.5 * (t + 61 + (t - 68) * 1.2 + rh * 0.094) + t) / 2;
  let hi = simple;
  if (simple >= 80) {
    hi = -42.379 + 2.04901523 * t + 10.14333127 * rh - 0.22475541 * t * rh - 0.00683783 * t * t
      - 0.05481717 * rh * rh + 0.00122874 * t * t * rh + 0.00085282 * t * rh * rh - 0.00000199 * t * t * rh * rh;
    if (rh > 85 && t <= 87) hi += ((rh - 85) / 10) * ((87 - t) / 5);
  }
  return (hi - 32) / 1.8;
}

export interface CurrentWeather {
  temperature_c: number;
  feels_like_c: number | null;
  humidity_percent: number | null;
  precipitation_mm: number | null;
  wind_speed_kmh: number | null;
  wind_direction_deg: number | null;
  condition: string;
  pressure_hpa: number | null;
  cloud_cover_percent: number | null;
  dew_point_c: number | null;
  uv_index_clear_sky: number | null;
}

/** The step that holds `now`. A forecast that no longer reaches it is a failed upstream. */
export function currentWeather(steps: MetStep[], now: number): CurrentWeather {
  let index = steps.filter((s) => s.time <= now).length - 1;
  // MET's first step is the current hour; allow for a clock a little ahead of ours.
  if (index === -1 && steps.length > 0 && steps[0].time - now < HOUR_MS) index = 0;
  const step = steps[index];
  const next = steps[index + 1];
  if (!step || !next || now - step.time > 6 * HOUR_MS) {
    throw unusable("the forecast did not cover the current time.");
  }
  if (step.temperatureC === null) throw unusable("the current step held no air temperature.");
  return {
    temperature_c: round1(step.temperatureC),
    feels_like_c: feelsLikeC(step.temperatureC, step.humidityPercent, step.windSpeedMs),
    humidity_percent: step.humidityPercent,
    precipitation_mm: step.next1h?.precipitationMm ?? null,
    wind_speed_kmh: step.windSpeedMs === null ? null : round1(toKmh(step.windSpeedMs)),
    wind_direction_deg: step.windDirectionDeg,
    condition: conditionText(step.next1h?.symbol ?? step.next6h?.symbol ?? null),
    pressure_hpa: round1OrNull(step.pressureHpa),
    cloud_cover_percent: round1OrNull(step.cloudCoverPercent),
    dew_point_c: round1OrNull(step.dewPointC),
    uv_index_clear_sky: round1OrNull(step.uvIndexClearSky),
  };
}

// ── The next hours ───────────────────────────────────────────────────────────

/** MET gives hourly values for about 2.5 days, so two days are always within them. */
export const MAX_FORECAST_HOURS = 48;

export interface ForecastHour {
  /** Start of the hour on the place's own clock, ISO 8601 with its UTC offset. */
  time: string;
  temperature_c: number | null;
  feels_like_c: number | null;
  precipitation_mm: number | null;
  humidity_percent: number | null;
  wind_speed_kmh: number | null;
  wind_direction_deg: number | null;
  condition: string;
}

/** The hour that holds `now` and the ones after it, at most `count`. Only hours the source describes one by one; a 6-hour value is never spread over hours. */
export function hourlyForecast(steps: MetStep[], timeZone: string, now: number, count: number): ForecastHour[] {
  const localTime = localTimeFormatter(timeZone);
  return steps
    .filter((step) => step.next1h !== null && step.time + HOUR_MS > now && step.time < now + count * HOUR_MS)
    .slice(0, count)
    .map((step) => ({
      time: localTime(step.time),
      temperature_c: round1OrNull(step.temperatureC),
      feels_like_c: feelsLikeC(step.temperatureC, step.humidityPercent, step.windSpeedMs),
      precipitation_mm: step.next1h!.precipitationMm,
      humidity_percent: step.humidityPercent,
      wind_speed_kmh: step.windSpeedMs === null ? null : round1(toKmh(step.windSpeedMs)),
      wind_direction_deg: step.windDirectionDeg,
      condition: conditionText(step.next1h!.symbol),
    }));
}

/** Formats an instant as the zone's wall clock with its offset: 2026-07-01T08:00:00+02:00. */
function localTimeFormatter(timeZone: string): (ms: number) => string {
  const format = new Intl.DateTimeFormat("en-CA", {
    timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  });
  return (ms) => {
    const p = Object.fromEntries(format.formatToParts(ms).map((part) => [part.type, part.value]));
    const clock = `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;
    const offset = Math.round((Date.parse(`${clock}Z`) - ms) / 60_000);
    const two = (n: number) => String(n).padStart(2, "0");
    return `${clock}${offset < 0 ? "-" : "+"}${two(Math.floor(Math.abs(offset) / 60))}:${two(Math.abs(offset) % 60)}`;
  };
}

// ── Local days ───────────────────────────────────────────────────────────────

/** Formats an instant as the zone's calendar date, YYYY-MM-DD. */
function localDateFormatter(timeZone: string): (ms: number) => string {
  const format = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
  return (ms) => {
    const parts = Object.fromEntries(format.formatToParts(ms).map((p) => [p.type, p.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
}

/**
 * The first minute of a local calendar date. Found by bisection on the local
 * date itself, so it holds for 23- and 25-hour days, half-hour offsets and
 * zones whose clocks change at midnight (that day starts at 01:00).
 */
function localDayStart(date: string, localDate: (ms: number) => string): number {
  const utcMidnight = Date.parse(`${date}T00:00:00Z`);
  let before = (utcMidnight - 16 * HOUR_MS) / 60_000;
  let after = (utcMidnight + 16 * HOUR_MS) / 60_000;
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (localDate(middle * 60_000) >= date) after = middle;
    else before = middle;
  }
  return after * 60_000;
}

const nextDate = (date: string): string =>
  new Date(Date.parse(`${date}T00:00:00Z`) + 24 * HOUR_MS).toISOString().slice(0, 10);

interface CoveredPeriod extends MetPeriod {
  start: number;
  end: number;
  sixHours: boolean;
}

/** The forecast as back-to-back periods: 1-hour ones while steps are hourly, then 6-hour ones; never both for one hour. */
function periodsOf(steps: MetStep[]): CoveredPeriod[] {
  const periods: CoveredPeriod[] = [];
  let coveredTo = -Infinity;
  for (const [i, step] of steps.entries()) {
    if (step.time < coveredTo) continue;
    const gap = i + 1 < steps.length ? steps[i + 1].time - step.time : Infinity;
    const hourly = step.next1h !== null && (gap <= HOUR_MS || step.next6h === null);
    const period = hourly ? step.next1h : step.next6h;
    if (!period) continue;
    const end = step.time + (hourly ? HOUR_MS : 6 * HOUR_MS);
    periods.push({ ...period, start: step.time, end, sixHours: !hourly });
    coveredTo = end;
  }
  return periods;
}

export interface ForecastDay {
  date: string;
  high_c: number | null;
  low_c: number | null;
  precipitation_mm: number | null;
  condition: string;
  /** False when the forecast covers only part of the local day, as it always does for today. */
  complete_day: boolean;
  /** The part of the day these values describe, ISO 8601 UTC. */
  covers_from: string;
  covers_to: string;
}

/**
 * Daily values in the place's own time zone, starting today.
 *
 * - High and low: every reading within the day, plus the 6-hour maximum and
 *   minimum of periods that lie wholly within it. A 6-hour period across
 *   midnight adds only its readings, because its extreme may belong to the
 *   other day.
 * - Precipitation: the sum of the day's periods; a 6-hour period across
 *   midnight is divided by the hours on each side.
 * - Condition: the most severe one of the day, from periods with at least half
 *   their length within it.
 * - A day MET says nothing about is left out.
 */
export function summarizeDays(steps: MetStep[], timeZone: string, now: number, count = 7): ForecastDay[] {
  const localDate = localDateFormatter(timeZone);
  const periods = periodsOf(steps);
  const days: ForecastDay[] = [];

  let date = localDate(now);
  let start = localDayStart(date, localDate);
  for (let i = 0; i < count; i++) {
    const following = nextDate(date);
    const end = localDayStart(following, localDate);
    const day = summarizeDay(date, start, end, steps, periods);
    if (day) days.push(day);
    date = following;
    start = end;
  }
  return days;
}

function summarizeDay(date: string, start: number, end: number, steps: MetStep[], periods: CoveredPeriod[]): ForecastDay | null {
  const temperatures: number[] = [];
  let missing = false;
  for (const step of steps) {
    if (step.time < start || step.time >= end) continue;
    if (step.temperatureC === null) missing = true;
    else temperatures.push(step.temperatureC);
  }

  let precipitation: number | null = null;
  let worst: SymbolText | null = null;
  let covered = 0;
  let from = Infinity;
  let to = -Infinity;
  for (const p of periods) {
    const overlap = Math.min(p.end, end) - Math.max(p.start, start);
    if (overlap <= 0) continue;
    const length = p.end - p.start;
    covered += overlap;
    from = Math.min(from, Math.max(p.start, start));
    to = Math.max(to, Math.min(p.end, end));
    if (p.precipitationMm === null) missing = true;
    else precipitation = (precipitation ?? 0) + p.precipitationMm * (overlap / length);
    if (p.sixHours && overlap === length) {
      if (p.maxC !== null) temperatures.push(p.maxC);
      if (p.minC !== null) temperatures.push(p.minC);
    }
    const symbol = symbolText(p.symbol);
    if (symbol && overlap * 2 >= length && (worst === null || symbol.severity > worst.severity)) worst = symbol;
  }
  if (covered === 0 || (temperatures.length === 0 && precipitation === null && worst === null)) return null;

  return {
    date,
    high_c: temperatures.length ? round1(Math.max(...temperatures)) : null,
    low_c: temperatures.length ? round1(Math.min(...temperatures)) : null,
    precipitation_mm: round1OrNull(precipitation),
    condition: worst?.text ?? "Unknown",
    complete_day: covered === end - start && !missing,
    covers_from: new Date(from).toISOString(),
    covers_to: new Date(to).toISOString(),
  };
}
