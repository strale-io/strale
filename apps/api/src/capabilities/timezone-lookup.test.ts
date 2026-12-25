/** timezone-lookup, checked for every ISO country code against the tz database's own zone.tab. */
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getExecutor } from "./index.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import { ALL_ISO_IDENTIFIERS } from "./lib/iso-3166.js";
import "./timezone-lookup.js";

const ZONE_TAB = JSON.parse(readFileSync(new URL("./__fixtures__/iana-zone-tab-2026e.json", import.meta.url), "utf8")).zones as Record<string, string[]>;
const UNINHABITED = ["BV", "HM"];

type Zone = { timezone: string | null; utc_offset: string | null; utc_offset_hours: number | null; is_dst: boolean | null; current_local_time: string | null };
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
      const out = await lookup(query) as Output & { abbreviation: string };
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
