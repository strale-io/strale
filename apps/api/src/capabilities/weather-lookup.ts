import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { GEOAPIFY_ATTRIBUTION } from "./lib/geoapify.js";
import {
  currentWeather,
  hourlyForecast,
  MAX_FORECAST_HOURS,
  MET_NORWAY_ATTRIBUTION,
  MET_NORWAY_SOURCE,
  metForecast,
  summarizeDays,
} from "./lib/met-norway.js";
import { matchedPlace, resolvePlace, type MatchedPlace } from "./lib/place-resolver.js";
import { TIME_ZONE_ATTRIBUTION, timeZoneAt } from "./lib/time-zone-at.js";

// Forecast: MET Norway (lib/met-norway.ts). Place names: Geoapify
// (lib/geoapify.ts), called only when the caller gives no coordinates. Both
// allow commercial use with the credit returned in `attribution`; until
// 2026-12-23 both came from Open-Meteo's free API, which does not.

// ── The tool ─────────────────────────────────────────────────────────────────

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
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) return DEFAULT_FORECAST_HOURS;
  const hours = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  if (!Number.isInteger(hours) || hours < 0 || hours > MAX_FORECAST_HOURS) {
    throw inputRefusal(
      `'hours' must be a whole number from 0 to ${MAX_FORECAST_HOURS}.`,
      "hours",
      "Send 'hours' as a whole number from 0 to 48, or leave it out for 24.",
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
