import { find, setCache } from "geo-tz/all";

/**
 * geo-tz keeps every map tile it has read, for good: more than 100 MB after
 * 20,000 scattered points. This keeps the tiles used last instead, about 5 MB
 * at this size; a tile that was dropped is read from disk again.
 */
export const TIME_ZONE_TILES_MAX = 64;

const tiles = new Map<string, unknown>();

setCache({
  store: {
    get(key: string): unknown {
      const tile = tiles.get(key);
      if (tile !== undefined) {
        tiles.delete(key);
        tiles.set(key, tile);
      }
      return tile;
    },
    set(key: string, tile: unknown): void {
      tiles.set(key, tile);
      while (tiles.size > TIME_ZONE_TILES_MAX) tiles.delete(tiles.keys().next().value!);
    },
  },
});

/** Where the boundaries come from, and the credit their licence (ODbL) asks for with every answer that used them. */
export const TIME_ZONE_BOUNDARIES_URL = "https://github.com/evansiroky/timezone-boundary-builder/";
export const TIME_ZONE_ATTRIBUTION =
  "Time zone boundaries © OpenStreetMap contributors (https://www.openstreetmap.org/copyright)";

export function timeZoneTilesForTest(): string[] {
  return [...tiles.keys()];
}

/** Whether the runtime knows an IANA time zone name. */
export function isTimeZone(name: unknown): name is string {
  if (typeof name !== "string" || name === "") return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: name });
    return true;
  } catch {
    // degraded-ok: a classifier, not a fetch: Intl throws for a name it does not know, and the caller then takes the zone from the boundary data.
    return false;
  }
}

/** The time zone at a point, from boundary data shipped with the server; no request is made. */
export function timeZoneAt(latitude: number, longitude: number): string {
  const zone = find(latitude, longitude).find(isTimeZone);
  if (!zone) throw new Error(`No time zone is known for ${latitude}, ${longitude}.`);
  return zone;
}
