import { registerCapability, type CapabilityInput } from "./index.js";
import { currentFloods, floodsAt, EA_FLOOD_ATTRIBUTION } from "./lib/ea-flood-warnings.js";
import { haversineMetres, isNearEngland } from "./lib/geo-point.js";
import { ResultCache } from "./lib/result-cache.js";
import { countryFromArea, formatPostcode, lookupPostcode, onsPostcodeAttribution } from "./lib/uk-postcode-point.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";

/**
 * uk-planning-constraints-check: the planning constraints recorded at a point
 * in England, and the flood warnings in force there now.
 *
 * Sources, all read per call under the Open Government Licence (terms read
 * 2026-12-23, lib/vendor-terms.data.json; DEC-20261023-A preferred lane):
 *   - planning.data.gov.uk: constraints, council boundary, England boundary
 *   - Environment Agency flood-monitoring API: warnings (lib/ea-flood-warnings)
 *   - ONS Postcode Directory: postcode to point (lib/uk-postcode-point)
 *
 * The rule this tool is built around: the national planning dataset is
 * incomplete, because councils publish at different speeds. Its publisher asks
 * users to "make clear to users that an absence of results does not mean no
 * constraints exist". So every dataset asked is listed with what a zero means
 * there, the council-supplied ones say whether the council itself has any
 * record in force in the dataset, and a part that could not be read is "unavailable", never
 * an empty list.
 *
 * planning.data.gov.uk's terms ask for permission before users are charged to
 * follow a link to its pages, so the answer names its datasets, references and
 * entity numbers but carries no link to the site.
 *
 * Billing: input errors and places outside England are refusals (not charged).
 * No answer from the planning source, or from ONS when a postcode was sent,
 * throws (not charged). Without the nearby or flood part the answer still
 * stands, and names the part that is missing.
 */

const PLANNING = "https://www.planning.data.gov.uk/entity.json";
const PLANNING_LABEL = "planning.data.gov.uk";

const DEFAULT_RADIUS_M = 100;
const MAX_RADIUS_M = 250;
const MAX_NEARBY_ITEMS = 25;
const AREA_LIMIT = 200;
const NEARBY_LIMIT = 500;

// Worst case for an answer: 6 + 7 + 7 seconds, inside POST /v1/do's 30.
const POSTCODE_TIMEOUT_MS = 6_000;
const PLANNING_TIMEOUT_MS = 7_000;
const COVERAGE_TIMEOUT_MS = 7_000;
const FLOOD_LIST_TIMEOUT_MS = 7_000;
const FLOOD_BUDGET_MS = 10_000;

type Publisher = "national" | "councils";
interface Dataset {
  label: string;
  publisher: Publisher;
}

/** Areas: reported when the published boundary covers the point. */
export const AREA_DATASETS: Readonly<Record<string, Dataset>> = {
  "conservation-area": { label: "Conservation area", publisher: "councils" },
  "article-4-direction-area": { label: "Article 4 direction area", publisher: "councils" },
  "tree-preservation-zone": { label: "Tree preservation zone", publisher: "councils" },
  "green-belt": { label: "Green belt", publisher: "national" },
  "flood-risk-zone": { label: "Flood risk zone", publisher: "national" },
  "national-park": { label: "National park", publisher: "national" },
  "area-of-outstanding-natural-beauty": { label: "Area of outstanding natural beauty", publisher: "national" },
  "heritage-coast": { label: "Heritage coast", publisher: "national" },
  "world-heritage-site": { label: "World heritage site", publisher: "national" },
  "world-heritage-site-buffer-zone": { label: "World heritage site buffer zone", publisher: "national" },
  "scheduled-monument": { label: "Scheduled monument", publisher: "national" },
  "park-and-garden": { label: "Historic park or garden", publisher: "national" },
  battlefield: { label: "Historic battlefield", publisher: "national" },
  "site-of-special-scientific-interest": { label: "Site of special scientific interest", publisher: "national" },
  "special-area-of-conservation": { label: "Special area of conservation", publisher: "national" },
  "special-protection-area": { label: "Special protection area", publisher: "national" },
  ramsar: { label: "Ramsar site", publisher: "national" },
  "ancient-woodland": { label: "Ancient woodland", publisher: "national" },
  "national-nature-reserve": { label: "National nature reserve", publisher: "national" },
  "local-nature-reserve": { label: "Local nature reserve", publisher: "national" },
};

