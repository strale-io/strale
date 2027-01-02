/**
 * weather-lookup on MET Norway: reading the response, local days, symbol
 * texts, MET's caching rules and failures. Place names are covered by
 * weather-lookup.test.ts.
 *
 * Nothing here was recorded live. The one real body is MET's documented
 * example (__fixtures__/documented/); the others are built in its shape.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { log } from "../lib/log.js";
import { sanitizeFailureReason } from "../lib/sanitize.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { getDirectExecutor } from "./index.js";
import { GEOAPIFY_ATTRIBUTION } from "./lib/geoapify.js";
import {
  clearMetForecastCacheForTest,
  conditionText,
  currentWeather,
  feelsLikeC,
  hourlyForecast,
  MET_CACHE_MAX_ENTRIES,
  MET_NORWAY_ATTRIBUTION,
  metForecast,
  metForecastCacheKeysForTest,
  parseSteps,
  summarizeDays,
  truncateCoordinate,
} from "./lib/met-norway.js";
import { TIME_ZONE_TILES_MAX, timeZoneAt, timeZoneTilesForTest } from "./lib/time-zone-at.js";
import "./weather-lookup.js";
import { clearPlaceCacheForTest } from "./lib/place-resolver.js";

const exec = getDirectExecutor("weather-lookup")!;
const HOUR = 3_600_000;
const utc = (iso: string) => Date.parse(`${iso}:00Z`);

const documented = JSON.parse(
  readFileSync(new URL("./__fixtures__/documented/met-norway-locationforecast.json", import.meta.url), "utf8"),
);

interface Spec {
  from: string;
  /** Hourly steps, then 6-hourly ones. */
  hours: number;
  sixHourly?: number;
  temp?: (ms: number) => number | undefined;
  rain?: (ms: number, hours: 1 | 6) => number | undefined;
  symbol?: (ms: number) => string;
  max?: (ms: number) => number;
  min?: (ms: number) => number;
}

/** A Locationforecast `complete` body: the last step holds only `instant`, as MET documents. */
function body(spec: Spec) {
  const { hours, sixHourly = 0, temp = () => 10, rain = () => 0, symbol = () => "cloudy" } = spec;
  const start = utc(spec.from);
  const times = [
    ...Array.from({ length: hours }, (_, i) => ({ t: start + i * HOUR, hourly: true })),
    ...Array.from({ length: sixHourly }, (_, i) => ({ t: start + hours * HOUR + i * 6 * HOUR, hourly: false })),
  ];
  const end = start + hours * HOUR + sixHourly * 6 * HOUR;
  const period = (t: number, h: 1 | 6) => ({
    summary: { symbol_code: symbol(t) },
    details: {
      precipitation_amount: rain(t, h),
      ...(h === 6 ? { air_temperature_max: spec.max?.(t), air_temperature_min: spec.min?.(t) } : {}),
    },
  });
  const instant = (t: number) => ({
    details: { air_temperature: temp(t), relative_humidity: 80, wind_speed: 5, wind_from_direction: 200 },
  });
  return {
    type: "Feature",
    properties: {
      timeseries: [
        ...times.map(({ t, hourly }) => ({
          time: new Date(t).toISOString().replace(".000Z", "Z"),
          data: {
            instant: instant(t),
            ...(hourly ? { next_1_hours: period(t, 1) } : {}),
            next_6_hours: period(t, 6),
          },
        })),
        { time: new Date(end).toISOString(), data: { instant: instant(end) } },
      ],
    },
  };
}

const steps = (spec: Spec) => parseSteps(body(spec));

