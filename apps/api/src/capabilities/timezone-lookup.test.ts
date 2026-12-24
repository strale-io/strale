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
    expect(await lookup("64.18, -51.70")).toMatchObject({ timezone: "America/Nuuk", country_code: "GL" });
    expect(await lookup("48.85,2.35")).toMatchObject({ timezone: "Europe/Paris", country_code: "FR" });
    await expect(lookup("95, 10")).rejects.toSatisfy(isCapabilityRefusal);
  });

  it("does not take a longer name for the city inside it", async () => {
    for (const query of ["London, Ontario", "New London", "Paris, Texas", "York", "Tokyoville"]) {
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
