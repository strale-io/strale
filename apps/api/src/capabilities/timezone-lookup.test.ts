/** timezone-lookup, checked for every ISO country code against the tz database's own zone.tab. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { ALL_ISO_IDENTIFIERS } from "./lib/iso-3166.js";
import { FIXED_ABBREVIATIONS, SEVERAL_MEANINGS } from "./timezone-lookup.js";

const ZONE_TAB = JSON.parse(readFileSync(new URL("./__fixtures__/iana-zone-tab-2026e.json", import.meta.url), "utf8")).zones as Record<string, string[]>;
const UNINHABITED = ["BV", "HM"];

type Zone = { timezone: string | null; abbreviation: string | null; utc_offset: string | null; utc_offset_hours: number | null; is_dst: boolean | null; current_local_time: string | null };
type Output = Zone & { timezones: Zone[]; timezone_count: number; country_code: string | null; note: string | null };
async function lookup(query: string): Promise<Output> {
  return (await getExecutor("timezone-lookup")!({ query })).output as unknown as Output;
}
const at = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ["Date"] });
afterEach(() => vi.useRealTimers());

describe("timezone-lookup", () => {
  it("returns the zones of every ISO country code", async () => {
    const wrong: string[] = [];
    for (const { alpha_2 } of ALL_ISO_IDENTIFIERS) {
      if (UNINHABITED.includes(alpha_2) || alpha_2 === "XK") continue;
      const out = await lookup(alpha_2).catch(() => null);
      const got = out?.timezones?.map((z) => z.timezone) ?? [];
      // A later tz release may add zones, so only a missing one is an error.
      if (ZONE_TAB[alpha_2].some((zone) => !got.includes(zone)) || out?.country_code !== alpha_2) wrong.push(alpha_2);
    }
    expect(wrong).toEqual([]);
    expect(Object.keys(ZONE_TAB).filter((c) => !ALL_ISO_IDENTIFIERS.some((i) => i.alpha_2 === c))).toEqual([]);
  });

  it("names one zone only when the whole country keeps one time", async () => {
    at("2026-12-24T12:00:00Z");
    for (const code of ["US", "RU", "AU", "BR", "ES", "PT", "FR", "NZ", "ID", "CA", "MX"].filter((c) => ZONE_TAB[c].length > 1)) {
      const out = await lookup(code);
      expect(out.timezone, code).toBeNull();
      expect(out.utc_offset, code).toBeNull();
      expect(out.note, code).toContain("more than one time");
      expect(new Set(out.timezones.map((z) => z.utc_offset_hours)).size, code).toBeGreaterThan(1);
    }
    const one = { SE: "Europe/Stockholm", DE: "Europe/Berlin", AR: "America/Argentina/Buenos_Aires", MY: "Asia/Kuala_Lumpur", XK: "Europe/Belgrade", IN: "Asia/Kolkata", UZ: "Asia/Tashkent" };
    for (const [code, zone] of Object.entries(one)) expect(await lookup(code), code).toMatchObject({ timezone: zone, note: null });
  });

  it("gives the right offset beyond 12 hours and for quarter hours", async () => {
    at("2026-12-24T12:00:00Z");
    expect(await lookup("TO")).toMatchObject({ utc_offset: "UTC+13", utc_offset_hours: 13 });
    expect(await lookup("Auckland")).toMatchObject({ utc_offset: "UTC+13", is_dst: true });
    expect(await lookup("Nepal")).toMatchObject({ utc_offset: "UTC+5.75", utc_offset_hours: 5.75 });
    expect(await lookup("Mumbai")).toMatchObject({ utc_offset: "UTC+5.5", utc_offset_hours: 5.5 });
  });

  it("knows summer from winter on both sides of the equator", async () => {
    at("2026-12-24T12:00:00Z");
    expect((await lookup("Sydney")).is_dst).toBe(true);
    expect((await lookup("Stockholm")).is_dst).toBe(false);
    at("2026-07-01T12:00:00Z");
    expect((await lookup("Sydney")).is_dst).toBe(false);
    expect((await lookup("Stockholm")).is_dst).toBe(true);
    expect((await lookup("Dublin")).is_dst).toBe(true);
  });

  it("writes midnight as 00", async () => {
    at("2026-12-24T23:30:00Z");
    expect((await lookup("Stockholm")).current_local_time).toContain("12/25/2026, 00:30:00");
  });

  it("reads coordinates", async () => {
    expect(await lookup("64.18, -51.70")).toMatchObject({ timezone: "America/Nuuk", country_code: null });
    expect(await lookup("48.85,2.35")).toMatchObject({ timezone: "Europe/Paris", country_code: null });
    await expect(lookup("95, 10")).rejects.toSatisfy(isCapabilityRefusal);
  });

  it("names no country where the zone does not tell it", async () => {
    // Belgrade, Niš and Hanoi: the boundary data merges neighbours that keep the same time.
    for (const query of ["44.80, 20.46", "43.32, 21.90", "21.03, 105.85", "Europe/Belgrade"]) {
      const out = await lookup(query);
      expect(out.country_code, query).toBeNull();
      expect(out.timezone, query).not.toBeNull();
    }
    expect((await lookup("Europe/Stockholm")).country_code).toBe("SE");
  });

  it("accepts a listed city with its own state, region or country, and in a question", async () => {
    const same: Record<string, string[]> = {
      "America/New_York": ["New York, NY", "New York, NY, USA", "New York, NY 10001", "New York City", "New York, U.S.A.", "New York, New York, USA", "What time is it in New York now?", "time in New York right now", "Miami, FL"],
      "America/Los_Angeles": ["Los Angeles, CA", "San Francisco, California", "Seattle, WA, United States of America"],
      "America/Chicago": ["Chicago, IL", "Houston, TX"],
      "America/Toronto": ["Toronto, ON", "Toronto, Ontario, Canada"],
      "America/Vancouver": ["Vancouver, B.C.", "Vancouver BC Canada"],
      "America/Mexico_City": ["Mexico City time", "Mexico City, Mexico"],
      "America/Sao_Paulo": ["São Paulo, Brazil"],
      "Australia/Sydney": ["Sydney, NSW", "Sydney NSW Australia"],
      "Europe/London": ["London UK", "London, England, UK", "Greater London", "London, Great Britain, UK"],
      "Europe/Paris": ["Paris, Île-de-France, France"],
      "Europe/Amsterdam": ["Amsterdam, The Netherlands"],
      "Europe/Moscow": ["Moscow, Russian Federation"],
      "Asia/Seoul": ["Seoul, Korea", "Seoul, Republic of Korea"],
    };
    for (const [zone, queries] of Object.entries(same)) {
      for (const query of queries) expect((await lookup(query).catch(() => null))?.timezone, query).toBe(zone);
    }
  });

  it("accepts a listed city with its postcode, district or street address", async () => {
    const same: Record<string, string[]> = {
      "Europe/London": ["London EC1A 1BB", "10 Downing Street, London", "10 Downing Street, London SW1A 2AA, UK", "Heathrow, London", "Heathrow London", "What time is it in Heathrow, London?"],
      "Europe/Paris": ["Paris 75001", "75001 Paris", "5 Rue de Rivoli, 75001 Paris, France"],
      "Europe/Berlin": ["Berlin Mitte", "10115 Berlin", "Berlin 10115, Germany"],
      "Europe/Stockholm": ["Stockholm Arlanda", "Stockholm Arlanda Airport", "111 20 Stockholm"],
      "Europe/Dublin": ["Dublin 4", "Dublin D02 X285"],
      "America/New_York": ["Manhattan, New York", "Brooklyn, New York", "New York 10001", "350 5th Ave, New York, NY 10118, USA", "what time zone is New York in?", "Time zone: New York", "New York State"],
      "America/Chicago": ["Which time zone is Chicago in?", "Chicago O'Hare International Airport"],
      "America/Los_Angeles": ["Los Angeles, CA 90210"],
      "Australia/Sydney": ["Sydney NSW 2000", "What timezone is Sydney, Australia in?"],
      "Asia/Kolkata": ["Old Delhi", "Delhi NCR", "New Delhi 110001"],
    };
    for (const [zone, queries] of Object.entries(same)) {
      for (const query of queries) expect((await lookup(query).catch(() => null))?.timezone, query).toBe(zone);
    }
  });

  it("refuses a city whose postcode or address points elsewhere", async () => {
    for (const query of [
      "Paris 75460", "Dublin 43017", "London N6A 3K7", "Berlin 12022", "Vancouver WA 98660", "Main Street, Paris, Kentucky", "Heathrow, London, Ontario",
      "Texas, Paris", "Ontario, London", "Georgia, London", "Tokyo, London", "9am Paris, London", "London, England, Ontario",
      "Rome, IN", "what time is it in Vienna, IN", "what timezone is Rome, IN", "what timezone is Rome, in", "what time is it in vienna in",
    ]) await expect(lookup(query), query).rejects.toSatisfy(isCapabilityRefusal);
    await expect(lookup("London, ".repeat(5000)), "very long").rejects.toSatisfy(isCapabilityRefusal);
  });

  it("does not take a US state or a time zone for the country with the same code", async () => {
    // Alone, a two-letter code is a country. In a phrase, LA is hardly Laos and GA hardly Gabon.
    expect((await lookup("LA")).country_code).toBe("LA");
    for (const query of ["Downtown LA", "What time is it in LA?", "time in GA", "current time in CA", "EST", "time in EST"]) {
      await expect(lookup(query), query).rejects.toSatisfy(isCapabilityRefusal);
    }
    expect((await lookup("What time is it in SE?")).country_code).toBe("SE");
    expect((await lookup("Estonia")).country_code).toBe("EE");
  });

  it("does not call a clock summer time when it will not go back", async () => {
    at("2026-12-24T12:00:00Z");
    // tzdata 2026e: these zones keep their 2026 summer clock for good.
    for (const query of ["Vancouver", "America/Edmonton", "America/Winnipeg", "America/Inuvik"]) {
      const out = await lookup(query);
      expect(out.is_dst, query).toBe(false);
      expect(out.abbreviation, query).toMatch(/^(GMT-\d|[A-Z]ST)$/);
      expect(out.current_local_time, query).toContain(out.abbreviation);
    }
    expect(await lookup("New York")).toMatchObject({ is_dst: false, abbreviation: "EST" });
    at("2026-07-01T12:00:00Z");
    expect(await lookup("New York")).toMatchObject({ is_dst: true, abbreviation: "EDT" });
  });

  it("gives the zone in general use for China and Ukraine, and keeps the others", async () => {
    at("2026-12-24T12:00:00Z");
    for (const [code, zone, utc_offset_hours] of [["CN", "Asia/Shanghai", 8], ["UA", "Europe/Kyiv", 2]] as const) {
      const out = await lookup(code);
      expect(out, code).toMatchObject({ timezone: zone, utc_offset: `UTC+${utc_offset_hours}`, utc_offset_hours, is_dst: false, country_code: code });
      expect(out.current_local_time, code).toContain("12/24/2026");
      expect(out.note).toContain(`The one in general use is ${zone}`);
      expect(out.timezones.length).toBeGreaterThan(1);
    }
  });

  it("does not take a longer name for the city inside it", async () => {
    for (const query of ["London, Ontario", "New London", "Paris, Texas", "York", "Tokyoville", "Dublin, Ohio", "Rome, Georgia", "Vancouver, WA", "Sydney, NS", "what time is it for me"]) {
      await expect(lookup(query), query).rejects.toSatisfy(isCapabilityRefusal);
    }
    expect((await lookup("London, UK")).timezone).toBe("Europe/London");
    expect((await lookup("What time is it in Tokyo?")).timezone).toBe("Asia/Tokyo");
  });

  it("refuses, unbilled, a place it does not know", async () => {
    for (const query of ["", "Atlantis", "ZZ", ...UNINHABITED]) await expect(lookup(query), query).rejects.toSatisfy(isCapabilityRefusal);
  });

  it("still knows countries by their common English name", async () => {
    const names = new Intl.DisplayNames(["en"], { type: "region" });
    const missing: string[] = [];
    for (const { alpha_2 } of ALL_ISO_IDENTIFIERS) {
      if (UNINHABITED.includes(alpha_2)) continue;
      const out = await lookup(names.of(alpha_2)!).catch(() => null);
      if (out?.country_code !== alpha_2) missing.push(names.of(alpha_2)!);
    }
    expect(missing).toEqual([]);
  });
});

describe("timezone-lookup, offsets and abbreviations", () => {
  const refusalOf = async (query: string): Promise<string> => {
    const error = await lookup(query).then((out) => { throw new Error(`"${query}" gave ${JSON.stringify(out)}`); }, (e: unknown) => e);
    expect(error, query).toSatisfy(isCapabilityRefusal);
    return (error as Error).message;
  };

  it.each(["UTC", "utc", "Z", "Zulu", "GMT0", "UTC+0", "GMT-0", "UTC±00:00", "UTC 0", "+00:00", "What time is it in UTC?", "UTC time"])("reads %s as UTC", async (query) => {
    at("2026-07-01T12:00:00Z");
    expect(await lookup(query)).toMatchObject({
      query, timezone: "UTC", utc_offset: "UTC+0", utc_offset_hours: 0, is_dst: false, abbreviation: "UTC", country_code: null,
      timezone_count: 1, current_local_time: "07/01/2026, 12:00:00 UTC", note: null,
    });
  });

  it("reads GMT as a fixed time, not as British time", async () => {
    at("2026-07-01T12:00:00Z");
    const out = await lookup("GMT");
    expect(out).toMatchObject({ timezone: "UTC", utc_offset_hours: 0, abbreviation: "GMT", current_local_time: "07/01/2026, 12:00:00 GMT" });
    expect(out.note).toContain("not the time in the United Kingdom");
    expect((await lookup("London")).utc_offset_hours).toBe(1);
  });

  it.each<[string, number, string, string | null, string]>([
    ["GMT+1", 1, "UTC+1", "Etc/GMT-1", "12/25/2026, 00:30:00 GMT+1"],
    ["utc+1", 1, "UTC+1", "Etc/GMT-1", "12/25/2026, 00:30:00 GMT+1"],
    ["UTC +01:00", 1, "UTC+1", "Etc/GMT-1", "12/25/2026, 00:30:00 GMT+1"],
    ["UTC+0100", 1, "UTC+1", "Etc/GMT-1", "12/25/2026, 00:30:00 GMT+1"],
    ["+02:00", 2, "UTC+2", "Etc/GMT-2", "12/25/2026, 01:30:00 GMT+2"],
    ["UTC-5", -5, "UTC-5", "Etc/GMT+5", "12/24/2026, 18:30:00 GMT-5"],
    ["UTC\u22125", -5, "UTC-5", "Etc/GMT+5", "12/24/2026, 18:30:00 GMT-5"],
    ["time in GMT-12", -12, "UTC-12", "Etc/GMT+12", "12/24/2026, 11:30:00 GMT-12"],
    ["UTC+14", 14, "UTC+14", "Etc/GMT-14", "12/25/2026, 13:30:00 GMT+14"],
    ["UTC+5:45", 5.75, "UTC+5.75", null, "12/25/2026, 05:15:00 GMT+5:45"],
    ["UTC+5.75", 5.75, "UTC+5.75", null, "12/25/2026, 05:15:00 GMT+5:45"],
    ["GMT-3:30", -3.5, "UTC-3.5", null, "12/24/2026, 20:00:00 GMT-3:30"],
  ])("reads %s with a plus sign for ahead of UTC", async (query, utc_offset_hours, utc_offset, timezone, current_local_time) => {
    at("2026-12-24T23:30:00Z");
    const out = await lookup(query);
    expect(out).toMatchObject({ utc_offset_hours, utc_offset, timezone, current_local_time, is_dst: false, country_code: null, timezone_count: 1 });
    expect(out.timezones).toEqual([expect.objectContaining({ timezone, utc_offset_hours })]);
    expect(out.note).toContain(utc_offset_hours > 0 ? "ahead of UTC" : "behind UTC");
    expect(out.note).toContain(timezone ? `${timezone}: names of that kind have the sign reversed` : "timezone is null");
    // The zone it names keeps the same offset.
    if (timezone) expect(await lookup(timezone)).toMatchObject({ timezone, utc_offset_hours, current_local_time });
  });

  it("says that the sign in Etc/GMT+1 is reversed", async () => {
    const west = await lookup("Etc/GMT+1");
    expect(west).toMatchObject({ timezone: "Etc/GMT+1", utc_offset_hours: -1 });
    expect(west.note).toBe("Etc/GMT+1 is 1 hour behind UTC: IANA names of this kind have the sign reversed. For the other direction, send UTC+1.");
    expect((await lookup("Etc/GMT-5")).note).toBe("Etc/GMT-5 is 5 hours ahead of UTC: IANA names of this kind have the sign reversed. For the other direction, send UTC-5.");
    // There is no UTC-14 to send.
    expect((await lookup("Etc/GMT-14")).note).toBe("Etc/GMT-14 is 14 hours ahead of UTC: IANA names of this kind have the sign reversed.");
    expect((await lookup("Etc/UTC")).note).toBeNull();
  });

  it("refuses an offset that no clock keeps", async () => {
    for (const query of ["UTC+15", "UTC+14:15", "GMT-13", "UTC-12:15", "UTC+99", "UTC+05:17", "UTC±1"]) expect(await refusalOf(query), query).toContain("from UTC-12 to UTC+14");
    // Without UTC or GMT a single number says too little.
    for (const query of ["+2", "-5", "5", "+0200", "Etc/GMT-15", "UTC+", "GMT+1:75"]) expect(await refusalOf(query), query).toContain("No time zone was found");
  });

  it("keeps CET at UTC+1 in summer, and says that the IANA zone CET was not used", async () => {
    for (const now of ["2026-01-15T12:00:00Z", "2026-07-15T12:00:00Z"]) {
      at(now);
      const out = await lookup("CET");
      expect(out, now).toMatchObject({ timezone: "Etc/GMT-1", utc_offset_hours: 1, is_dst: false, abbreviation: "CET" });
      expect(out.current_local_time, now).toContain("13:00:00 CET");
      expect(out.note, now).toContain("The IANA zone with the name CET was not used: it changes to summer time.");
      expect(await lookup("CEST"), now).toMatchObject({ timezone: "Etc/GMT-2", utc_offset_hours: 2, is_dst: true, abbreviation: "CEST" });
    }
    expect((await lookup("Berlin")).utc_offset_hours).toBe(2);
    expect((await lookup("time in cet")).abbreviation).toBe("CET");
  });

  // Each abbreviation against a zone of the tz database that uses it, at a time of year when it does.
  const [winter, summer] = ["2026-01-15T12:00:00Z", "2026-07-15T12:00:00Z"];
  const USED_IN: Record<string, [zone: string, when: string]> = {
    WET: ["Europe/Lisbon", winter], WEST: ["Europe/Lisbon", summer], CET: ["Europe/Berlin", winter], CEST: ["Europe/Berlin", summer],
    EET: ["Europe/Athens", winter], EEST: ["Europe/Athens", summer], MSK: ["Europe/Moscow", winter], WAT: ["Africa/Lagos", winter],
    CAT: ["Africa/Maputo", winter], SAST: ["Africa/Johannesburg", winter], EAT: ["Africa/Nairobi", winter], PKT: ["Asia/Karachi", winter],
    HKT: ["Asia/Hong_Kong", winter], SGT: ["Asia/Singapore", winter], JST: ["Asia/Tokyo", winter], KST: ["Asia/Seoul", winter],
    AWST: ["Australia/Perth", winter], ACST: ["Australia/Adelaide", summer], ACDT: ["Australia/Adelaide", winter],
    AEST: ["Australia/Sydney", summer], AEDT: ["Australia/Sydney", winter], NZST: ["Pacific/Auckland", summer], NZDT: ["Pacific/Auckland", winter],
    NST: ["America/St_Johns", winter], NDT: ["America/St_Johns", summer], ADT: ["America/Halifax", summer], EDT: ["America/New_York", summer],
    MDT: ["America/Denver", summer], PDT: ["America/Los_Angeles", summer], AKST: ["America/Anchorage", winter], AKDT: ["America/Anchorage", summer],
    HST: ["Pacific/Honolulu", winter], GMT: ["Europe/London", winter], UTC: ["Etc/UTC", winter], Z: ["Etc/UTC", winter], ZULU: ["Etc/UTC", winter],
  };

  it("gives every abbreviation the offset of a zone that uses it", async () => {
    expect(Object.keys(USED_IN).sort()).toEqual(Object.keys(FIXED_ABBREVIATIONS).sort());
    const hoursIn = (zone: string, when: string) => {
      const name = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" }).formatToParts(new Date(when)).find((p) => p.type === "timeZoneName")!.value;
      const [, sign, hours, minutes] = /^GMT(?:([+-])(\d{2}):(\d{2}))?$/.exec(name)!;
      return sign ? Number(`${sign}1`) * (Number(hours) + Number(minutes) / 60) : 0;
    };
    for (const [name, [zone, when]] of Object.entries(USED_IN)) {
      const [hours, other] = [hoursIn(zone, when), hoursIn(zone, when === winter ? summer : winter)];
      const out = await lookup(name);
      expect([out.utc_offset_hours, out.is_dst], name).toEqual([hours, hours > other]);
      // An abbreviation of a place that changes its clocks says so.
      if (hours !== other && name !== "GMT") expect(out.note, name).toContain("send a city for the time there");
    }
  });

  it("refuses an abbreviation with several meanings and names them", async () => {
    expect(await refusalOf("IST")).toContain("IST can mean India Standard Time (UTC+5:30), Irish Standard Time (UTC+1) or Israel Standard Time (UTC+2).");
    expect(await refusalOf("CST")).toContain("Central Standard Time in North America (UTC-6), China Standard Time (UTC+8) or Cuba Standard Time (UTC-5)");
    expect(await refusalOf("BST")).toContain("British Summer Time (UTC+1), Bangladesh Standard Time (UTC+6) or Bougainville Standard Time (UTC+11)");
    expect(await refusalOf("time in EST")).toContain("Estonia");
    for (const [name, meanings] of Object.entries(SEVERAL_MEANINGS)) {
      expect(await refusalOf(name.toLowerCase()), name).toContain(`${name} can mean ${meanings}.`);
      expect(FIXED_ABBREVIATIONS, name).not.toHaveProperty(name);
    }
  });

  it("takes no country code or ordinary word for an abbreviation", async () => {
    const codes = new Set(ALL_ISO_IDENTIFIERS.flatMap(({ alpha_2, alpha_3 }) => [alpha_2, alpha_3]));
    expect([...Object.keys(FIXED_ABBREVIATIONS), ...Object.keys(SEVERAL_MEANINGS)].filter((name) => codes.has(name))).toEqual(["EST"]);
    for (const query of ["cat", "eat", "west", "the west", "z", "toString"]) expect(await refusalOf(query), query).toContain("No time zone was found");
  });
});