describe("symbol texts", () => {
  // MET's legend, all 41 codes, spelled as MET spells them:
  // https://github.com/metno/weathericons/blob/main/weather/legend.csv
  const LEGEND: Array<[string, string]> = [
    ["clearsky", "Clear sky"], ["fair", "Fair"], ["partlycloudy", "Partly cloudy"], ["cloudy", "Cloudy"], ["fog", "Fog"],
    ["lightrainshowers", "Light rain showers"], ["rainshowers", "Rain showers"], ["heavyrainshowers", "Heavy rain showers"],
    ["lightrainshowersandthunder", "Light rain showers and thunder"], ["rainshowersandthunder", "Rain showers and thunder"], ["heavyrainshowersandthunder", "Heavy rain showers and thunder"],
    ["lightsleetshowers", "Light sleet showers"], ["sleetshowers", "Sleet showers"], ["heavysleetshowers", "Heavy sleet showers"],
    ["lightssleetshowersandthunder", "Light sleet showers and thunder"], ["sleetshowersandthunder", "Sleet showers and thunder"], ["heavysleetshowersandthunder", "Heavy sleet showers and thunder"],
    ["lightsnowshowers", "Light snow showers"], ["snowshowers", "Snow showers"], ["heavysnowshowers", "Heavy snow showers"],
    ["lightssnowshowersandthunder", "Light snow showers and thunder"], ["snowshowersandthunder", "Snow showers and thunder"], ["heavysnowshowersandthunder", "Heavy snow showers and thunder"],
    ["lightrain", "Light rain"], ["rain", "Rain"], ["heavyrain", "Heavy rain"],
    ["lightrainandthunder", "Light rain and thunder"], ["rainandthunder", "Rain and thunder"], ["heavyrainandthunder", "Heavy rain and thunder"],
    ["lightsleet", "Light sleet"], ["sleet", "Sleet"], ["heavysleet", "Heavy sleet"],
    ["lightsleetandthunder", "Light sleet and thunder"], ["sleetandthunder", "Sleet and thunder"], ["heavysleetandthunder", "Heavy sleet and thunder"],
    ["lightsnow", "Light snow"], ["snow", "Snow"], ["heavysnow", "Heavy snow"],
    ["lightsnowandthunder", "Light snow and thunder"], ["snowandthunder", "Snow and thunder"], ["heavysnowandthunder", "Heavy snow and thunder"],
  ];

  it("covers the 41 documented codes, with and without a day, night or polar twilight suffix", () => {
    expect(new Set(LEGEND.map(([code]) => code)).size).toBe(41);
    for (const [code, text] of LEGEND) {
      for (const suffix of ["", "_day", "_night", "_polartwilight"]) {
        expect(conditionText(code + suffix), code + suffix).toBe(text);
      }
    }
  });

  it("also reads the two misspelled codes when spelled correctly", () => {
    expect(conditionText("lightsleetshowersandthunder_day")).toBe("Light sleet showers and thunder");
    expect(conditionText("lightsnowshowersandthunder_night")).toBe("Light snow showers and thunder");
  });

  it("says Unknown for a code it does not know, and for none", () => {
    expect(conditionText("raining_frogs")).toBe("Unknown");
    expect(conditionText(null)).toBe("Unknown");
  });
});

