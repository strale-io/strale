/**
 * A UK postcode as a point and a country, from the Office for National
 * Statistics' own ONS Postcode Directory (live postcodes), read per call.
 *
 * Terms (read 2026-12-23, https://www.ons.gov.uk/methodology/geography/licences):
 * ONS postcode products for Great Britain are under the Open Government Licence
 * and need the credit lines in ONS_POSTCODE_ATTRIBUTION. Northern Ireland (BT)
 * postcodes need a separate licence for commercial use, so a BT postcode is
 * refused here before any request and none is ever looked up.
 *
 * Speed: the directory has no index on the postcode column, so a lookup by
 * postcode alone took anything from 0.5 to 20 seconds. It does have a spatial
 * index. Adding the postcode area's bounding box to the same query makes it
 * answer in 0.3 to 0.5 seconds every time (six areas, 2026-12-23). AREA_BOXES
 * holds those boxes: the extent of a 1-in-150 sample of the directory per
 * postcode area, widened by at least 0.2 degrees of latitude and 0.3 of
 * longitude (more for sparse Highland, island and mid-Wales areas).
 */

import { inputRefusal } from "../../lib/capability-refusal.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";

const DIRECTORY =
  "https://services1.arcgis.com/ESMARspQHYMw9BZ9/arcgis/rest/services/Online_ONS_Postcode_Directory_Live/FeatureServer/0/query";
const LABEL = "ONS Postcode Directory";

