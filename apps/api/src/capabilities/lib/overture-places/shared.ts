/** Types and release discovery shared by the places worker and its client (places-search, local-business-search). */
import { readTextWithLimit } from "../../../lib/resource-limits.js";

export const OVERTURE_BUCKET_HTTPS = "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com";

export interface PlacesQuery {
  latitude: number;
  longitude: number;
  radius_m: number;
  query: string | null;
  category: string | null;
  limit: number;
}

export interface PlacesRow {
  id: string;
  name: string;
  category: string | null;
  taxonomy: string | null;
  brand: string | null;
  address: {
    freeform: string | null;
    locality: string | null;
    postcode: string | null;
    region: string | null;
    country: string | null;
  };
  latitude: number;
  longitude: number;
  distance_m: number;
  confidence: number | null;
  operating_status: string | null;
  phones: string[];
  websites: string[];
  /** Every dataset the row's properties came from, with its licence. */
  sources: { dataset: string; license: string | null }[];
}

export interface PlacesResult {
  release: string;
  files_scanned: number;
  rows: PlacesRow[];
}

export interface GeoBox {
  west: number;
  east: number;
  south: number;
  north: number;
}

/** One page of the businesses of some kind in an area (local-business-search). */
export interface BusinessQuery {
  box: GeoBox;
  /** When given, only places within the circle, nearest first. */
  circle: { latitude: number; longitude: number; radius_m: number } | null;
  /** Category ids, any of which counts; null for every kind. */
  categories: string[] | null;
  /** As the caller wrote it; matches the row's brand, or the whole name of a row without one. */
  brand: string | null;
  /** Licences a row may carry; a row with a source under any other is left out and counted. */
  licenses: string[];
  limit: number;
  offset: number;
}

export interface BusinessRow extends Omit<PlacesRow, "distance_m" | "sources"> {
  distance_m: number | null;
  emails: string[];
  socials: string[];
  /** `updated`: when the source last changed the row, as it says; `base`: the source the row itself comes from. */
  sources: { dataset: string; license: string | null; updated: string | null; base: boolean }[];
}

export interface BusinessResult {
  release: string;
  /** Every match, on this page or not. */
  total: number;
  withheld_unknown_license: number;
  rows: BusinessRow[];
}

export interface PlacesRelease {
  release: string;
  /** s3:// URLs of the release's place files, each matching PLACE_FILE_URL. */
  files: string[];
}

export interface WorkerRequest {
  id: number;
  release: PlacesRelease;
  job: { kind: "search"; query: PlacesQuery } | { kind: "businesses"; query: BusinessQuery };
}

/** `retire`: the worker passed its memory cap and exits after this reply. */
export type WorkerResponse =
  | { id: number; ok: true; result: PlacesResult | BusinessResult; retire: boolean }
  | { id: number; ok: false; error: string; retire: boolean };

/** Release ids (e.g. "2026-10-21.0") on the bucket, newest first. */
export function parseReleases(xml: string): string[] {
  return [...xml.matchAll(/<Prefix>release\/(\d{4}-\d{2}-\d{2}\.\d+)\/<\/Prefix>/g)]
    .map((m) => m[1])
    .sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

/**
 * The only file URL shape the worker accepts. URLs are inlined into SQL
 * (DuckDB's read_parquet takes no bound list), so this is the injection guard.
 */
export const PLACE_FILE_URL =
  /^s3:\/\/overturemaps-us-west-2\/release\/\d{4}-\d{2}-\d{2}\.\d+\/theme=places\/type=place\/part-[A-Za-z0-9-]+\.zstd\.parquet$/;

/** A bucket listing is a few KB; a page of 1,000 keys stays well under this. */
const MAX_LISTING_BYTES = 1024 * 1024;

async function listBucket(query: string): Promise<string> {
  const res = await fetch(`${OVERTURE_BUCKET_HTTPS}/?${query}`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Overture bucket listing failed: HTTP ${res.status}`);
  return readTextWithLimit(res, MAX_LISTING_BYTES, "overture_release", "an Overture bucket listing");
}

/** Place-file URLs named in a bucket listing, keeping only the accepted shape. */
export function parsePlaceFiles(xml: string): string[] {
  return [...xml.matchAll(/<Key>([^<]+)<\/Key>/g)]
    .map((m) => `s3://overturemaps-us-west-2/${m[1]}`)
    .filter((u) => PLACE_FILE_URL.test(u))
    .sort();
}

/**
 * The newest release that has place files. A release folder can appear
 * before its places files finish uploading, so the one before it is tried too.
 */
export async function resolvePlacesRelease(): Promise<PlacesRelease> {
  const releases = parseReleases(await listBucket("list-type=2&prefix=release/&delimiter=/"));
  for (const release of releases.slice(0, 2)) {
    const prefix = `release/${release}/theme=places/type=place/`;
    const files = parsePlaceFiles(await listBucket(`list-type=2&prefix=${encodeURIComponent(prefix)}`));
    if (files.length > 0) return { release, files };
  }
  throw new Error(`No Overture release with places files among ${releases.slice(0, 2).join(", ") || "none"}`);
}
