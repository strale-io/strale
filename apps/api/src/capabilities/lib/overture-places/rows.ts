/**
 * The query behind local-business-search and the row fields both tools share,
 * apart from worker.ts so that a test can run them on a small table.
 */
import type { DuckDBConnection } from "@duckdb/node-api";
import type { BusinessQuery, BusinessResult } from "./shared.js";

/** The fields both queries return alike. */
export function commonFields(r: Record<string, unknown>) {
  const a = (r.address ?? {}) as Record<string, string | null>;
  return {
    id: String(r.id),
    name: String(r.name),
    category: (r.basic_category as string | null) ?? null,
    taxonomy: (r.taxonomy_primary as string | null) ?? null,
    brand: (r.brand as string | null) ?? null,
    address: {
      freeform: a.freeform ?? null,
      locality: a.locality ?? null,
      postcode: a.postcode ?? null,
      region: a.region ?? null,
      country: a.country ?? null,
    },
    latitude: Number(r.lat),
    longitude: Number(r.lon),
    confidence: r.confidence == null ? null : Math.round(Number(r.confidence) * 1000) / 1000,
    operating_status: (r.operating_status as string | null) ?? null,
    phones: (r.phones as string[] | null) ?? [],
    websites: (r.websites as string[] | null) ?? [],
  };
}

/** Without case, accents or apostrophes. Done by the database on both sides, so that every script is treated alike. */
const comparable = (sql: string): string => `translate(strip_accents(lower(${sql})), '''’', '')`;

/** One page of the businesses asked for, from `source`: a table function or table with the columns of Overture's places. */
export async function queryBusinessRows(c: DuckDBConnection, source: string, q: BusinessQuery): Promise<Omit<BusinessResult, "release">> {
  // Hits are kept once and counted from there: count(*) OVER () would make
  // DuckDB read the files one row group after another.
  const { west: w, east: e, south: s, north: n } = q.box;
  const prepared = await c.prepare(`
    WITH found AS MATERIALIZED (
      SELECT id, names.primary AS name, basic_category, taxonomy.primary AS taxonomy_primary,
             addresses[1] AS address, (bbox.ymin + bbox.ymax) / 2 AS lat, (bbox.xmin + bbox.xmax) / 2 AS lon,
             confidence, operating_status, phones, websites, emails, socials, brand.names.primary AS brand,
             list_transform(sources, lambda s: struct_pack(
               dataset := coalesce(s.dataset, 'unknown'), license := s.license, updated := s.update_time, base := coalesce(s.property, '') = '')) AS row_sources,
             2 * 6371008.8 * asin(sqrt(
               pow(sin(radians((bbox.ymin + bbox.ymax) / 2 - $lat) / 2), 2) +
               cos(radians($lat)) * cos(radians((bbox.ymin + bbox.ymax) / 2)) *
               pow(sin(radians((bbox.xmin + bbox.xmax) / 2 - $lon) / 2), 2))) AS distance_m
        FROM ${source}
       WHERE bbox.xmin BETWEEN $w AND $e AND bbox.ymin BETWEEN $s AND $n
         AND names.primary IS NOT NULL
         AND operating_status IS DISTINCT FROM 'permanently_closed'
         AND ($cats IS NULL OR list_contains(string_split($cats, ','), basic_category)
              OR list_contains(string_split($cats, ','), taxonomy.primary)
              OR list_has_any(taxonomy.hierarchy, string_split($cats, ',')))
         -- A name counts only where the row has no brand, and only whole:
         -- "Apple Tree" is not an Apple, and "Target" can be another firm's name.
         AND ($brand IS NULL OR ${comparable("coalesce(brand.names.primary, names.primary)")} = ${comparable("$brand")})
    ), hits AS MATERIALIZED (
      SELECT *, len(row_sources) > 0
                AND len(list_filter(row_sources, lambda s: NOT coalesce(list_contains(string_split($licenses, ','), s.license), false))) = 0 AS known_license
        FROM found
       WHERE $r IS NULL OR distance_m <= $r
    ), page AS (
      SELECT * FROM hits WHERE known_license
       -- Around a point: nearest first. In an area: places the source is sure
       -- of before doubtful ones, then those with the most ways to get in touch.
       ORDER BY CASE WHEN $r IS NULL THEN 0 ELSE distance_m END,
                coalesce(confidence, 0) >= 0.5 DESC,
                (len(phones) > 0)::INT + (len(websites) > 0)::INT + (len(emails) > 0)::INT + (len(socials) > 0)::INT DESC NULLS LAST,
                confidence DESC NULLS LAST, id
       LIMIT $lim OFFSET $off
    )
    SELECT (SELECT count(*) FROM hits WHERE known_license) AS total,
           (SELECT count(*) FROM hits WHERE NOT known_license) AS withheld,
           (SELECT list(page) FROM page) AS page`);
  prepared.bind({
    w, e, s, n,
    cats: q.categories?.join(",") ?? null, brand: q.brand, licenses: q.licenses.join(","),
    lat: q.circle?.latitude ?? 0, lon: q.circle?.longitude ?? 0, r: q.circle?.radius_m ?? null,
    lim: q.limit, off: q.offset,
  });
  const [answer] = (await prepared.runAndReadAll()).getRowObjectsJson() as unknown as Record<string, unknown>[];
  const rows = (answer.page ?? []) as Record<string, unknown>[];
  return {
    total: Number(answer.total),
    withheld_unknown_license: Number(answer.withheld),
    rows: rows.map((row) => ({
      ...commonFields(row),
      distance_m: q.circle ? Math.round(Number(row.distance_m)) : null,
      emails: (row.emails as string[] | null) ?? [],
      socials: (row.socials as string[] | null) ?? [],
      sources: (row.row_sources as BusinessResult["rows"][number]["sources"] | null) ?? [],
    })),
  };
}
