/**
 * Flood warnings and alerts in force at a point in England, from the
 * Environment Agency's real-time flood-monitoring API (open data, Open
 * Government Licence, no registration; terms read 2026-12-23).
 *
 * The fast path, measured 2026-12-23: the whole current list answers in about
 * 0.5 seconds, while the same list filtered by latitude and longitude takes
 * 3.5 seconds or more. So the list is read whole and matched here: first by
 * the centre of each warning's area, then by the outline of each nearby area
 * (kept 24 hours). The list itself is kept five minutes; the Agency refreshes
 * it every 15.
 *
 * The centres are held in ea-flood-area-centres.data.json, a copy of the
 * Agency's index: read live, that index is 2.7 MB and answered 503 on six of six
 * tries within minutes of answering normally. A centre only decides which
 * outlines are worth reading, so an old one does no harm, and an area added
 * since the copy is looked up on its own.
 *
 * Honesty rule: "none" is said only when the list was read, every area in it
 * was placed, and every outline centred within the search radius was read. Anything less is
 * "incomplete" or "unavailable", never "none".
 */

import centres from "./ea-flood-area-centres.data.json" with { type: "json" };
import { ResultCache } from "./result-cache.js";
import { haversineMetres, isNearEngland } from "./geo-point.js";
import { readJsonWithLimit } from "../../lib/resource-limits.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../../lib/user-agent.js";

const ROOT = "https://environment.data.gov.uk/flood-monitoring/id";
const LABEL = "Environment Agency flood-monitoring API";

/** The credit line the API's documentation asks for, word for word. */
export const EA_FLOOD_ATTRIBUTION =
  "this uses Environment Agency flood and river level data from the real-time data API (Beta)";

/**
 * Warnings whose area is centred further away than this are not examined. The
 * furthest any of the 4,225 outlines reaches from its own centre is 58.7 km
 * (121WAC921; the Agency's published boundaries, 2026-12-23), so this leaves
 * room for areas redrawn since. The answer states the limit.
 */
export const FLOOD_SEARCH_KM = 100;
/**
 * Sent because the service may apply its own limit when none is. 2,000 answers;
 * 5,000 was refused with a 503 every time (2026-12-23). A list this long is
 * reported as cut short, not as complete.
 */
export const FLOOD_LIST_LIMIT = 2_000;
/**
 * Outlines run to about 1.2 MB, so at most this many, nearest first; the rest
 * count as undetermined. The Agency's guide prefers a local copy of all outlines to
 * on-demand downloads. All of them are about 150 MB, so only those of warnings
 * in force within reach are read, and each is then kept for a day. Calls that
 * arrive before a download finishes each make their own.
 */
export const MAX_OUTLINES = 40;
const CONCURRENCY = 8;
const MAX_NEARBY_LISTED = 15;
const MAX_REPLY_BYTES = 12 * 1024 * 1024;
const MESSAGE_CHARS = 600;
const DAY_MS = 24 * 60 * 60 * 1000;

const SEVERITIES: Readonly<Record<number, string>> = {
  1: "severe flood warning",
  2: "flood warning",
  3: "flood alert",
};

/** The day the Agency's flood-area index was copied: 4,225 areas (config/reference-data.yaml). */
export const EA_FLOOD_AREA_CENTRES_AS_OF = "2026-12-23";

type Centre = readonly [lat: number, lon: number];
const CENTRES = new Map(Object.entries(centres as unknown as Record<string, Centre>));

interface ActiveFlood {
  areaId: string;
  description: string | null;
  county: string | null;
  water: string | null;
  tidal: boolean | null;
  level: number | null;
  message: string | null;
  raised: string | null;
  changed: string | null;
}

export interface FloodList {
  floods: ActiveFlood[];
  readAt: string;
  /** The reply reached its limit, so more may be in force than are listed. */
  cutOff: boolean;
  /** Entries in the reply that could not be read at all. */
  unread: number;
}

/** One ring as a flat [lon, lat, lon, lat, ...] array. */
type Ring = Float64Array;
/** An outer ring, then any holes. */
type Polygon = Ring[];