describe("current weather", () => {
  it("maps MET's documented example: units, next hour's precipitation, condition", () => {
    const [first] = parseSteps(documented);
    // The documented example holds one step; a real answer goes on.
    const series = [first, { ...first, time: first.time + HOUR }];
    expect(currentWeather(series, utc("2020-06-10T13:40"))).toEqual({
      temperature_c: 20.7,
      feels_like_c: 20.7,
      humidity_percent: 48.6,
      precipitation_mm: 0,
      wind_speed_kmh: 9, // 2.5 m/s
      wind_direction_deg: 151.8,
      condition: "Partly cloudy",
      pressure_hpa: 1020.5, cloud_cover_percent: 58, dew_point_c: 9.5, uv_index_clear_sky: null,
    });
  });

  it("takes the step that holds now, not the first one", () => {
    const s = steps({ from: "2026-07-01T06:00", hours: 6, temp: (t) => new Date(t).getUTCHours() });
    expect(currentWeather(s, utc("2026-07-01T08:59")).temperature_c).toBe(8);
  });

  it("returns null for a value MET left out, never a stand-in", () => {
    const b = body({ from: "2026-07-01T06:00", hours: 2, temp: () => 5 });
    const data = b.properties.timeseries[0].data as Record<string, any>;
    data.instant.details = { air_temperature: 5 };
    delete data.next_1_hours;
    delete data.next_6_hours;
    expect(currentWeather(parseSteps(b), utc("2026-07-01T06:10"))).toEqual({
      temperature_c: 5, feels_like_c: null, humidity_percent: null, precipitation_mm: null,
      wind_speed_kmh: null, wind_direction_deg: null, condition: "Unknown",
      pressure_hpa: null, cloud_cover_percent: null, dew_point_c: null, uv_index_clear_sky: null,
    });
  });

  it("does not report 6 hours of rain as the next hour's", () => {
    const s = steps({ from: "2026-07-01T06:00", hours: 0, sixHourly: 2, rain: () => 12 });
    expect(currentWeather(s, utc("2026-07-01T07:00")).precipitation_mm).toBeNull();
  });

  it.each([
    ["ended before now", "2026-07-02T12:00"],
    ["starts well after now", "2026-06-30T12:00"],
  ])("refuses, unbilled, a forecast that %s", (_what, now) => {
    const s = steps({ from: "2026-07-01T06:00", hours: 6 });
    let error: unknown;
    try { currentWeather(s, utc(now)); } catch (e) { error = e; }
    expect(outcomeFromError(error)).toMatchObject({ billable: false, fault: "provider" });
  });

  it("feels like: wind chill in cold wind, heat index in humid heat, air temperature otherwise", () => {
    // Published table values: -10 °C at 20 km/h is -18; 32.2 °C (90 °F) at 70 % is 41.1 °C (106 °F).
    expect(feelsLikeC(-10, 80, 20 / 3.6)).toBeCloseTo(-17.9, 1);
    expect(feelsLikeC(32.2222, 70, 3)).toBeCloseTo(41.1, 0);
    expect(feelsLikeC(15, 80, 10)).toBe(15);
    expect(feelsLikeC(5, 80, 1)).toBe(5);
    expect(feelsLikeC(35, 30, 1)).toBe(35);
    expect(feelsLikeC(35, null, 1)).toBeNull();
    expect(feelsLikeC(5, 80, null)).toBeNull();
    expect(feelsLikeC(null, 80, 5)).toBeNull();
  });
});

describe("the next hours", () => {
  it("gives the place's own clock, across midnight and a clock change", () => {
    // Stockholm leaves summer time at 01:00 UTC on 2026-10-25: 02:00 comes twice.
    const s = steps({ from: "2026-10-24T22:00", hours: 6, rain: (t) => new Date(t).getUTCHours() / 10 });
    expect(hourlyForecast(s, "Europe/Stockholm", utc("2026-10-24T22:30"), 5).map((h) => [h.time, h.precipitation_mm])).toEqual([
      ["2026-10-25T00:00:00+02:00", 2.2],
      ["2026-10-25T01:00:00+02:00", 2.3],
      ["2026-10-25T02:00:00+02:00", 0],
      ["2026-10-25T02:00:00+01:00", 0.1],
      ["2026-10-25T03:00:00+01:00", 0.2],
    ]);
    expect(hourlyForecast(s, "Asia/Kolkata", utc("2026-10-24T22:00"), 1)[0].time).toBe("2026-10-25T03:30:00+05:30");
    expect(hourlyForecast(s, "America/St_Johns", utc("2026-10-24T22:00"), 1)[0].time).toBe("2026-10-24T19:30:00-02:30");
  });

  it("gives every value of an hour, in the same units as the current weather", () => {
    const s = steps({ from: "2026-07-01T06:00", hours: 2, symbol: () => "lightrain" });
    expect(hourlyForecast(s, "UTC", utc("2026-07-01T06:00"), 1)).toEqual([{
      time: "2026-07-01T06:00:00+00:00", temperature_c: 10, feels_like_c: 10, precipitation_mm: 0,
      humidity_percent: 80, wind_speed_kmh: 18, wind_direction_deg: 200, condition: "Light rain",
    }]);
  });

  it("never spreads a 6-hour value over hours: fewer hours come back when the source has fewer", () => {
    const s = steps({ from: "2026-07-01T06:00", hours: 3, sixHourly: 4 });
    for (const step of s.slice(3)) expect(step.next1h).toBeNull();
    expect(hourlyForecast(s, "UTC", utc("2026-07-01T06:00"), 24)).toHaveLength(3);
  });
});