/** [west, south, east, north] in degrees, one per postcode area in Great Britain. */
export const AREA_BOXES: Readonly<Record<string, readonly [number, number, number, number]>> = {
  AB: [-3.64, 56.61, -1.49, 57.9], AL: [-0.77, 51.5, 0.15, 52.04], B: [-2.39, 51.96, -1.28, 52.91],
  BA: [-3.04, 50.71, -1.75, 51.61], BB: [-2.85, 53.47, -1.82, 54.15], BD: [-2.58, 53.52, -1.36, 54.35],
  BH: [-2.47, 50.41, -1.34, 51.09], BL: [-2.87, 53.34, -1.96, 53.88], BN: [-0.94, 50.56, 0.69, 51.17],
  BR: [-0.35, 51.15, 0.49, 51.63], BS: [-3.28, 51.03, -2.1, 51.81], CA: [-3.9, 54.2, -2, 55.3],
  CB: [-0.42, 51.77, 0.86, 52.66], CF: [-4.02, 51.2, -2.78, 51.96], CH: [-3.59, 52.88, -2.45, 53.63],
  CM: [-0.26, 51.4, 1.21, 52.15], CO: [0.18, 51.57, 1.59, 52.31], CR: [-0.48, 51.08, 0.29, 51.62],
  CT: [0.6, 50.87, 1.74, 51.59], CV: [-2.11, 51.89, -0.88, 52.84], CW: [-3.01, 52.78, -1.9, 53.5],
  DA: [-0.22, 51.17, 0.74, 51.7], DD: [-3.43, 56.23, -2.06, 57.03], DE: [-2.12, 52.5, -1, 53.45],
  DG: [-5.34, 54.48, -2.76, 55.56], DH: [-2.25, 54.52, -1.09, 55.1], DL: [-2.45, 54.02, -0.99, 54.95],
  DN: [-1.56, 53.07, 0.28, 53.96], DT: [-3.29, 50.34, -1.85, 51.21], DY: [-2.84, 52.11, -1.73, 52.75],
  E: [-0.38, 51.29, 0.37, 51.85], EC: [-0.41, 51.31, 0.22, 51.73], EH: [-4.01, 55.42, -2.19, 56.26],
  EN: [-0.52, 51.44, 0.35, 51.97], EX: [-4.85, 50.38, -2.68, 51.41], FK: [-4.59, 55.77, -3.31, 56.69],
  FY: [-3.35, 53.54, -2.65, 54.13], G: [-5.14, 55.54, -3.66, 56.27], GL: [-2.92, 51.34, -1.39, 52.27],
  GU: [-1.39, 50.74, -0.15, 51.61], HA: [-0.74, 51.34, 0.04, 51.82], HD: [-2.22, 53.37, -1.33, 53.92],
  HG: [-2.06, 53.77, -1.11, 54.42], HP: [-1.35, 51.38, -0.12, 52.1], HR: [-3.46, 51.67, -2.13, 52.52],
  HS: [-8.2, 56.49, -5.38, 58.82], HU: [-1.03, 53.48, 0.33, 54.11], HX: [-2.34, 53.44, -1.5, 53.96],
  IG: [-0.3, 51.32, 0.42, 51.86], IP: [0.19, 51.76, 1.97, 52.81], IV: [-7.33, 56.64, -2.19, 58.77],
  KA: [-5.46, 54.87, -3.88, 56], KT: [-0.87, 51.05, 0.09, 51.63], KW: [-4.75, 57.41, -2.04, 59.61],
  KY: [-3.83, 55.83, -2.33, 56.59], L: [-3.39, 53.14, -2.45, 53.83], LA: [-3.59, 53.78, -2.06, 54.66],
  LD: [-4.57, 51.28, -2.15, 52.95], LE: [-1.79, 52.22, -0.34, 53.04], LL: [-4.96, 52.35, -2.6, 53.62],
  LN: [-0.97, 52.84, 0.58, 53.72], LS: [-2.2, 53.53, -0.9, 54.15], LU: [-1.07, 51.66, -0.07, 52.14],
  M: [-2.81, 53.16, -1.8, 53.78], ME: [0.1, 51.01, 1.28, 51.68], MK: [-1.31, 51.7, 0.01, 52.42],
  ML: [-4.38, 55.32, -3.22, 56.1], N: [-0.5, 51.33, 0.25, 51.84], NE: [-2.8, 54.68, -1.07, 55.8],
  NG: [-1.64, 52.56, 0.01, 53.44], NN: [-1.52, 51.83, -0.18, 52.74], NP: [-3.59, 51.36, -2.35, 52.09],
  NR: [0.42, 52.18, 2.06, 53.15], NW: [-0.58, 51.32, 0.17, 51.82], OL: [-2.53, 53.28, -1.7, 53.93],
  OX: [-1.95, 51.37, -0.61, 52.34], PA: [-7.78, 54.83, -3.48, 57.1], PE: [-0.82, 52.01, 1.12, 53.43],
  PH: [-6.74, 55.7, -2.32, 57.94], PL: [-5.28, 50.04, -3.58, 50.89], PO: [-1.84, 50.4, -0.31, 51.14],
  PR: [-3.34, 53.39, -2.3, 54.12], RG: [-1.87, 51.01, -0.43, 51.78], RH: [-0.86, 50.72, 0.33, 51.47],
  RM: [-0.18, 51.25, 0.68, 51.84], S: [-2.08, 52.96, -0.8, 53.8], SA: [-5.6, 51.37, -3.3, 52.44],
  SE: [-0.42, 51.19, 0.42, 51.71], SG: [-0.65, 51.53, 0.42, 52.36], SK: [-2.59, 52.93, -1.47, 53.7],
  SL: [-1.11, 51.19, -0.2, 51.82], SM: [-0.52, 51.12, 0.17, 51.6], SN: [-2.56, 51.08, -1.21, 51.85],
  SO: [-1.91, 50.53, -0.83, 51.38], SP: [-2.63, 50.7, -1.1, 51.46], SR: [-1.75, 54.55, -1.02, 55.16],
  SS: [0.11, 51.31, 1.1, 51.84], ST: [-2.65, 52.48, -1.54, 53.32], SW: [-0.57, 51.2, 0.19, 51.71],
  SY: [-4.43, 51.98, -2.28, 53.27], TA: [-3.96, 50.65, -2.32, 51.45], TD: [-3.35, 54.98, -1.66, 56.12],
  TF: [-2.88, 52.39, -2, 53.16], TN: [-0.29, 50.64, 1.35, 51.54], TQ: [-4.14, 50.04, -3.19, 50.87],
  TR: [-6.6, 49.71, -4.59, 50.63], TS: [-1.78, 54.27, -0.5, 54.95], TW: [-0.87, 51.19, 0.02, 51.69],
  UB: [-0.8, 51.28, -0.02, 51.8], W: [-0.64, 51.28, 0.19, 51.73], WA: [-3.1, 53.05, -1.99, 53.72],
  WC: [-0.44, 51.31, 0.19, 51.73], WD: [-0.8, 51.42, 0.05, 51.92], WF: [-2, 53.39, -0.92, 53.95],
  WN: [-3.11, 53.28, -2.19, 53.79], WR: [-2.9, 51.83, -1.52, 52.52], WS: [-2.35, 52.35, -1.45, 53.03],
  WV: [-2.77, 52.16, -1.74, 52.87], YO: [-1.77, 53.52, 0.13, 54.69], ZE: [-2.24, 59.51, -0.15, 61.1],
};