const listCache = new ResultCache<FloodList>({ ttlMs: 5 * 60 * 1000, maxEntries: 1 });
const newCentreCache = new ResultCache<Centre>({ ttlMs: DAY_MS, maxEntries: 500 });
const outlineCache = new ResultCache<Polygon[]>({ ttlMs: DAY_MS, maxEntries: 200 });

/** Test seam. */
export function clearFloodCaches(): void {
  listCache.clear();
  newCentreCache.clear();
  outlineCache.clear();
}

async function getJson<T>(path: string, timeoutMs: number): Promise<T> {
  try {
    // unguarded-fetch-ok: fixed Environment Agency host; area ids are encoded
    const res = await fetch(`${ROOT}/${path}`, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw httpUnavailable(LABEL, res.status);
    return await readJsonWithLimit<T>(res, MAX_REPLY_BYTES);
  } catch (err) {
    throw fetchUnavailable(LABEL, err);
  }
}

const text = (v: unknown): string | null => (typeof v === "string" && v.trim() !== "" ? v.trim() : null);

function itemsOf(body: unknown): unknown[] {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) {
    throw new UpstreamUnavailableError(LABEL, "the reply was not a list.", { code: "unparseable", retryable: false });
  }
  return items;
}

/** Every warning and alert now in force in England. */
export async function currentFloods(timeoutMs: number): Promise<FloodList> {
  const hit = listCache.get("current");
  if (hit) return hit.value;
  const body = await getJson<{ meta?: { limit?: unknown } } | null>(`floods?_limit=${FLOOD_LIST_LIMIT}`, timeoutMs);
  const all = itemsOf(body);
  const items = all.filter((i): i is Record<string, unknown> => typeof i === "object" && i !== null && !Array.isArray(i));
  // The reply names the limit it applied, which may be lower than the one asked for.
  const applied = typeof body?.meta?.limit === "number" ? Math.min(body.meta.limit, FLOOD_LIST_LIMIT) : FLOOD_LIST_LIMIT;
  const list: FloodList = {
    readAt: new Date().toISOString(),
    cutOff: all.length >= applied,
    unread: all.length - items.length,
    floods: items
      // Level 4 is "Warning no longer in force". An unknown level is kept.
      .filter((i) => i.severityLevel !== 4)
      .map((i) => {
        const area = (i.floodArea ?? {}) as Record<string, unknown>;
        return {
          areaId: text(i.floodAreaID) ?? text(area.notation) ?? "",
          description: text(i.description),
          county: text(area.county),
          water: text(area.riverOrSea),
          tidal: typeof i.isTidal === "boolean" ? i.isTidal : null,
          level: typeof i.severityLevel === "number" ? i.severityLevel : null,
          message: text(i.message)?.replace(/\s+/g, " ").slice(0, MESSAGE_CHARS) ?? null,
          raised: text(i.timeRaised),
          changed: text(i.timeSeverityChanged),
        };
      }),
  };
  listCache.set("current", list);
  return list;
}

/** The centre of a flood area: from the copy, or from the Agency for an area added since. */
async function centreOf(areaId: string, timeoutMs: number): Promise<Centre> {
  const known = CENTRES.get(areaId) ?? newCentreCache.get(areaId)?.value;
  if (known) return known;
  // Without an id the address below would be the Agency's whole index.
  if (areaId === "") throw new UpstreamUnavailableError(LABEL, "a warning came back without its area.", { code: "unparseable", retryable: false });
  const { items } = await getJson<{ items?: { lat?: unknown; long?: unknown } }>(`floodAreas/${encodeURIComponent(areaId)}`, timeoutMs);
  if (typeof items?.lat !== "number" || typeof items.long !== "number" || !isNearEngland(items.lat, items.long)) {
    throw new UpstreamUnavailableError(LABEL, "a flood area came back without its location.", { code: "unparseable", retryable: false });
  }
  const centre: Centre = [items.lat, items.long];
  newCentreCache.set(areaId, centre);
  return centre;
}

