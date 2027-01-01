/**
 * local-business-search with the place data and the geocoder answered by hand.
 * The query itself is tested in lib/overture-places/rows.test.ts. Every
 * business, person and address here is made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BusinessQuery, BusinessResult, BusinessRow } from "./lib/overture-places/shared.js";

const queryBusinesses = vi.fn<(q: BusinessQuery) => Promise<BusinessResult>>();
vi.mock("./lib/overture-places/client.js", async (orig) => ({ ...(await orig<typeof import("./lib/overture-places/client.js")>()), queryBusinesses: (q: BusinessQuery) => queryBusinesses(q) }));

const { getDirectExecutor } = await import("./index.js");
const { areaOf } = await import("./local-business-search.js");
const { clearPlaceCacheForTest } = await import("./lib/place-resolver.js");
const { defaultTimeoutSeconds, x402CallBudgetMs } = await import("../lib/do/timeout.js");
const { setCostDeadline, withCallCost } = await import("../lib/call-cost.js");
const { shouldCountAgainstCapability } = await import("../lib/execution-outcome.js");
const { CapabilityRefusalError } = await import("../lib/capability-refusal.js");
const run = getDirectExecutor("local-business-search")!;
type Out = Record<string, any>;
const ask = async (input: Out) => (await run(input)) as { output: Out; provenance: Out };

const META = { dataset: "meta", license: "CDLA-Permissive-2.0", updated: "2026-11-02T08:00:00Z", base: true };
function row(over: Partial<BusinessRow> = {}): BusinessRow {
  return {
    id: "id-1", name: "Nordtand", category: "dental_clinic", taxonomy: "general_dentistry", brand: null,
    address: { freeform: "Storgatan 1", locality: "Göteborg", postcode: "411 01", region: null, country: "SE" },
    latitude: 57.70001234, longitude: 11.97, distance_m: null, confidence: 0.98, operating_status: "open",
    phones: ["+4631000000", "+4631000001"], websites: ["https://nordtand.example.se/"], emails: ["info@nordtand.example.se"],
    socials: ["https://www.facebook.com/100200300"], sources: [META], ...over,
  };
}
const found = (rows: BusinessRow[], over: Partial<BusinessResult> = {}): BusinessResult =>
  ({ release: "2026-12-16.0", total: rows.length, withheld_unknown_license: 0, rows, ...over });

const GOTHENBURG = {
  name: "Gothenburg", city: "Gothenburg", state: "Västra Götaland County", country: "Sweden", country_code: "se", lat: 57.7072, lon: 11.967,
  result_type: "city", rank: { confidence: 1, match_type: "full_match" }, bbox: { lon1: 11.5874, lat1: 57.5371, lon2: 12.2054, lat2: 57.8607 },
};
const geocoder = vi.fn<(url: URL) => Response>();
const places = (...results: unknown[]) => geocoder.mockImplementation(() => Response.json({ results }));
const centre = { latitude: 57.7072, longitude: 11.967 };

beforeEach(() => {
  clearPlaceCacheForTest();
  vi.stubEnv("GEOAPIFY_API_KEY", "test-key");
  vi.stubGlobal("fetch", async (url: string | URL) => geocoder(new URL(String(url))));
});
afterEach(() => {
  queryBusinesses.mockReset();
  geocoder.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("local-business-search", () => {
  it("[success] lists dentists in a named city with their contact details, licences and credits", async () => {
    places(GOTHENBURG);
    queryBusinesses.mockResolvedValue(found([row(), row({ id: "id-2", name: "Hamntand", phones: [], websites: [], emails: [], socials: [], sources: [{ ...META, dataset: "Foursquare", license: "Apache-2.0" }] })], { total: 321 }));
    const { output, provenance } = await ask({ business_type: "dentists", location: "Gothenburg, Sweden" });
    expect(queryBusinesses).toHaveBeenCalledWith({
      box: { south: 57.5371, north: 57.8607, west: 11.5874, east: 12.2054 }, circle: null, categories: ["dental_clinic"], brand: null,
      licenses: ["CDLA-Permissive-2.0", "Apache-2.0", "CC0-1.0"], limit: 50, offset: 0,
    });
    expect(output.businesses[0]).toEqual({
      name: "Nordtand", category: "general_dentistry",
      address: { freeform: "Storgatan 1", locality: "Göteborg", postcode: "411 01", region: null, country: "SE" },
      latitude: 57.700012, longitude: 11.97, distance_m: null, phone: "+4631000000", website: "https://nordtand.example.se/",
      email: "info@nordtand.example.se", social_links: ["https://www.facebook.com/100200300"], brand: null, confidence: 0.98, temporarily_closed: false,
      sources: [{ dataset: "meta", license: "CDLA-Permissive-2.0" }], source_date: "2026-11-02", overture_id: "id-1",
    });
    expect(output).toMatchObject({
      returned: 2, total_matches: 321, page: 1, pages: 7, next_page: 2, emails_left_out: 0, overture_release: "2026-12-16.0",
      filled_on_this_page: { phone: 1, website: 1, email: 1, social_links: 1 },
      search: { categories: ["dental_clinic"], area: { kind: "place", name: "Gothenburg", country: "Sweden", only_the_middle: false } },
    });
    expect(output.attribution).toEqual([
      "Data from Meta. Available under CDLA Permissive 2.0.",
      expect.stringContaining("Copyright 2024 Foursquare Labs, Inc."),
      expect.stringMatching(/^Search area: Powered by Geoapify .*OpenStreetMap contributors/),
    ]);
    expect(output.licenses.map((l: Out) => l.id)).toEqual(["Apache-2.0", "CDLA-Permissive-2.0"]);
    expect(output.licenses[0].notice_url).toBe("https://docs.overturemaps.org/attribution/");
    expect(provenance).toMatchObject({ source: "overture-maps-places", dataset_release: "2026-12-16.0" });
  });

  it("[success] searches around coordinates without asking the geocoder, and turns pages", async () => {
    queryBusinesses.mockResolvedValue(found([row({ distance_m: 120 })], { total: 21 }));
    const { output } = await ask({ brand: "Café Nord", latitude: "57.7072", longitude: 11.967, radius_m: 1000, limit: 10, page: 3 });
    expect(geocoder).not.toHaveBeenCalled();
    expect(queryBusinesses.mock.calls[0][0]).toMatchObject({ circle: { ...centre, radius_m: 1000 }, categories: null, brand: "Café Nord", limit: 10, offset: 20 });
    expect(output).toMatchObject({ page: 3, pages: 3, next_page: null });
    expect(output.businesses[0].distance_m).toBe(120);
    expect(output.attribution).toEqual(["Data from Meta. Available under CDLA Permissive 2.0."]);
  });

  it("hands a brand on as it was written, in any script", async () => {
    queryBusinesses.mockResolvedValue(found([row()]));
    for (const brand of ["스타벅스", "ガスト"]) await ask({ brand, ...centre });
    expect(queryBusinesses.mock.calls.map(([q]) => q.brand)).toEqual(["스타벅스", "ガスト"]);
  });

  it("never offers a page it would refuse", async () => {
    queryBusinesses.mockResolvedValue(found([row()], { total: 2_500 }));
    const { output } = await ask({ business_type: "restaurant", ...centre, limit: 1, page: 1000 });
    expect(output).toMatchObject({ total_matches: 2_500, pages: 1000, next_page: null });
    expect(output.notes.join(" ")).toContain("Only the first 1000 pages can be read");
    expect(output.notes.join(" ")).toContain("If overture_release is not the same on every page");
  });

  it("says when an area crosses longitude 180", async () => {
    queryBusinesses.mockResolvedValue(found([row()]));
    const crossing = await ask({ business_type: "hotel", latitude: -16.8, longitude: 179.99 });
    expect(crossing.output.notes[0]).toMatch(/crosses longitude 180/);
    const elsewhere = await ask({ business_type: "hotel", latitude: -16.8, longitude: 179.5 });
    expect(elsewhere.output.notes.join(" ")).not.toMatch(/longitude 180|overture_release/);
  });

  it("has time to wait for another search and still run, on every rail", () => {
    expect(defaultTimeoutSeconds("local-business-search")).toBe(50);
    expect(x402CallBudgetMs("local-business-search")).toBe(50_000);
  });

  it.each([{ location: "Gothenburg, Sweden" }, centre])("refuses a call with 5 seconds before it asks the geocoder or searches, and does not count it against the tool: %j", async (where) => {
    const err = await withCallCost(async () => { setCostDeadline(5_000); return ask({ business_type: "dentist", ...where }); }, 1).catch((e) => e);
    expect(err).toBeInstanceOf(CapabilityRefusalError);
    expect(err.details.field).toBe("timeout_seconds");
    expect(shouldCountAgainstCapability(err)).toBe(false);
    expect(geocoder).not.toHaveBeenCalled();
    expect(queryBusinesses).not.toHaveBeenCalled();
  });

  it("searches a place under a kilometre across by its own edges, and says that some results are outside it", async () => {
    places({ ...GOTHENBURG, name: "Vatican City", city: "Vatican City", state: undefined, country: "Vatican City", country_code: "va", lat: 41.9034, lon: 12.4529, bbox: { lon1: 12.4457, lat1: 41.9002, lon2: 12.4584, lat2: 41.9075 } });
    queryBusinesses.mockResolvedValue(found([row()]));
    const { output } = await ask({ business_type: "hotel", location: "Vatican City" });
    const { box } = queryBusinesses.mock.calls[0][0];
    expect((box.north - box.south) * 111.32).toBeCloseTo(0.81 + 0.4, 1);
    expect((box.east - box.west) * 82.9).toBeCloseTo(1.05 + 0.4, 1);
    expect(output.notes[0]).toMatch(/^Vatican City is small\. .* 200 metres more on each side, so many of these businesses, sometimes all, are outside it/);
    // The made-up row is in Sweden.
    expect(output.notes[1]).toBe("1 of the 1 businesses on this page have an address in another country: SE.");
  });

  it("says so when it searched the surroundings of a place whose edges nobody gave", async () => {
    places({ ...GOTHENBURG, bbox: undefined });
    queryBusinesses.mockResolvedValue(found([row()]));
    const { output } = await ask({ business_type: "hotel", location: "Gothenburg" });
    expect(output.notes[0]).toMatch(/not its edges, so 10 by 10 km around it was searched\. Some of these businesses can be in other places/);
  });

  it("[success] leaves out an email and a profile that could be a person's, and says how many emails", async () => {
    queryBusinesses.mockResolvedValue(found([
      row({ emails: ["anna.berg@gmail.com"], socials: ["https://www.linkedin.com/in/anna-berg", "https://www.facebook.com/profile.php?id=1", "https://www.facebook.com/people/Anna/1", "https://x.com/", "https://www.instagram.com/nordtand"] }),
      row({ id: "id-2", emails: ["anna.berg@nordtand.example.se", "booking@nordtand.example.se"] }),
    ]));
    const { output } = await ask({ business_type: "dentist", ...centre });
    expect(output.businesses.map((b: Out) => b.email)).toEqual([null, "booking@nordtand.example.se"]);
    expect(output.businesses[0].social_links).toEqual(["https://www.instagram.com/nordtand"]);
    expect(output.emails_left_out).toBe(1);
    expect(output.notes.join(" ")).toContain("could belong to a person");
    expect(JSON.stringify(output)).not.toContain("anna");
  });

  it("[not-found] refuses, unbilled, when the data has no such business or no such place", async () => {
    queryBusinesses.mockResolvedValue(found([]));
    const nothing = await ask({ business_type: "dentist", ...centre }).catch((e) => e);
    expect(nothing).toBeInstanceOf(CapabilityRefusalError);
    expect(nothing.message).toMatch(/^Businesses not found: the data has none for "dentist" within 3000 m/);
    places();
    queryBusinesses.mockClear();
    await expect(ask({ business_type: "dentist", location: "Nowhereville" })).rejects.toThrow(/not found/);
    expect(queryBusinesses).not.toHaveBeenCalled();
  });

  it("[upstream-failure] fails when either source does, and never answers with an empty list", async () => {
    queryBusinesses.mockRejectedValue(new Error("Overture places search is rate limited: too many searches queued; retry in a few seconds"));
    await expect(ask({ business_type: "dentist", ...centre })).rejects.toThrow(/rate limited/);
    queryBusinesses.mockReset();
    geocoder.mockImplementation(() => new Response("busy", { status: 503 }));
    await expect(ask({ business_type: "dentist", location: "Gothenburg, Sweden" })).rejects.toThrow(/Geoapify/);
    expect(queryBusinesses).not.toHaveBeenCalled();
  });

  it.each([
    [{ location: "Gothenburg" }, "business_type"],
    [{ business_type: "xyzzy", location: "Gothenburg" }, "business_type"],
    [{ business_type: "dog", location: "Gothenburg" }, "business_type"],
    [{ business_type: "d", location: "Gothenburg" }, "business_type"],
    [{ brand: "x".repeat(81), location: "Gothenburg" }, "brand"],
    [{ business_type: "dentist" }, "location"],
    [{ business_type: "dentist", location: "x".repeat(201) }, "location"],
    [{ business_type: "dentist", latitude: 57.7 }, "longitude"],
    [{ business_type: "dentist", latitude: 91, longitude: 11 }, "latitude"],
    [{ business_type: "dentist", ...centre, radius_m: 20_001 }, "radius_m"],
    [{ business_type: "dentist", ...centre, limit: 51 }, "limit"],
    [{ business_type: "dentist", ...centre, page: 1.5 }, "page"],
  ])("refuses %j before asking anyone, naming %s", async (input, field) => {
    const err = await ask(input).catch((e) => e);
    expect(err).toBeInstanceOf(CapabilityRefusalError);
    expect(err.details.field).toBe(field);
    expect(geocoder).not.toHaveBeenCalled();
    expect(queryBusinesses).not.toHaveBeenCalled();
  });

  it("names the closest kinds when it does not know the one asked for", async () => {
    await expect(ask({ business_type: "nursery", location: "Gothenburg" })).rejects.toThrow('"nursery" is not. Closest kinds: child care and day care, nursery and gardening store.');
  });

  it("refuses a page past the last one", async () => {
    queryBusinesses.mockResolvedValue(found([], { total: 21 }));
    await expect(ask({ business_type: "dentist", ...centre, limit: 10, page: 4 })).rejects.toThrow("'page' must be from 1 to 3 for this search");
  });

  it("refuses a whole country and names the field the caller sent", async () => {
    places({ ...GOTHENBURG, name: "Sweden", city: undefined, state: undefined, result_type: "country", bbox: { lon1: 10, lat1: 55, lon2: 24, lat2: 69 } });
    const err = await ask({ business_type: "dentist", location: "Sweden" }).catch((e) => e);
    expect(err.details.field).toBe("location");
    expect(queryBusinesses).not.toHaveBeenCalled();
  });
});

describe("areaOf", () => {
  const place = (box: unknown, level = "city") => ({ name: "X", latitude: 50, longitude: 10, level, box }) as unknown as Parameters<typeof areaOf>[0];
  const sides = ({ box }: ReturnType<typeof areaOf>) => [(box.north - box.south) * 111.32, (box.east - box.west) * 111.32 * Math.cos((50 * Math.PI) / 180)].map(Math.round);

  it("takes a town whole, a small place with 200 m around it, the middle of a large city, and 10 km around a point", () => {
    const town = { south: 49.9, north: 50.1, west: 9.9, east: 10.1 };
    expect(areaOf(place(town))).toEqual({ box: town, extent: "whole" });
    const quarter = areaOf(place({ south: 49.996, north: 50.004, west: 9.99, east: 10.01 }));
    expect(quarter.extent).toBe("small");
    expect((quarter.box.north - quarter.box.south) * 111.32).toBeCloseTo(0.89 + 0.4, 1);
    const city = areaOf(place({ south: 49.5, north: 50.5, west: 9, east: 11 }));
    expect(city.extent).toBe("middle");
    expect(sides(city)).toEqual([40, 40]);
    expect(sides(areaOf(place(undefined)))).toEqual([10, 10]);
    expect(sides(areaOf(place({ south: 50, north: 50, west: 10, east: 10 })))).toEqual([10, 10]);
  });

  it("refuses a country, state or county over 100 km wide, and takes the middle of one the size of a city", () => {
    expect(() => areaOf(place({ south: 49, north: 51, west: 9, east: 11 }, "state"))).toThrow(/too large for one search/);
    expect(areaOf(place({ south: 49.7, north: 50.3, west: 9.7, east: 10.3 }, "country")).extent).toBe("middle");
    // Fiji: its box runs across longitude 180.
    expect(() => areaOf(place({ south: -21, north: -12, west: 177, east: -178 }, "country"))).toThrow(/too large for one search/);
  });
});