const COUNTRIES: Readonly<Record<string, string>> = {
  E92000001: "England",
  W92000004: "Wales",
  S92000003: "Scotland",
  N92000002: "Northern Ireland",
};

export type PostcodeCountry = "England" | "Wales" | "Scotland" | "Northern Ireland" | "the Channel Islands" | "the Isle of Man";

/** A postcode in its published form ("SW1A 2AA"), or null when it is not shaped like one. */
export function formatPostcode(raw: string): string | null {
  const m = /^([A-Z]{1,2}\d[A-Z\d]?)(\d[A-Z]{2})$/.exec(raw.toUpperCase().replace(/\s+/g, ""));
  return m ? `${m[1]} ${m[2]}` : null;
}

/** The country, for the areas whose letters settle it without a lookup. */
export function countryFromArea(postcode: string): PostcodeCountry | null {
  const area = /^[A-Z]+/.exec(postcode)?.[0];
  if (area === "BT") return "Northern Ireland";
  if (area === "JE" || area === "GY") return "the Channel Islands";
  if (area === "IM") return "the Isle of Man";
  return null;
}

/** The credit lines ONS requires on its Great Britain postcode products. */
export function onsPostcodeAttribution(year: number): string[] {
  return [
    "Source: Office for National Statistics licensed under the Open Government Licence v.3.0",
    `Contains OS data © Crown copyright and database right ${year}`,
    `Contains Royal Mail data © Royal Mail copyright and database right ${year}`,
  ];
}

export interface PostcodePoint {
  postcode: string;
  latitude: number;
  longitude: number;
  country: string | null;
}

interface DirectoryReply {
  features?: { attributes?: Record<string, unknown> }[];
  error?: { code?: unknown };
}

const unknownPostcode = (postcode: string) =>
  inputRefusal(
    `'postcode' must be a live UK postcode; ${postcode} is not in the ONS Postcode Directory.`,
    "postcode",
    "Send 'postcode' as it is used today, or 'latitude' and 'longitude'. Retired postcodes and postcodes issued in the last few months are not in the directory.",
  );

/**
 * Look a formatted Great Britain postcode up. Throws an uncharged refusal when
 * the directory has no such live postcode, and UpstreamUnavailableError when
 * the directory did not answer. Never call it with a BT postcode.
 */
export async function lookupPostcode(postcode: string, timeoutMs: number): Promise<PostcodePoint> {
  const [outward, inward] = postcode.split(" ");
  const box = AREA_BOXES[/^[A-Z]+/.exec(postcode)?.[0] ?? ""];
  if (!outward || !inward || !box) throw unknownPostcode(postcode);

  const params = new URLSearchParams({
    // PCD7 is the fixed seven-character form: "M1  1AE", "LS1 4AP", "SW1A2AA".
    // Both halves come from formatPostcode, so only A-Z, 0-9 and spaces reach the filter.
    where: `PCD7='${outward.padEnd(4, " ")}${inward}'`,
    geometry: box.join(","),
    geometryType: "esriGeometryEnvelope",
    inSR: "4326",
    spatialRel: "esriSpatialRelIntersects",
    outFields: "*",
    returnGeometry: "false",
    f: "json",
  });

  let body: DirectoryReply;
  try {
    // unguarded-fetch-ok: fixed ONS host; the postcode is validated above
    const res = await fetch(`${DIRECTORY}?${params}`, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw httpUnavailable(LABEL, res.status);
    body = await readJsonWithLimit<DirectoryReply>(res);
  } catch (err) {
    throw fetchUnavailable(LABEL, err);
  }
  // ArcGIS reports its own failures inside an HTTP 200.
  if (body?.error || !Array.isArray(body?.features)) {
    throw new UpstreamUnavailableError(LABEL, "the service answered with an error instead of records; retry shortly.");
  }
  const row = body.features[0]?.attributes;
  if (!row) throw unknownPostcode(postcode);

  const { LAT: latitude, LONG: longitude } = row;
  // 99.999999 is the directory's "no grid reference" value.
  if (typeof latitude !== "number" || typeof longitude !== "number" || latitude > 90) {
    throw inputRefusal(
      `'postcode' must be a postcode with a published location; ${postcode} has none.`,
      "postcode",
      "Send 'latitude' and 'longitude' instead.",
    );
  }
  // The column carries the vintage in its name (CTRY26CD in the 2026 release).
  const code = Object.entries(row).find(([key]) => /^CTRY\d\dCD$/.test(key))?.[1];
  return { postcode, latitude, longitude, country: COUNTRIES[String(code)] ?? null };
}