const unreadableOutline = () =>
  new UpstreamUnavailableError(LABEL, "a flood-area outline could not be read.", { code: "unparseable", retryable: false });

/**
 * The polygons of a GeoJSON Polygon or MultiPolygon collection. Throws rather
 * than skip a part it cannot read: a polygon without rings, a ring too short to
 * enclose anything (GeoJSON asks for four positions), or a position that is not
 * a place near England would otherwise read as "does not cover".
 */
export function polygonsOf(geojson: unknown): Polygon[] {
  const read: Polygon[] = [];
  const features = (geojson as { features?: unknown } | null)?.features;
  for (const f of Array.isArray(features) ? features : []) {
    const g = (f as { geometry?: { type?: string; coordinates?: unknown } } | null)?.geometry;
    const polygons = g?.type === "MultiPolygon" ? g.coordinates : g?.type === "Polygon" ? [g.coordinates] : null;
    if (!Array.isArray(polygons) || polygons.length === 0) throw unreadableOutline();
    for (const polygon of polygons) {
      if (!Array.isArray(polygon) || polygon.length === 0) throw unreadableOutline();
      read.push(polygon.map(ringOf));
    }
  }
  return read;
}

function ringOf(ring: unknown): Ring {
  if (!Array.isArray(ring) || ring.length < 4) throw unreadableOutline();
  return Float64Array.from(
    ring.flatMap((p: unknown): [number, number] => {
      const [lon, lat] = Array.isArray(p) ? (p as unknown[]) : [];
      if (typeof lon !== "number" || typeof lat !== "number" || !isNearEngland(lat, lon)) throw unreadableOutline();
      return [lon, lat];
    }),
  );
}

/** True when any one polygon covers the point. Each is tested alone, so two that overlap do not cancel out. */
export const pointInPolygons = (lat: number, lon: number, polygons: Polygon[]): boolean =>
  polygons.some((rings) => pointInRings(lat, lon, rings));