describe("local days", () => {
  it("groups readings by the place's own date, not the UTC date", () => {
    // Auckland is UTC+13 in January: its 2 January starts at 11:00 UTC on the 1st.
    const s = steps({ from: "2026-01-01T00:00", hours: 60, temp: (t) => (t < utc("2026-01-01T11:00") ? 30 : 12) });
    const days = summarizeDays(s, "Pacific/Auckland", utc("2026-01-01T00:20"));
    expect(days[0]).toMatchObject({ date: "2026-01-01", high_c: 30, low_c: 30 });
    expect(days[1]).toMatchObject({
      date: "2026-01-02", high_c: 12, complete_day: true,
      covers_from: "2026-01-01T11:00:00.000Z", covers_to: "2026-01-02T11:00:00.000Z",
    });
  });

  it("starts with the place's today, also when UTC is already on another date", () => {
    const s = steps({ from: "2026-01-02T02:00", hours: 60 });
    expect(summarizeDays(s, "America/Los_Angeles", utc("2026-01-02T02:10"))[0].date).toBe("2026-01-01");
  });

  it("splits hours at a half-hour offset's midnight", () => {
    // Kolkata's 2 January starts at 18:30 UTC, in the middle of a step.
    const s = steps({ from: "2026-01-01T18:00", hours: 40, rain: (_t, h) => h });
    const days = summarizeDays(s, "Asia/Kolkata", utc("2026-01-01T18:05"));
    expect(days[0]).toMatchObject({ date: "2026-01-01", precipitation_mm: 0.5, complete_day: false });
    expect(days[1]).toMatchObject({ date: "2026-01-02", precipitation_mm: 24, complete_day: true });
  });

  it.each([
    ["spring, 23 hours", "2026-03-28T23:00", "2026-03-29", 23, "2026-03-29T22:00:00.000Z"],
    ["autumn, 25 hours", "2026-10-24T22:00", "2026-10-25", 25, "2026-10-25T23:00:00.000Z"],
  ])("a clock-change day in Stockholm is complete with its own length (%s)", (_n, from, date, hours, to) => {
    const s = steps({ from, hours: 60, rain: () => 1 });
    const [day, following] = summarizeDays(s, "Europe/Stockholm", utc(from));
    expect(day).toMatchObject({ date, precipitation_mm: hours, complete_day: true, covers_to: to });
    expect(following).toMatchObject({ precipitation_mm: 24, covers_from: to });
  });

  it("handles a zone whose clocks change at midnight", () => {
    // Santiago has no 00:00 on 6 September 2026: the day starts at 01:00, 04:00 UTC.
    const s = steps({ from: "2026-09-05T04:00", hours: 60, rain: () => 1 });
    const days = summarizeDays(s, "America/Santiago", utc("2026-09-05T04:00"));
    expect(days.slice(0, 2)).toMatchObject([
      { date: "2026-09-05", precipitation_mm: 24, complete_day: true },
      { date: "2026-09-06", precipitation_mm: 23, complete_day: true, covers_from: "2026-09-06T04:00:00.000Z" },
    ]);
  });

  it("marks today as partial and says which hours its values describe", () => {
    // MET's forecast starts at the current hour; the morning is not in it.
    const s = steps({ from: "2026-07-01T15:00", hours: 60, temp: (t) => (t < utc("2026-07-01T20:00") ? 18 : 14) });
    const [today, tomorrow] = summarizeDays(s, "Europe/London", utc("2026-07-01T15:30"));
    expect(today).toEqual({
      date: "2026-07-01", high_c: 18, low_c: 14, precipitation_mm: 0, condition: "Cloudy",
      complete_day: false, covers_from: "2026-07-01T15:00:00.000Z", covers_to: "2026-07-01T23:00:00.000Z",
    });
    expect(tomorrow.complete_day).toBe(true);
  });

  it("marks the last day partial when the forecast ends within it, and leaves out days beyond it", () => {
    const s = steps({ from: "2026-01-01T00:00", hours: 30 });
    const days = summarizeDays(s, "UTC", utc("2026-01-01T00:00"));
    expect(days.map((d) => [d.date, d.complete_day])).toEqual([["2026-01-01", true], ["2026-01-02", false]]);
    expect(days[1].covers_to).toBe("2026-01-02T06:00:00.000Z");
  });

  it("gives seven whole days from the hourly and the 6-hourly part, counting no hour twice", () => {
    const s = steps({ from: "2026-01-01T00:00", hours: 60, sixHourly: 24, rain: (_t, h) => h });
    const days = summarizeDays(s, "UTC", utc("2026-01-01T00:00"));
    expect(days).toHaveLength(7);
    for (const day of days) expect(day).toMatchObject({ precipitation_mm: 24, complete_day: true });
  });

  it("uses the 6-hour period of a step whose next step is 6 hours away, also when it has an hourly one", () => {
    const b = body({ from: "2026-01-01T00:00", hours: 0, sixHourly: 8, rain: (_t, h) => h });
    for (const step of b.properties.timeseries.slice(0, -1)) {
      Object.assign(step.data, { next_1_hours: { summary: { symbol_code: "cloudy" }, details: { precipitation_amount: 1 } } });
    }
    expect(summarizeDays(parseSteps(b), "UTC", utc("2026-01-01T00:00"))[0]).toMatchObject({ precipitation_mm: 24, complete_day: true });
  });

  it("bridges a missing hourly period with the 6-hour one, still counting no hour twice", () => {
    const b = body({ from: "2026-01-01T00:00", hours: 30, rain: (_t, h) => h });
    delete (b.properties.timeseries[4].data as Record<string, unknown>).next_1_hours;
    expect(summarizeDays(parseSteps(b), "UTC", utc("2026-01-01T00:00"))[0]).toMatchObject({ precipitation_mm: 24, complete_day: true });
  });

  it("uses the 6-hour maximum and minimum of periods within the day", () => {
    const s = steps({ from: "2026-01-01T00:00", hours: 0, sixHourly: 8, temp: () => 10, max: () => 17, min: () => 3 });
    expect(summarizeDays(s, "UTC", utc("2026-01-01T00:00"))[0]).toMatchObject({ high_c: 17, low_c: 3 });
  });

  it("does not credit a day with the extreme of a 6-hour period that crosses midnight", () => {
    // UTC+1: the 18:00 UTC period on the 1st runs to 01:00 local on the 2nd.
    const cross = utc("2026-01-01T18:00");
    const s = steps({
      from: "2026-01-01T00:00", hours: 0, sixHourly: 12, temp: () => 10,
      max: (t) => (t === cross ? 40 : 11), min: () => 9, rain: (t) => (t === cross ? 6 : 0),
    });
    const days = summarizeDays(s, "Africa/Lagos", utc("2026-01-01T00:00"));
    expect(days[0]).toMatchObject({ date: "2026-01-01", high_c: 11, precipitation_mm: 5 });
    expect(days[1]).toMatchObject({ date: "2026-01-02", high_c: 11, precipitation_mm: 1 });
  });

  it("reports the most severe condition of the day", () => {
    const bySeverity = ["clearsky_day", "cloudy", "fog", "lightrain", "heavyrain", "lightrainandthunder"];
    for (let i = 1; i < bySeverity.length; i++) {
      const s = steps({ from: "2026-01-01T00:00", hours: 30, symbol: (t) => (new Date(t).getUTCHours() === 9 ? bySeverity[i] : bySeverity[i - 1]) });
      expect(summarizeDays(s, "UTC", utc("2026-01-01T00:00"))[0].condition).toBe(conditionText(bySeverity[i]));
    }
  });

  it("marks a day with a missing value as incomplete and invents nothing", () => {
    const noon = utc("2026-01-01T12:00");
    const noRain = steps({ from: "2026-01-01T00:00", hours: 30, rain: (t) => (t === noon ? undefined : 1) });
    expect(summarizeDays(noRain, "UTC", utc("2026-01-01T00:00"))[0]).toMatchObject({ precipitation_mm: 23, complete_day: false });
    const noTemperature = steps({ from: "2026-01-01T00:00", hours: 30, temp: (t) => (t === noon ? undefined : 10) });
    expect(summarizeDays(noTemperature, "UTC", utc("2026-01-01T00:00"))[0]).toMatchObject({ high_c: 10, low_c: 10, complete_day: false });
    const nothing = steps({ from: "2026-01-01T00:00", hours: 30, rain: () => undefined, temp: () => undefined, symbol: () => "" });
    expect(summarizeDays(nothing, "UTC", utc("2026-01-01T00:00"))).toEqual([]);
  });
});