/** Published as points, so looked for within the radius instead. */
export const NEARBY_DATASETS: Readonly<Record<string, Dataset>> = {
  "listed-building": { label: "Listed building", publisher: "national" },
  tree: { label: "Tree under a preservation order", publisher: "councils" },
};

/** The bodies that act as local planning authorities; each names the authority it is. */
const COUNCIL_ORGANISATIONS = ["local-authority", "national-park-authority", "development-corporation"] as const;
const CONTEXT_DATASETS = ["border", "local-planning-authority"] as const;
const COUNCIL_DATASETS = Object.entries({ ...AREA_DATASETS, ...NEARBY_DATASETS })
  .filter(([, d]) => d.publisher === "councils")
  .map(([slug]) => slug);

export const COVERAGE_NOTICE =
  "No record found is not proof that no constraint applies. This checks the national planning dataset, which is incomplete because councils publish to it at different speeds. Confirm with the local planning authority before relying on it.";

type Entity = Record<string, unknown>;
interface EntityReply {
  entities: Entity[];
  count: number;
  /** The source stops counting at 10,000 and says so. */
  countIsCapped: boolean;
  /** Rows in the reply that were not records of a dataset asked for. They are left out of `entities`. */
  unread: number;
}

/** True when more matched than could be read, so an empty or short list is not the whole answer. */
const isPartial = (r: EntityReply): boolean => r.unread > 0 || r.count > r.entities.length || r.countIsCapped;

interface CouncilCount {
  count: number;
  isMinimum: boolean;
}

const DAY_MS = 24 * 60 * 60 * 1000;
/** Council and dataset to that council's own records in force. */
const coverageCache = new ResultCache<CouncilCount>({ ttlMs: DAY_MS, maxEntries: 2_000 });
/** Planning authority code to the council's organisation number. */
const organisationCache = new ResultCache<ReadonlyMap<string, number>>({ ttlMs: DAY_MS, maxEntries: 1 });

/** Test seam. */
export function clearCoverageCache(): void {
  coverageCache.clear();
  organisationCache.clear();
}

async function planning(params: [string, string][], timeoutMs: number): Promise<EntityReply> {
  let body: { entities?: unknown; count?: unknown; count_is_capped?: unknown };
  try {
    // unguarded-fetch-ok: fixed planning.data.gov.uk host; every value is a checked number or our own constant
    const res = await fetch(`${PLANNING}?${new URLSearchParams([...params, ["exclude_field", "geometry"]])}`, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw httpUnavailable(PLANNING_LABEL, res.status);
    body = await readJsonWithLimit(res);
  } catch (err) {
    throw fetchUnavailable(PLANNING_LABEL, err);
  }
  if (!Array.isArray(body?.entities) || typeof body.count !== "number") {
    throw new UpstreamUnavailableError(PLANNING_LABEL, "the reply was not a list of records.", { code: "unparseable", retryable: false });
  }
  const asked = new Set(params.filter(([key]) => key === "dataset").map(([, slug]) => slug));
  const entities = (body.entities as (Entity | null)[]).filter((e): e is Entity => asked.has(String(e?.dataset)));
  return { entities, count: body.count, countIsCapped: body.count_is_capped === true, unread: body.entities.length - entities.length };
}

const datasetParams = (slugs: readonly string[]) => slugs.map((d): [string, string] => ["dataset", d]);

const str = (v: unknown): string | null => {
  if (typeof v !== "string") return null;
  // Some councils publish names with markup in them.
  const clean = v.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  return clean === "" ? null : clean.slice(0, 300);
};
const httpsUrl = (v: unknown): string | null => {
  const s = str(v);
  return s && /^https:\/\/[^\s]+$/.test(s) && !/^https:\/\/([^/]*\.)?planning\.data\.gov\.uk/i.test(s) ? s : null;
};
const inForce = (e: Entity, today: string): boolean => {
  const end = str(e["end-date"]);
  return end === null || end > today;
};

function describe(e: Entity, dataset: Dataset) {
  return {
    dataset: String(e.dataset),
    type: dataset.label,
    name: str(e.name),
    reference: str(e.reference),
    entity: typeof e.entity === "number" ? e.entity : null,
    entry_date: str(e["entry-date"]),
    start_date: str(e["start-date"]),
    designation_date: str(e["designation-date"]),
  };
}

function constraintOf(e: Entity) {
  return {
    ...describe(e, AREA_DATASETS[String(e.dataset)]!),
    flood_zone: str(e["flood-risk-level"]),
    flood_zone_basis: str(e["flood-risk-type"]),
    description: str(e.description),
    council_page_url: httpsUrl(e["documentation-url"]),
  };
}

/** Latitude and longitude, or null. The source writes values under 0.0001 as "6.5e-5", so exponents count. */
function pointOf(e: Entity): [number, number] | null {
  const m = /^POINT ?\((\S+) (\S+)\)$/.exec(String(e.point ?? ""));
  const lon = Number(m?.[1]);
  const lat = Number(m?.[2]);
  // Also false for NaN, and for a pair written the wrong way round.
  return isNearEngland(lat, lon) ? [lat, lon] : null;
}

/** A coordinate as plain decimals (0.1 m steps): JavaScript writes values under 0.000001 with an exponent. */
const decimal = (n: number): string => String(Number(n.toFixed(6)));

/** A square of side 2r around the point; the corners are cut to a circle afterwards. */
function square(lat: number, lon: number, radiusM: number): string {
  const dLat = radiusM / 111_195;
  const dLon = dLat / Math.cos((lat * Math.PI) / 180);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]] as const;
  return `POLYGON((${corners.map(([x, y]) => `${(lon + x * dLon).toFixed(6)} ${(lat + y * dLat).toFixed(6)}`).join(",")}))`;
}

