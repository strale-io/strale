import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { GEOAPIFY_ATTRIBUTION } from "./lib/geoapify.js";
import { businessEmail } from "./lib/local-business/business-email.js";
import { matchBusinessType } from "./lib/local-business/business-types.js";
import {
  LICENSE_NOTICE_URLS,
  LICENSE_TEXT_URLS,
  OVERTURE_ATTRIBUTION_URL,
  attributionLine,
} from "./lib/overture-places/attribution.js";
import { queryBusinesses, requireSearchTime } from "./lib/overture-places/client.js";
import type { BusinessQuery, BusinessRow, GeoBox } from "./lib/overture-places/shared.js";
import { matchedPlace, resolvePlace, type GeoHit } from "./lib/place-resolver.js";

// Businesses of one kind, or one brand, in a town or around a point, from the
// same open place data as places-search (Overture Maps, in a worker process of
// its own). places-search answers "what is near this point"; this lists a kind
// of business over a town, page by page, with the ways to get in touch.

const MAX_LIMIT = 50;
const MAX_PAGE = 1_000;
const DEFAULT_RADIUS_M = 3_000;
const MIN_RADIUS_M = 100;
const MAX_RADIUS_M = 20_000;
/** The widest area one call reads, each way: 10 to 20 s in the largest cities. */
const MAX_SIDE_KM = 40;
/** A country, state or county wider than this is refused; its middle would not be what was asked for. */
const MAX_REGION_KM = 100;
/** Around a place the geocoder gives no edges for, each way. */
const DEFAULT_SIDE_KM = 10;
/** A box smaller than this each way is a point on the map, not the edges of a place. */
const POINT_KM = 0.1;
/** Added on each side of a place less than SMALL_KM across, such as Vatican City, whose edges the geocoder rounds. */
const SMALL_KM = 1;
const SMALL_MARGIN_KM = 0.2;
const KM_PER_DEGREE = 111.32;

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.replace(/\s+/g, " ").trim() : null);
const firstText = (...values: unknown[]): string | null => values.map(text).find((v) => v !== null) ?? null;
const given = (v: unknown): boolean => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");

/** The number given, `fallback` when none was, null when it is not a number. */
function numberOr<T>(v: unknown, fallback: T): number | T | null {
  if (!given(v)) return fallback;
  const n = typeof v === "number" || typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : null;
}