describe("requests to MET", () => {
  const NOW = utc("2026-07-01T06:20");
  const http = (value: number) => new Date(value).toUTCString();
  const answer = (headers: Record<string, string> = {}, status = 200) =>
    new Response(JSON.stringify(body({ from: "2026-07-01T06:00", hours: 60, sixHourly: 28 })), { status, headers });
  const fetchMock = vi.fn();
  const headersOf = (call: number) => new Headers(fetchMock.mock.calls[call][1].headers);

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    clearMetForecastCacheForTest();
    clearPlaceCacheForTest();
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("cuts coordinates to 4 decimals without rounding or floating-point loss", () => {
    expect(truncateCoordinate(59.99999)).toBe(59.9999);
    expect(truncateCoordinate(-0.12579)).toBe(-0.1257);
    expect(truncateCoordinate(1.0001)).toBe(1.0001);
    expect(truncateCoordinate(18.0686)).toBe(18.0686);
    expect(Object.is(truncateCoordinate(-0.00001), 0)).toBe(true);
  });

  it("identifies itself by name and website, with no e-mail address", async () => {
    fetchMock.mockResolvedValue(answer());
    await exec({ latitude: 59.329312, longitude: 18.068612 });
    expect(String(fetchMock.mock.calls[0][0])).toBe("https://api.met.no/weatherapi/locationforecast/2.0/complete?lat=59.3293&lon=18.0686");
    expect(headersOf(0).get("user-agent")).toBe(STRALE_REGISTRY_USER_AGENT);
    expect(STRALE_REGISTRY_USER_AGENT).toMatch(/strale\.io/);
    expect(STRALE_REGISTRY_USER_AGENT).not.toContain("@");
  });

  it("asks nothing again before Expires, whoever asks and however the place is named", async () => {
    fetchMock.mockImplementation(async () => answer({ expires: http(NOW + 30 * 60_000) }));
    const first = await exec({ city: "Home", latitude: 59.32931, longitude: 18.06861 });
    vi.setSystemTime(NOW + 29 * 60_000);
    const second = await exec({ city: "Office", latitude: 59.32939, longitude: 18.06869 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(metForecastCacheKeysForTest()).toEqual(["59.3293,18.0686"]);
    // A cached answer says when the forecast was really fetched.
    expect(second.provenance.fetched_at).toBe(first.provenance.fetched_at);
  });

  it.each([
    ["is missing", {}, 10 * 60_000],
    ["is unreadable", { expires: "soon" }, 10 * 60_000],
    ["is a week ahead", { expires: http(NOW + 7 * 24 * HOUR) }, 24 * HOUR],
  ])("when Expires %s, asks again after its own limit and not before", async (_what, headers, limit) => {
    fetchMock.mockImplementation(async () => answer(headers as Record<string, string>));
    await metForecast(1, 1);
    vi.setSystemTime(NOW + limit - 1000);
    await metForecast(1, 1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + limit);
    await metForecast(1, 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("moves 'current' on with the clock inside a cached forecast", async () => {
    fetchMock.mockResolvedValueOnce(new Response(
      JSON.stringify(body({ from: "2026-07-01T06:00", hours: 60, temp: (t) => new Date(t).getUTCHours() })),
      { headers: { expires: http(NOW + 2 * HOUR) } },
    ));
    expect((await exec({ latitude: 1, longitude: 1 })).output.current).toMatchObject({ temperature_c: 6 });
    vi.setSystemTime(NOW + HOUR);
    expect((await exec({ latitude: 1, longitude: 1 })).output.current).toMatchObject({ temperature_c: 7 });
  });

  it("revalidates with If-Modified-Since, and a 304 renews the entry", async () => {
    const modified = http(NOW - 60_000);
    fetchMock
      .mockResolvedValueOnce(answer({ expires: http(NOW + 10 * 60_000), "last-modified": modified }))
      .mockResolvedValueOnce(new Response(null, { status: 304, headers: { expires: http(NOW + 40 * 60_000) } }));
    await metForecast(1, 1);
    vi.setSystemTime(NOW + 11 * 60_000);
    const renewed = await metForecast(1, 1);
    expect(headersOf(0).has("if-modified-since")).toBe(false);
    expect(headersOf(1).get("if-modified-since")).toBe(modified);
    expect(renewed.steps.length).toBeGreaterThan(60);
    expect(renewed.fetchedAt).toBe(new Date(NOW + 11 * 60_000).toISOString());
    vi.setSystemTime(NOW + 39 * 60_000);
    await metForecast(1, 1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shares one request between simultaneous calls for a point", async () => {
    fetchMock.mockImplementation(async () => answer({ expires: http(NOW + HOUR) }));
    await Promise.all([metForecast(1, 1), metForecast(1, 1), metForecast(1, 1)]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the cache bounded", async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(body({ from: "2026-07-01T06:00", hours: 1 }))));
    for (let i = 0; i <= MET_CACHE_MAX_ENTRIES; i++) await metForecast(i / 100, 0);
    const keys = metForecastCacheKeysForTest();
    expect(keys).toHaveLength(MET_CACHE_MAX_ENTRIES);
    expect(keys).not.toContain("0,0");
  });

  it.each([403, 422, 429, 500, 502, 503])("HTTP %i is an unbilled upstream failure and is not cached", async (status) => {
    fetchMock.mockResolvedValueOnce(new Response("no", { status }));
    const error = await exec({ latitude: 1, longitude: 1 }).catch((e: unknown) => e);
    expect(outcomeFromError(error)).toMatchObject({ billable: false, fault: "provider", retryable: status === 429 || status >= 500 });
    fetchMock.mockResolvedValueOnce(answer());
    await expect(exec({ latitude: 1, longitude: 1 })).resolves.toBeDefined();
  });

  it("does not pass off an expired forecast when the refresh fails", async () => {
    fetchMock.mockResolvedValueOnce(answer({ expires: http(NOW + 60_000) })).mockResolvedValueOnce(new Response("no", { status: 503 }));
    await exec({ latitude: 1, longitude: 1 });
    vi.setSystemTime(NOW + 2 * 60_000);
    await expect(exec({ latitude: 1, longitude: 1 })).rejects.toThrow(/Upstream unavailable: MET Norway/);
  });

  it.each([
    ["a timeout", () => Promise.reject(new DOMException("timed out", "TimeoutError"))],
    ["a network error", () => Promise.reject(new TypeError("fetch failed"))],
    ["a body that is not JSON", () => Promise.resolve(new Response("<html>"))],
    ["a body without steps", () => Promise.resolve(new Response("{}"))],
  ])("%s is an unbilled upstream failure", async (_what, respond) => {
    fetchMock.mockImplementation(respond);
    const error = await exec({ latitude: 1, longitude: 1 }).catch((e: unknown) => e);
    expect(outcomeFromError(error)).toMatchObject({ billable: false, fault: "provider" });
  });

  it("still answers on HTTP 203, MET's sign that the version is being retired, and logs a warning", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => {});
    try {
      fetchMock.mockResolvedValueOnce(answer());
      await exec({ latitude: 2, longitude: 2 });
      expect(warn).not.toHaveBeenCalled();
      fetchMock.mockResolvedValueOnce(answer({}, 203));
      await expect(exec({ latitude: 1, longitude: 1 })).resolves.toBeDefined();
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ label: "met-norway-product-deprecated" }),
        expect.stringContaining("HTTP 203"),
      );
    } finally {
      warn.mockRestore();
    }
  });

  it("answers coordinates without a geocoder or its key, in the place's own time zone, with MET's credit", async () => {
    vi.stubEnv("GEOAPIFY_API_KEY", "");
    fetchMock.mockResolvedValue(answer());
    const { output, provenance } = await exec({ city: "Stockholm", latitude: 59.3293, longitude: 18.0686 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(output).toMatchObject({
      location: "Stockholm",
      coordinates: { latitude: 59.3293, longitude: 18.0686 },
      timezone: "Europe/Stockholm",
      current: { temperature_c: 10, humidity_percent: 80, condition: "Cloudy" },
    });
    expect(output.forecast_7day).toHaveLength(7);
    expect(output.attribution).toContain(MET_NORWAY_ATTRIBUTION);
    expect(output.attribution).toContain("OpenStreetMap");
    expect(output.attribution).not.toContain("Geoapify");
    expect(provenance).toMatchObject({ source: "api.met.no", attribution: output.attribution });
  });

  it("gives the next 24 hours unless asked for another number, and never asks MET twice for them", async () => {
    fetchMock.mockResolvedValue(answer());
    const at = (more: object) => exec({ latitude: 59.3293, longitude: 18.0686, ...more }).then((r) => r.output.forecast_hourly);
    expect(await at({})).toHaveLength(24);
    expect(await at({ hours: 48 })).toHaveLength(48);
    expect(await at({ hours: "6" })).toHaveLength(6);
    expect(await at({ hours: 0 })).toEqual([]);
    expect(await at({ hours: " " })).toHaveLength(24);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(["59.3293, 18.0686", "(59.3293;18.0686)"])("reads %s as a position, with no geocoder", async (text) => {
    vi.stubEnv("GEOAPIFY_API_KEY", "");
    fetchMock.mockResolvedValue(answer());
    const { output } = await exec({ query: text });
    expect(output).toMatchObject({ coordinates: { latitude: 59.3293, longitude: 18.0686 }, matched_place: null, location: text });
  });

  it("does not read whole numbers as a position", async () => {
    vi.stubEnv("GEOAPIFY_API_KEY", "");
    await expect(exec({ city: "10, 20" })).rejects.toThrow(/not configured/);
  });

  it("needs the geocoder's key for a place name, and says so before any request", async () => {
    vi.stubEnv("GEOAPIFY_API_KEY", "");
    await expect(exec({ city: "Stockholm" })).rejects.toThrow(/not configured/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses the geocoder's time zone and credit for a place name", async () => {
    vi.stubEnv("GEOAPIFY_API_KEY", "test-key");
    fetchMock.mockImplementation(async (url: string) => String(url).includes("geoapify")
      ? new Response(JSON.stringify({ results: [{ result_type: "city", city: "Urumqi", country: "China", country_code: "cn", lat: 43.8, lon: 87.6, timezone: { name: "Asia/Shanghai" }, rank: { match_type: "full_match", confidence: 1 } }] }))
      : answer());
    const { output } = await exec({ city: "Urumqi" });
    expect(output.timezone).toBe("Asia/Shanghai");
    expect(output.attribution).toContain(GEOAPIFY_ATTRIBUTION);
  });

  it.each([
    [{ latitude: 91, longitude: 0 }, /'latitude' must be between/],
    [{ latitude: 0, longitude: -181 }, /'longitude' must be between/],
    [{ latitude: 1, longitude: 1, hours: 49 }, /'hours' must be a whole number from 0 to 48/],
    [{ latitude: 1, longitude: 1, hours: 1.5 }, /'hours' must be/],
    [{ latitude: 1, longitude: 1, hours: "day" }, /'hours' must be/],
    [{ latitude: "", longitude: "" }, /is required/],
    [{}, /'city' \(location name\) or 'latitude'\/'longitude' is required\./],
  ])("refuses %j before any request", async (input, message) => {
    await expect(exec(input)).rejects.toThrow(message);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("time zones for coordinates", () => {
  it("keeps the boundary data it holds in memory bounded, and still answers right", () => {
    for (let latitude = -60; latitude < 75; latitude += 3) {
      for (let longitude = -180; longitude < 180; longitude += 3) {
        timeZoneAt(latitude + 0.37, longitude + 0.41);
      }
    }
    expect(timeZoneTilesForTest()).toHaveLength(TIME_ZONE_TILES_MAX);
    const last = timeZoneTilesForTest().at(-1);
    expect(timeZoneAt(59.3293, 18.0686)).toBe("Europe/Stockholm");
    expect(timeZoneAt(40.7127, -74.006)).toBe("America/New_York");
    // The tiles used last stay; the oldest made room.
    expect(timeZoneTilesForTest()).toContain(last);
    expect(timeZoneTilesForTest()).toHaveLength(TIME_ZONE_TILES_MAX);
  });
});

describe("failure messages shown to callers", () => {
  it.each(["Open-Meteo", "MET Norway", "Geoapify"])("do not name %s", (provider) => {
    expect(sanitizeFailureReason(`Upstream unavailable: ${provider} answered HTTP 503.`)).toBe("external service unavailable: External web service answered HTTP 503.");
  });
});