type NearbyItem = ReturnType<typeof describe> & { grade: string | null; distance_m: number };
interface NearbyGroup {
  /** "incomplete": records matched that were not read or whose position could not be, so `count` is a floor. */
  status: "checked" | "incomplete" | "unavailable";
  count: number | null;
  /** True exactly when `status` is "incomplete". */
  count_is_minimum: boolean;
  items: NearbyItem[] | null;
}

const UNAVAILABLE_GROUP: NearbyGroup = { status: "unavailable", count: null, count_is_minimum: false, items: null };

async function nearbyOf(slug: string, lat: number, lon: number, radiusM: number, today: string): Promise<NearbyGroup> {
  let reply: EntityReply;
  try {
    reply = await planning(
      [["geometry", square(lat, lon, radiusM)], ["geometry_relation", "intersects"], ["limit", String(NEARBY_LIMIT)], ...datasetParams([slug])],
      PLANNING_TIMEOUT_MS,
    );
  } catch (err) {
    // degraded-ok: the group is returned as "unavailable" with a null count, named in unavailable_parts, never as none.
    if (!(err instanceof UpstreamUnavailableError)) throw err;
    return UNAVAILABLE_GROUP;
  }
  let unplaced = false;
  const items = reply.entities
    .filter((e) => inForce(e, today))
    .flatMap((e): NearbyItem[] => {
      const p = pointOf(e);
      if (!p) {
        unplaced = true;
        return [];
      }
      const distance = Math.round(haversineMetres(lat, lon, p[0], p[1]));
      return distance <= radiusM ? [{ ...describe(e, NEARBY_DATASETS[slug]!), grade: str(e["listed-building-grade"]), distance_m: distance }] : [];
    })
    .sort((a, b) => a.distance_m - b.distance_m);
  const isMinimum = unplaced || isPartial(reply);
  return {
    status: isMinimum ? "incomplete" : "checked",
    count: items.length,
    count_is_minimum: isMinimum,
    items: items.slice(0, MAX_NEARBY_ITEMS),
  };
}

/**
 * Which organisation publishes for each planning authority, or null when that
 * could not be read. Read as a list because the source cannot be filtered by
 * authority code; about 350 rows.
 */
async function councilOrganisations(): Promise<ReadonlyMap<string, number> | null> {
  const hit = organisationCache.get("all");
  if (hit) return hit.value;
  try {
    const reply = await planning([["period", "current"], ["limit", "500"], ...datasetParams(COUNCIL_ORGANISATIONS)], PLANNING_TIMEOUT_MS);
    const map = new Map(
      reply.entities.flatMap((e): [string, number][] => {
        const code = str(e["local-planning-authority"]);
        return code && typeof e.entity === "number" ? [[code, e.entity]] : [];
      }),
    );
    // An empty or damaged list is not kept: it would leave every council unknown for a day.
    if (map.size === 0) return null;
    if (reply.unread === 0) organisationCache.set("all", map);
    return map;
  } catch (err) {
    // degraded-ok: null is reported as council_coverage "unknown" and named in unavailable_parts, never as zero records.
    if (!(err instanceof UpstreamUnavailableError)) throw err;
    return null;
  }
}