/** A whole number from 1 to `max`, `fallback` when none was given, null otherwise. */
function wholeNumber(v: unknown, fallback: number, max: number): number | null {
  const n = numberOr(v, fallback);
  return n !== null && Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

const kmPerLonDegree = (latitude: number) => KM_PER_DEGREE * Math.max(Math.cos((latitude * Math.PI) / 180), 0.01);

const boxAround = (latitude: number, longitude: number, halfSideKm: number): GeoBox => ({
  south: latitude - halfSideKm / KM_PER_DEGREE,
  north: latitude + halfSideKm / KM_PER_DEGREE,
  west: longitude - halfSideKm / kmPerLonDegree(latitude),
  east: longitude + halfSideKm / kmPerLonDegree(latitude),
});

const roundedBox = (box: GeoBox): GeoBox => ({
  south: Number(box.south.toFixed(4)), north: Number(box.north.toFixed(4)),
  west: Number(box.west.toFixed(4)), east: Number(box.east.toFixed(4)),
});

/** What of a named place is searched: all of it, all of a small one with a margin, the middle of a large one, or the surroundings of a point. */
type Extent = "whole" | "small" | "middle" | "around";

/** The box to search for a place the caller named. */
export function areaOf(place: GeoHit): { box: GeoBox; extent: Extent } {
  const { latitude, longitude } = place;
  // Across longitude 180 the west side is the higher number.
  const box = place.box && (place.box.west > place.box.east ? { ...place.box, east: place.box.east + 360 } : place.box);
  const sides = box && [(box.north - box.south) * KM_PER_DEGREE, (box.east - box.west) * kmPerLonDegree(latitude)];
  if (!box || !sides || Math.max(...sides) < POINT_KM) return { box: boxAround(latitude, longitude, DEFAULT_SIDE_KM / 2), extent: "around" };
  if (Math.max(...sides) <= MAX_SIDE_KM) {
    if (Math.min(...sides) >= SMALL_KM) return { box, extent: "whole" };
    const lat = SMALL_MARGIN_KM / KM_PER_DEGREE;
    const lon = SMALL_MARGIN_KM / kmPerLonDegree(latitude);
    return { box: { south: box.south - lat, north: box.north + lat, west: box.west - lon, east: box.east + lon }, extent: "small" };
  }
  // Smaller ones are cities of their own, such as Singapore.
  if (["country", "state", "county"].includes(place.level ?? "") && Math.max(...sides) > MAX_REGION_KM) {
    throw inputRefusal(
      `'location' must be a town, city or smaller area: ${place.name} is too large for one search.`,
      "location",
      "Send 'location' as a town or city in it, or send 'latitude', 'longitude' and 'radius_m'.",
    );
  }
  const middle = boxAround(latitude, longitude, MAX_SIDE_KM / 2);
  return {
    box: {
      south: Math.max(box.south, middle.south), north: Math.min(box.north, middle.north),
      west: Math.max(box.west, middle.west), east: Math.min(box.east, middle.east),
    },
    extent: "middle",
  };
}

/** What the answer says about the area, so that nobody takes a business next door for one in the place. */
const AREA_NOTE: Record<Extent, (name: string) => string> = {
  whole: (name) => `The search covers a rectangle around ${name}, so it can include places just outside it.`,
  small: (name) => `${name} is small. The search covers a rectangle around it and ${SMALL_MARGIN_KM * 1000} metres more on each side, so many of these businesses, sometimes all, are outside it. Check the addresses.`,
  middle: (name) => `${name} is larger than one search covers, so only the middle ${MAX_SIDE_KM} by ${MAX_SIDE_KM} km was searched. Use coordinates for the rest.`,
  around: (name) => `We know where ${name} is but not its edges, so ${DEFAULT_SIDE_KM} by ${DEFAULT_SIDE_KM} km around it was searched. Some of these businesses can be in other places. Use coordinates and radius_m for a smaller area.`,
};

async function findLocation(location: string): Promise<GeoHit> {
  try {
    return await resolvePlace(location);
  } catch (err) {
    // The shared resolver names weather-lookup's field.
    if (err instanceof CapabilityRefusalError && err.details?.field === "city") {
      throw new CapabilityRefusalError(err.message, { ...err.details, field: "location" });
    }
    throw err;
  }
}

/** Pages of a business; a link to a person's own profile is not one. */
const PERSONAL_PROFILE = /linkedin\.com\/(?:in|pub)\/|facebook\.com\/(?:people\/|profile\.php)/i;

function socialLinks(links: string[]): string[] {
  return [...new Set(links.map((link) => link.trim()).filter((link) => /^https?:\/\/[^\s/]+\.[^\s/]+\/\S+$/i.test(link) && !PERSONAL_PROFILE.test(link)))];
}

/** The day the source of the row itself last changed it; sources that only added a detail do not count. */
function sourceDate(row: BusinessRow): string | null {
  const days = (base: boolean) => row.sources.filter((s) => s.base === base && s.updated).map((s) => s.updated!.slice(0, 10)).sort();
  return days(true).at(-1) ?? null;
}

function toBusiness(row: BusinessRow) {
  const sources = new Map(row.sources.map((s) => [`${s.dataset}|${s.license}`, { dataset: s.dataset, license: s.license as string }]));
  return {
    name: row.name,
    category: row.taxonomy ?? row.category,
    address: row.address,
    latitude: Number(row.latitude.toFixed(6)),
    longitude: Number(row.longitude.toFixed(6)),
    distance_m: row.distance_m,
    phone: row.phones[0] ?? null,
    website: row.websites[0] ?? null,
    email: row.emails.map((e) => businessEmail(e, row.name)).find((e) => e !== null) ?? null,
    social_links: socialLinks(row.socials),
    brand: row.brand,
    confidence: row.confidence,
    temporarily_closed: row.operating_status === "temporarily_closed",
    sources: [...sources.values()].sort((a, b) => a.dataset.localeCompare(b.dataset)),
    source_date: sourceDate(row),
    overture_id: row.id,
  };
}

registerCapability("local-business-search", async (input: CapabilityInput) => {
  const businessType = firstText(input.business_type, input.category, input.query);
  const brand = text(input.brand);
  if (!businessType && !brand) {
    throw inputRefusal("'business_type' is required, or a 'brand'.", "business_type", "Send 'business_type' as a kind of business in English, such as dentist or Italian restaurant, or 'brand' as a chain's name.");
  }
  const badLength = (value: string | null) => value !== null && (value.length < 2 || value.length > 80);
  if (badLength(businessType)) throw inputRefusal("'business_type' must be 2 to 80 characters.", "business_type", "Send 'business_type' as 2 to 80 characters, such as dentist.");
  if (badLength(brand)) throw inputRefusal("'brand' must be 2 to 80 characters.", "brand", "Send 'brand' as 2 to 80 characters, such as Starbucks.");
  let categories: string[] | null = null;
  if (businessType) {
    const match = matchBusinessType(businessType);
    if (!match.ids) {
      const closest = match.suggestions.length ? ` Closest kinds: ${match.suggestions.map((id) => id.replace(/_/g, " ")).join(", ")}.` : "";
      throw inputRefusal(
        `'business_type' must be one kind of business we know: "${businessType}" is not.${closest}`,
        "business_type",
        "Send 'business_type' as one kind of business in English, such as dentist, plumber or Italian restaurant, without the place.",
      );
    }
    categories = [...match.ids];
  }
  const limit = wholeNumber(input.limit, MAX_LIMIT, MAX_LIMIT);
  if (limit === null) throw inputRefusal("'limit' must be a whole number from 1 to 50.", "limit", "Send 'limit' as a whole number from 1 to 50, or leave it out for 50.");
  const page = wholeNumber(input.page, 1, MAX_PAGE);
  if (page === null) throw inputRefusal("'page' must be a whole number from 1 to 1000.", "page", "Send 'page' as a whole number from 1 to 1000, or leave it out for 1.");

  requireSearchTime();
  const location = firstText(input.location, input.city, input.place);
  const latitudeIn = input.latitude ?? input.lat;
  const longitudeIn = input.longitude ?? input.lon ?? input.lng;
  let countryCode: string | undefined;
  let circle: BusinessQuery["circle"] = null;
  let box: GeoBox;
  let area: Record<string, unknown>;
  let where: string;
  const areaNotes: string[] = [];
  if (given(latitudeIn) || given(longitudeIn)) {
    const latitude = numberOr(latitudeIn, null);
    const longitude = numberOr(longitudeIn, null);
    if (latitude === null || Math.abs(latitude) > 90) {
      throw inputRefusal("'latitude' must be a number from -90 to 90.", "latitude", "Send 'latitude' and 'longitude' in decimal degrees.");
    }
    if (longitude === null || Math.abs(longitude) > 180) {
      throw inputRefusal("'longitude' must be a number from -180 to 180.", "longitude", "Send 'latitude' and 'longitude' in decimal degrees.");
    }
    const radius_m = numberOr(input.radius_m ?? input.radius, DEFAULT_RADIUS_M);
    if (radius_m === null || radius_m < MIN_RADIUS_M || radius_m > MAX_RADIUS_M) {
      throw inputRefusal(`'radius_m' must be from ${MIN_RADIUS_M} to ${MAX_RADIUS_M} metres.`, "radius_m", "Send 'radius_m' as metres from 100 to 20000, or leave it out for 3000.");
    }
    circle = { latitude, longitude, radius_m };
    box = boxAround(latitude, longitude, radius_m / 1000);
    area = { kind: "circle", latitude, longitude, radius_m };
    where = `within ${radius_m} m of ${latitude}, ${longitude}`;
    if (location) areaNotes.push("Coordinates were given, so 'location' was not used.");
  } else {
    if (!location) {
      throw inputRefusal("'location' is required, or 'latitude' and 'longitude'.", "location", "Send 'location' as a town or city with its country, such as Gothenburg, Sweden, or send 'latitude' and 'longitude'.");
    }
    if (location.length > 200) {
      throw inputRefusal("'location' must be 200 characters or fewer.", "location", "Send 'location' as a town or city with its country, such as Gothenburg, Sweden.");
    }
    const place = await findLocation(location);
    const found = areaOf(place);
    countryCode = place.country_code?.toUpperCase();
    box = found.box;
    const { name, region, country } = matchedPlace(place);
    area = { kind: "place", name, region, country, box: roundedBox(box), only_the_middle: found.extent === "middle" };
    where = `in ${[name, country].filter(Boolean).join(", ")}`;
    areaNotes.push(AREA_NOTE[found.extent](name));
  }

  const result = await queryBusinesses({
    box, circle, categories, brand, licenses: Object.keys(LICENSE_TEXT_URLS), limit, offset: (page - 1) * limit,
  });
  const asked = [brand, businessType].filter(Boolean).join(", ");
  if (result.total === 0) {
    throw new CapabilityRefusalError(
      `Businesses not found: the data has none for "${asked}" ${where}. It is not a complete register, so this does not mean there are none.`,
      { field: businessType ? "business_type" : "brand", fix: brand ? "Try a wider area, or the brand as the chain itself spells it." : "Try a wider area, a broader kind of business, or a nearby town." },
    );
  }
  const allPages = Math.ceil(result.total / limit);
  const pages = Math.min(allPages, MAX_PAGE);
  if (page > pages) {
    throw inputRefusal(`'page' must be from 1 to ${pages} for this search: it has ${result.total} businesses, ${limit} to a page.`, "page", "Send 'page' as a number no higher than the last page, or leave it out for the first.");
  }

  const businesses = result.rows.map(toBusiness);
  const emailsLeftOut = result.rows.filter((row, i) => row.emails.length > 0 && businesses[i].email === null).length;
  const abroad = countryCode ? businesses.filter((b) => b.address.country && b.address.country !== countryCode) : [];
  const overtureCredits = [...new Set(businesses.flatMap((b) => b.sources.map((s) => attributionLine(s.dataset, s.license))))];
  const attribution = circle ? overtureCredits : [...overtureCredits, `Search area: ${GEOAPIFY_ATTRIBUTION}`];
  const licenses = [...new Set(businesses.flatMap((b) => b.sources.map((s) => s.license)))].sort().map((id) => ({
    id,
    text_url: LICENSE_TEXT_URLS[id],
    ...(LICENSE_NOTICE_URLS[id] ? { notice_url: LICENSE_NOTICE_URLS[id] } : {}),
  }));

  return {
    output: {
      businesses,
      returned: businesses.length,
      total_matches: result.total,
      page,
      pages,
      next_page: page < pages ? page + 1 : null,
      search: { business_type: businessType, categories, brand, area },
      filled_on_this_page: {
        phone: businesses.filter((b) => b.phone).length,
        website: businesses.filter((b) => b.website).length,
        email: businesses.filter((b) => b.email).length,
        social_links: businesses.filter((b) => b.social_links.length > 0).length,
      },
      emails_left_out: emailsLeftOut,
      withheld_unknown_license: result.withheld_unknown_license,
      notes: [
        ...areaNotes,
        ...(abroad.length ? [`${abroad.length} of the ${businesses.length} businesses on this page have an address in another country: ${[...new Set(abroad.map((b) => b.address.country))].join(", ")}.`] : []),
        ...(box.west < -180 || box.east > 180 ? ["The area crosses longitude 180. Only the part on one side of it was searched."] : []),
        ...(allPages > pages ? [`Only the first ${MAX_PAGE} pages can be read. Use a higher limit or a smaller area for the rest.`] : []),
        ...(pages > 1 ? ["The data is renewed once a month. If overture_release is not the same on every page, start again from page 1, or businesses can be missed or repeated."] : []),
        "This is open place data, not a complete register: some businesses are missing, and some listed may have moved or closed. An empty field means the source has nothing there.",
        ...(emailsLeftOut ? [`${emailsLeftOut} email address(es) on this page could belong to a person, so they were left out.`] : []),
      ],
      overture_release: result.release,
      attribution,
      licenses,
    },
    provenance: {
      source: "overture-maps-places",
      fetched_at: new Date().toISOString(),
      dataset_release: result.release,
      source_url: `s3://overturemaps-us-west-2/release/${result.release}/theme=places/type=place/`,
      attribution,
      attribution_url: OVERTURE_ATTRIBUTION_URL,
      licenses,
    },
  };
});