/** Even-odd test over one polygon's rings, so a hole counts as outside. */
function pointInRings(lat: number, lon: number, rings: Polygon): boolean {
  let inside = false;
  for (const r of rings) {
    for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
      const xi = r[i]!, yi = r[i + 1]!, xj = r[j]!, yj = r[j + 1]!;
      if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

async function outline(areaId: string, timeoutMs: number): Promise<Polygon[]> {
  const hit = outlineCache.get(areaId);
  if (hit) return hit.value;
  const polygons = polygonsOf(await getJson(`floodAreas/${encodeURIComponent(areaId)}/polygon`, timeoutMs));
  if (polygons.length === 0) throw new UpstreamUnavailableError(LABEL, "a flood-area outline came back empty.", { code: "empty" });
  outlineCache.set(areaId, polygons);
  return polygons;
}

export interface FloodWarningItem {
  severity: string | null;
  severity_level: number | null;
  area_id: string;
  area: string | null;
  county: string | null;
  river_or_sea: string | null;
  is_tidal: boolean | null;
  covers_location: boolean | null;
  distance_to_area_centre_km: number;
  raised_at: string | null;
  severity_changed_at: string | null;
  message: string | null;
}

export interface FloodSection {
  status: "in_force" | "none_covering_location" | "incomplete" | "unavailable";
  explanation: string;
  covering_location: FloodWarningItem[] | null;
  nearby: FloodWarningItem[] | null;
  /** Null when the list was not read in full. */
  active_in_england: number | null;
  /** In-force warnings within reach not confirmed either way; null when the list was not read in full. */
  undetermined_count: number | null;
  search_radius_km: number;
  list_read_at: string | null;
}

function unavailable(explanation: string): FloodSection {
  return {
    status: "unavailable",
    explanation,
    covering_location: null,
    nearby: null,
    active_in_england: null,
    undetermined_count: null,
    search_radius_km: FLOOD_SEARCH_KM,
    list_read_at: null,
  };
}

/** Answers for each item, a few at a time; null where the Agency failed or time ran out. */
async function readEach<T, R>(items: readonly T[], deadline: number, read: (item: T) => Promise<R>): Promise<(R | null)[]> {
  const results: (R | null)[] = items.map(() => null);
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < items.length && Date.now() < deadline; i = next++) {
      try {
        results[i] = await read(items[i]!);
      } catch (err) {
        // degraded-ok: left null, which the caller reports as status "incomplete" or covers_location null, never as none.
        if (!(err instanceof UpstreamUnavailableError)) throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  return results;
}

/** The flood section for one point. Never throws for an Agency failure; it says so instead. */
export async function floodsAt(lat: number, lon: number, pending: Promise<FloodList>, budgetMs: number): Promise<FloodSection> {
  const deadline = Date.now() + budgetMs;
  const left = (max: number) => Math.max(1, Math.min(max, deadline - Date.now()));

  let list: FloodList;
  try {
    list = await pending;
  } catch (err) {
    // degraded-ok: status "unavailable" with this explanation, which the executor names in unavailable_parts; never an empty list.
    if (!(err instanceof UpstreamUnavailableError)) throw err;
    return unavailable("The Environment Agency's list of current warnings could not be read, so this answer does not say whether one is in force. Check again shortly.");
  }
  const wholeList = !list.cutOff && list.unread === 0;
  const base = { active_in_england: wholeList ? list.floods.length : null, search_radius_km: FLOOD_SEARCH_KM, list_read_at: list.readAt };
  if (list.floods.length === 0 && wholeList) {
    return { status: "none_covering_location", explanation: "No flood warning or alert is in force anywhere in England.", covering_location: [], nearby: [], undetermined_count: 0, ...base };
  }

  const placed = await readEach(list.floods, deadline, (f) => centreOf(f.areaId, left(4_000)));
  const unplaced = placed.filter((c) => c === null).length + list.unread;
  const near = list.floods
    .flatMap((flood, i) => {
      const c = placed[i];
      return c ? [{ flood, km: haversineMetres(lat, lon, c[0], c[1]) / 1000 }] : [];
    })
    .filter((n) => n.km <= FLOOD_SEARCH_KM)
    .sort((a, b) => a.km - b.km);

  const covers = await readEach(near.slice(0, MAX_OUTLINES), deadline, async ({ flood }) =>
    pointInPolygons(lat, lon, await outline(flood.areaId, left(5_000))),
  );

  const items = near.map(({ flood, km }, i): FloodWarningItem => ({
    severity: flood.level === null ? null : (SEVERITIES[flood.level] ?? null),
    severity_level: flood.level,
    area_id: flood.areaId,
    area: flood.description,
    county: flood.county,
    river_or_sea: flood.water,
    is_tidal: flood.tidal,
    covers_location: covers[i] ?? null,
    distance_to_area_centre_km: Math.round(km * 10) / 10,
    raised_at: flood.raised,
    severity_changed_at: flood.changed,
    message: flood.message,
  }));
  const covering = items.filter((i) => i.covers_location === true);
  const undetermined = items.filter((i) => i.covers_location === null).length + unplaced;

  const status = covering.length > 0 ? "in_force" : undetermined > 0 || list.cutOff ? "incomplete" : "none_covering_location";
  const gap =
    (undetermined > 0
      ? ` For ${undetermined} other active warning(s) or alert(s) the area's position or boundary was not read, so it is not known whether they cover it.`
      : "") + (list.cutOff ? " The Agency's list was cut short, so more warnings may be in force than were read." : "");
  const explanation =
    status === "in_force"
      ? `${covering.length} flood warning(s) or alert(s) in force cover this location.${gap}`
      : status === "incomplete"
        ? `No active warning was confirmed to cover this location, but the check is incomplete.${gap}`
        : `No flood warning or alert now in force has a boundary covering this location (${list.floods.length} in force in England; areas centred more than ${FLOOD_SEARCH_KM} km away were not examined).`;
  return { status, explanation, covering_location: covering, nearby: items.filter((i) => i.covers_location !== true).slice(0, MAX_NEARBY_LISTED), undetermined_count: list.cutOff ? null : undetermined, ...base };
}