/**
 * How many records in force of one dataset come from the council itself, or
 * null when that could not be read. Counting by boundary instead would add
 * neighbours' records that touch it: Newham showed 7 article 4 areas and has none.
 */
async function councilRecords(slug: string, organisation: number): Promise<CouncilCount | null> {
  const key = `${organisation}:${slug}`;
  const hit = coverageCache.get(key);
  if (hit) return hit.value;
  try {
    const reply = await planning(
      [["organisation_entity", String(organisation)], ["period", "current"], ["limit", "1"], ...datasetParams([slug])],
      COVERAGE_TIMEOUT_MS,
    );
    // One record is asked for, so a count without one, or one without a count, is not an answer.
    if (reply.unread > 0 || (reply.count > 0) !== (reply.entities.length > 0)) return null;
    const found: CouncilCount = { count: reply.count, isMinimum: reply.countIsCapped };
    coverageCache.set(key, found);
    return found;
  } catch (err) {
    // degraded-ok: null is reported as council_coverage "unknown" and named in unavailable_parts, never as zero records.
    if (!(err instanceof UpstreamUnavailableError)) throw err;
    return null;
  }
}

/** A coordinate as a number within its range, or null. */
function readCoordinate(raw: unknown, limit: number): number | null {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN;
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

const present = (v: unknown): boolean => v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");

const postcodeOutside = (postcode: string, country: string) =>
  inputRefusal(
    `'postcode' must be in England; ${postcode} is in ${country}.`,
    "postcode",
    "Send 'postcode' for a place in England; the planning dataset and the Environment Agency's warnings stop at the border. Elsewhere ask the local planning authority, and SEPA, Natural Resources Wales or DfI Rivers for flooding.",
  );

const pointOutside = (why: string) =>
  inputRefusal(
    `'latitude' and 'longitude' must be in England; ${why}.`,
    "latitude",
    "Send 'latitude' and 'longitude' for a place in England; the planning dataset and the Environment Agency's warnings stop at the border. Elsewhere ask the local planning authority, and SEPA, Natural Resources Wales or DfI Rivers for flooding.",
  );

interface Place {
  postcode: string | null;
  latitude: number;
  longitude: number;
}

async function resolvePlace(input: CapabilityInput): Promise<Place> {
  const hasPostcode = present(input.postcode);
  const hasPoint = present(input.latitude) || present(input.longitude);
  if (hasPostcode === hasPoint) {
    throw inputRefusal(
      "'postcode' must be sent, or latitude and longitude, but not both.",
      "postcode",
      "Send 'postcode' (for example SW1A 2AA), or 'latitude' and 'longitude' for an exact spot.",
    );
  }
  if (hasPoint) {
    const latitude = readCoordinate(input.latitude, 90);
    const longitude = readCoordinate(input.longitude, 180);
    if (latitude === null || longitude === null) {
      throw inputRefusal(
        "'latitude' and 'longitude' must both be numbers in decimal degrees.",
        "latitude",
        "Send 'latitude' and 'longitude' in decimal degrees (WGS84), for example 51.5034 and -0.1277.",
      );
    }
    if (latitude < 49.8 || latitude > 55.9 || longitude < -6.5 || longitude > 1.9) {
      throw pointOutside("the point sent is not. Check that they are not swapped");
    }
    return { postcode: null, latitude, longitude };
  }
  const postcode = typeof input.postcode === "string" ? formatPostcode(input.postcode) : null;
  if (!postcode) {
    throw inputRefusal(
      "'postcode' must be a full UK postcode.",
      "postcode",
      "Send 'postcode' in full, such as SW1A 2AA, or send 'latitude' and 'longitude'.",
    );
  }
  const elsewhere = countryFromArea(postcode);
  if (elsewhere) throw postcodeOutside(postcode, elsewhere);
  const found = await lookupPostcode(postcode, POSTCODE_TIMEOUT_MS);
  if (found.country !== "England") throw postcodeOutside(postcode, found.country ?? "another country");
  return { postcode, latitude: found.latitude, longitude: found.longitude };
}

/** The credit lines the sources' licences ask for, as published on 2026-12-23. */
export function attributionLines(date: Date, withPostcode: boolean): string[] {
  const year = date.getUTCFullYear();
  const crown = `© Crown copyright and database right ${year}`;
  const lines = [
    `© Historic England ${year}. Contains Ordnance Survey data ${crown}. The Historic England GIS Data contained in this material was obtained on ${date.toISOString().slice(0, 10)}. The most publicly available up to date Historic England GIS Data can be obtained from HistoricEngland.org.uk.`,
    `© Natural England copyright. Contains Ordnance Survey data ${crown}.`,
    crown,
    `Your use of OS OpenData is subject to the terms at http://os.uk/opendata/licence Contains Ordnance Survey data ${crown}`,
    `Source: Office for National Statistics licensed under the Open Government Licence v.3.0 Contains OS data ${crown}`,
    EA_FLOOD_ATTRIBUTION,
    "Planning data from planning.data.gov.uk (Ministry of Housing, Communities and Local Government). Contains public sector information licensed under the Open Government Licence v3.0.",
  ];
  return withPostcode ? [...lines, ...onsPostcodeAttribution(year)] : lines;
}

type CouncilCoverage = "records_published" | "nothing_published" | "unknown";

function meaningOfZero(publisher: Publisher, coverage: CouncilCoverage | null): string {
  if (publisher === "national") {
    return "Compiled nationally for England. No match means no published record here; the record can lag behind new or changed designations.";
  }
  if (coverage === "nothing_published") {
    return "The dataset holds no record in force from this council, so no match says nothing about whether one applies. Ask the council.";
  }
  if (coverage === "records_published") {
    return "The dataset holds records in force from this council, but that does not show the set is complete. No match is not proof that none applies.";
  }
  return "Whether the dataset holds this council's records could not be read, so no match says nothing about whether one applies. Ask the council.";
}

registerCapability("uk-planning-constraints-check", async (input: CapabilityInput) => {
  const radiusM = readBoundedInt(present(input.radius_m) ? input.radius_m : undefined, "radius_m", { min: 10, max: MAX_RADIUS_M, fallback: DEFAULT_RADIUS_M });
  const place = await resolvePlace(input);
  const { latitude, longitude } = place;
  const now = new Date();
  const today = now.toISOString().slice(0, 10);

  const floodList = currentFloods(FLOOD_LIST_TIMEOUT_MS);
  const organisations = councilOrganisations();
  const [areas, listed, trees, floods] = await Promise.all([
    (async () => {
      const reply = await planning(
        [["latitude", decimal(latitude)], ["longitude", decimal(longitude)], ["limit", String(AREA_LIMIT)], ...datasetParams([...CONTEXT_DATASETS, ...Object.keys(AREA_DATASETS)])],
        PLANNING_TIMEOUT_MS,
      );
      const current = reply.entities.filter((e) => inForce(e, today));
      const truncated = isPartial(reply);
      const lpa = current.find((e) => e.dataset === "local-planning-authority");
      // The boundary is England's own, so a point outside it matches neither.
      if (!lpa && !current.some((e) => e.dataset === "border")) {
        if (place.postcode === null && !truncated) throw pointOutside("the point sent is outside England's boundary");
        // The postcode is in England, or the reply was cut off: the reply is at fault, not the place.
        throw new UpstreamUnavailableError(PLANNING_LABEL, "the reply held neither England's boundary nor a planning authority; retry shortly.", { code: "empty" });
      }
      const council = (await organisations)?.get(str(lpa?.reference) ?? "") ?? null;
      const councilCounts = new Map(
        await Promise.all(COUNCIL_DATASETS.map(async (d) => [d, council === null ? null : await councilRecords(d, council)] as const)),
      );
      return {
        lpa,
        councilCounts,
        truncated,
        constraints: current.filter((e) => String(e.dataset) in AREA_DATASETS).map(constraintOf),
      };
    })(),
    nearbyOf("listed-building", latitude, longitude, radiusM, today),
    nearbyOf("tree", latitude, longitude, radiusM, today),
    floodsAt(latitude, longitude, floodList, FLOOD_BUDGET_MS),
  ]);

  const nearby = { "listed-building": listed, tree: trees };
  const checked = [
    ...Object.entries(AREA_DATASETS).map(([slug, d]) => ({ slug, d, test: "covers_location" as const, status: areas.truncated ? ("incomplete" as const) : ("checked" as const), matches: areas.constraints.filter((c) => c.dataset === slug).length as number | null })),
    ...Object.entries(NEARBY_DATASETS).map(([slug, d]) => {
      const group = nearby[slug as keyof typeof nearby];
      return { slug, d, test: "within_radius" as const, status: group.status, matches: group.count };
    }),
  ];
  const datasetsChecked = checked.map(({ slug, d, test, status, matches }) => {
    const records = d.publisher === "councils" ? areas.councilCounts.get(slug)! : null;
    const coverage: CouncilCoverage | null =
      d.publisher === "national" ? null : records === null ? "unknown" : records.count === 0 ? "nothing_published" : "records_published";
    return {
      dataset: slug,
      type: d.label,
      test,
      status,
      matches,
      compiled: d.publisher === "national" ? "nationally" : "from_councils",
      council_coverage: coverage,
      council_records: records?.count ?? null,
      council_records_is_minimum: records?.isMinimum ?? null,
      if_none_found:
        status === "unavailable"
          ? "Not checked: the source did not answer. This is not a finding of none."
          : status === "incomplete"
            ? "Not fully checked: some records that matched could not be read, so matches is a minimum. 0 is not a finding of none."
            : meaningOfZero(d.publisher, coverage),
    };
  });

  const unavailableParts = [
    ...(areas.truncated ? ["constraints"] : []),
    ...(listed.status !== "checked" ? ["nearby_listed_buildings"] : []),
    ...(trees.status !== "checked" ? ["nearby_protected_trees"] : []),
    ...(floods.undetermined_count !== 0 ? ["flood_warnings"] : []),
    ...(datasetsChecked.some((d) => d.council_coverage === "unknown") ? ["council_coverage"] : []),
  ];
  const unpublished = datasetsChecked.filter((d) => d.council_coverage === "nothing_published").map((d) => d.type.toLowerCase());
  const council = str(areas.lpa?.name)?.replace(/ LPA$/, "") ?? null;
  const cutOff = areas.truncated ? ["More areas cover this location than were read, so the list is not complete."] : [];
  const types = [...new Set(areas.constraints.map((c) => c.type.toLowerCase()))];
  const count = (g: NearbyGroup) => (g.status === "unavailable" ? "could not be checked" : `${g.count_is_minimum ? "at least " : ""}${g.count}`);
  const summary = [
    types.length > 0
      ? `Recorded at this location: ${types.join(", ")}.`
      : areas.truncated
        ? "No area constraint was among the records that could be read for this location."
        : "No area constraint is recorded at this location in the national planning dataset.",
    ...cutOff,
    `Within ${radiusM} m: listed buildings ${count(listed)}, trees under a preservation order ${count(trees)}.`,
    ...(unpublished.length > 0 ? [`The dataset holds no record in force from ${council ?? "this council"} on: ${unpublished.join(", ")}; ask the council about these.`] : []),
    floods.explanation,
    COVERAGE_NOTICE,
  ].join(" ");

  const attribution = attributionLines(now, place.postcode !== null);
  return {
    output: {
      location: {
        postcode: place.postcode,
        latitude,
        longitude,
        precision: place.postcode ? "postcode_centre" : "coordinates_as_sent",
        country: "England",
        local_planning_authority: council,
        local_planning_authority_code: str(areas.lpa?.reference),
      },
      summary,
      constraints_found: areas.constraints.length,
      constraints: areas.constraints,
      constraints_truncated: areas.truncated,
      nearby: { radius_m: radiusM, listed_buildings: listed, protected_trees: trees },
      flood_warnings: floods,
      datasets_checked: datasetsChecked,
      coverage_notice: COVERAGE_NOTICE,
      unavailable_parts: unavailableParts,
      attribution,
    },
    provenance: {
      source: "planning.data.gov.uk, Environment Agency flood-monitoring API" + (place.postcode ? ", ONS Postcode Directory" : ""),
      fetched_at: now.toISOString(),
      attribution: attribution.join("\n"),
      license: "Open Government Licence v3.0",
      license_url: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    },
  };
});
