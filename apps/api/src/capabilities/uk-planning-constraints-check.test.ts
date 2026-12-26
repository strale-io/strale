/**
 * uk-planning-constraints-check against saved real replies (no network).
 *
 * The replies were read on 2026-12-23 and trimmed (the fixture's _note says
 * how): 10 Downing Street (constraints found), a Swindon postcode where the
 * national dataset holds nothing, points in Newham and Blaby whose neighbours'
 * records touch the council's boundary, a Cardiff postcode, and the flood list, area
 * index and one outline of that morning.
 */
import { readFileSync } from "node:fs";
import Ajv from "ajv";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import saved from "./__fixtures__/uk-planning-constraints-check/replies-2026-12-23.json" with { type: "json" };
import { getExecutor } from "./index.js";
import {
  AREA_DATASETS,
  COVERAGE_NOTICE,
  attributionLines,
  clearCoverageCache,
} from "./uk-planning-constraints-check.js";
import { EA_FLOOD_ATTRIBUTION, FLOOD_SEARCH_KM, MAX_OUTLINES, clearFloodCaches, currentFloods, floodsAt, pointInPolygons, polygonsOf } from "./lib/ea-flood-warnings.js";
import { formatPostcode } from "./lib/uk-postcode-point.js";
import { isCapabilityRefusal } from "../lib/capability-refusal.js";
import type { Manifest } from "../lib/capability-manifest-types.js";
import { validateCapabilityStructure, validateManifest } from "../lib/onboarding-gates.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const SLUG = "uk-planning-constraints-check";
const EMPTY = { entities: [], count: 0 };
const planningReplies = saved.planning as Record<string, unknown>;
const ons = saved.ons as Record<string, unknown>;

type Kind = "ons" | "area" | "near" | "council" | "organisations" | "floods" | "area-record" | "outline";
/** What to answer instead of the saved reply: an HTTP status, a timeout, or a body. */
type Override = number | "timeout" | { body: unknown };

let calls: { kind: Kind; url: URL }[] = [];
let overrides: Partial<Record<Kind, Override | ((url: URL) => Override | undefined)>> = {};

function route(url: URL): { kind: Kind; body: unknown } {
  const q = url.searchParams;
  if (url.hostname === "services1.arcgis.com") {
    return { kind: "ons", body: ons[/'(.*)'/.exec(q.get("where")!)![1]!] ?? { features: [] } };
  }
  if (url.hostname === "www.planning.data.gov.uk") {
    if (q.has("latitude")) return { kind: "area", body: planningReplies[`area ${q.get("latitude")}`] ?? EMPTY };
    if (q.has("organisation_entity")) return { kind: "council", body: planningReplies[`council ${q.get("organisation_entity")} ${q.get("dataset")}`] ?? EMPTY };
    // Everything touching the boundary, a neighbour's records included: the wrong question to ask.
    if (q.has("geometry_entity")) return { kind: "council", body: planningReplies[`touching ${q.get("geometry_entity")} ${q.get("dataset")}`] ?? EMPTY };
    if (q.getAll("dataset").includes("local-authority")) return { kind: "organisations", body: planningReplies.organisations };
    return { kind: "near", body: planningReplies[`near ${q.get("geometry")!.slice(9, 18)} ${q.get("dataset")}`] ?? EMPTY };
  }
  if (url.pathname.endsWith("/floods")) return { kind: "floods", body: saved.floods };
  if (url.pathname.endsWith("/polygon")) return { kind: "outline", body: saved.outline };
  if (/\/floodAreas\/[^/]+$/.test(url.pathname)) return { kind: "area-record", body: { items: { lat: 51.40296, long: -0.5328 } } };
  throw new Error(`unexpected request: ${url}`);
}

beforeEach(() => {
  calls = [];
  overrides = {};
  clearFloodCaches();
  clearCoverageCache();
  vi.stubGlobal("fetch", async (input: string) => {
    const url = new URL(input);
    const { kind, body } = route(url);
    calls.push({ kind, url });
    const o = overrides[kind];
    const override = typeof o === "function" ? o(url) : o;
    if (override === "timeout") throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
    if (typeof override === "number") return new Response("down", { status: override });
    return Response.json(override ? override.body : body);
  });
});
afterEach(() => vi.unstubAllGlobals());

async function run(input: Record<string, unknown>) {
  return (await getExecutor(SLUG)!(input)) as { output: any; provenance: any };
}
async function failure(input: Record<string, unknown>): Promise<Error> {
  return run(input).then(
    () => { throw new Error("expected the call to fail"); },
    (err: Error) => err,
  );
}
const savedAlert = () => saved.floods.items.find((i) => i.severityLevel === 3)!;
const datasetRow = (output: any, slug: string) => output.datasets_checked.find((d: any) => d.dataset === slug);

describe(SLUG, () => {
  it("[success] returns the constraints at 10 Downing Street, each with its dataset and entry date", async () => {
    const { output, provenance } = await run({ postcode: "sw1a2aa" });

    expect(output.location).toMatchObject({ postcode: "SW1A 2AA", country: "England", local_planning_authority: "Westminster", precision: "postcode_centre" });
    expect(output.constraints_found).toBe(4);
    expect(output.constraints).toContainEqual(expect.objectContaining({ dataset: "conservation-area", name: "Whitehall", entry_date: "2008-02-21", designation_date: "1987-11-17" }));
    expect(output.constraints.filter((c: any) => c.dataset === "flood-risk-zone").map((c: any) => c.flood_zone).sort()).toEqual(["2", "3"]);
    expect(output.constraints.every((c: any) => c.entry_date && c.reference && c.dataset in AREA_DATASETS)).toBe(true);
    expect(output.nearby.listed_buildings).toMatchObject({ status: "checked", count: 10, count_is_minimum: false });
    const distances = output.nearby.listed_buildings.items.map((i: any) => i.distance_m);
    expect(distances).toEqual([...distances].sort((a, b) => a - b));
    expect(Math.max(...distances)).toBeLessThanOrEqual(100);
    expect(output.unavailable_parts).toEqual([]);
    expect(provenance.source).toContain("ONS Postcode Directory");
  });

  it("[success] carries the licences' credit lines and no link to planning.data.gov.uk", async () => {
    const { output, provenance } = await run({ postcode: "SW1A 2AA" });
    expect(EA_FLOOD_ATTRIBUTION).toBe("this uses Environment Agency flood and river level data from the real-time data API (Beta)");
    expect(output.attribution).toContain(EA_FLOOD_ATTRIBUTION);
    for (const line of output.attribution) expect(provenance.attribution).toContain(line);

    const lines = attributionLines(new Date("2026-12-23T12:00:00Z"), true);
    expect(lines).toContain("© Natural England copyright. Contains Ordnance Survey data © Crown copyright and database right 2026.");
    expect(lines).toContain("© Crown copyright and database right 2026");
    expect(lines).toContain("Contains Royal Mail data © Royal Mail copyright and database right 2026");
    expect(lines.find((l) => l.startsWith("© Historic England 2026."))).toContain("was obtained on 2026-12-23. The most publicly available up to date Historic England GIS Data can be obtained from HistoricEngland.org.uk.");
    expect(attributionLines(new Date(), false).join()).not.toContain("Royal Mail");

    expect(JSON.stringify(output)).not.toMatch(/https?:\/\/[^"]*planning\.data\.gov\.uk/);
  });

  it("[not-found] says what was checked and that nothing recorded is not proof of no constraint", async () => {
    const { output } = await run({ postcode: "SN5 7DL" });

    expect(output.constraints_found).toBe(0);
    expect(output.constraints).toEqual([]);
    expect(output.coverage_notice).toBe(COVERAGE_NOTICE);
    expect(output.summary).toContain("No record found is not proof that no constraint applies.");
    // Swindon: conservation areas are published, the other council datasets are not.
    expect(datasetRow(output, "conservation-area")).toMatchObject({ status: "checked", matches: 0, council_coverage: "records_published", council_records: 28, council_records_is_minimum: false });
    expect(datasetRow(output, "article-4-direction-area")).toMatchObject({ matches: 0, council_coverage: "nothing_published", council_records: 0 });
    expect(datasetRow(output, "article-4-direction-area").if_none_found).toContain("says nothing about whether one applies");
    expect(output.summary).toContain("The dataset holds no record in force from Swindon on: article 4 direction area, tree preservation zone, tree under a preservation order");
    expect(output.datasets_checked).toHaveLength(22);
    expect(output.datasets_checked.every((d: any) => d.if_none_found.length > 0)).toBe(true);
  });

  it.each([
    ["Newham", 51.5282, 0.0293, "article-4-direction-area", "article 4 direction area"],
    ["Blaby", 52.573, -1.165, "tree", "tree under a preservation order"],
  ])("[not-found] counts %s's own records in force, not a neighbour's that touch its boundary", async (council, latitude, longitude, dataset, label) => {
    const { output } = await run({ latitude, longitude });
    expect(output.location.local_planning_authority).toBe(council);
    expect(datasetRow(output, dataset)).toMatchObject({ matches: 0, council_coverage: "nothing_published", council_records: 0 });
    expect(datasetRow(output, dataset).if_none_found).toContain("no record in force from this council");
    expect(datasetRow(output, "conservation-area").council_coverage).toBe("records_published");
    expect(output.summary).toMatch(new RegExp(`no record in force from ${council} on: [^;]*${label}`));
    for (const { url } of calls.filter((c) => c.kind === "council")) expect(url.searchParams.get("period")).toBe("current");
  });

  // The Black Horse Hotel (Grade II) as the source returned it on 2026-12-23, 0.000065 degrees east of Greenwich.
  const HOTEL = { entity: 31501416, dataset: "listed-building", name: "THE BLACK HORSE HOTEL", reference: "1043685", "entry-date": "2026-12-23", "end-date": "", "listed-building-grade": "II", point: "POINT (6.5e-5 50.873085)" };
  const hotelReplies = (point: string): typeof overrides => ({
    area: { body: planningReplies["area 51.55847"] },
    near: (url) => (url.searchParams.get("dataset") === "listed-building" ? { body: { count: 1, entities: [{ ...HOTEL, point }] } } : undefined),
  });

  it("[success] finds a listed building whose position is written with an exponent", async () => {
    overrides = hotelReplies(HOTEL.point);
    const { output } = await run({ latitude: 50.873085, longitude: 0.000065 });
    expect(output.nearby.listed_buildings).toMatchObject({ status: "checked", count: 1, count_is_minimum: false });
    expect(output.nearby.listed_buildings.items[0]).toMatchObject({ name: "THE BLACK HORSE HOTEL", grade: "II", distance_m: 0 });
  });

  it.each(["", "POINT EMPTY", "POINT (x 50.873085)", "POINT (50.873085 6.5e-5)"])("[upstream-failure] marks the count as a minimum when a position cannot be read (%j)", async (point) => {
    overrides = hotelReplies(point);
    const { output } = await run({ latitude: 50.873085, longitude: 0.000065 });
    expect(output.nearby.listed_buildings).toMatchObject({ status: "incomplete", count: 0, count_is_minimum: true });
    expect(datasetRow(output, "listed-building")).toMatchObject({ status: "incomplete", matches: 0 });
    expect(datasetRow(output, "listed-building").if_none_found).toContain("not a finding of none");
    expect(output.unavailable_parts).toEqual(["nearby_listed_buildings"]);
    expect(output.summary).toContain("listed buildings at least 0");
  });

  it.each<[string, unknown]>([
    ["without its dataset", { ...HOTEL, dataset: undefined }],
    ["that is not an object", null],
    ["that is text", "listed-building"],
  ])("[upstream-failure] marks the part incomplete for a record %s", async (_what, record) => {
    const area = planningReplies["area 51.55847"] as { entities: unknown[]; count: number };
    // The counts leave the bad row out, so only the row itself can give it away.
    overrides = {
      area: { body: { ...area, entities: [...area.entities, record] } },
      near: (url) => (url.searchParams.get("dataset") === "listed-building" ? { body: { count: 0, entities: [record] } } : undefined),
    };
    const { output } = await run({ latitude: 50.873085, longitude: 0.000065 });
    expect(output.nearby.listed_buildings).toMatchObject({ status: "incomplete", count: 0, count_is_minimum: true });
    expect(datasetRow(output, "green-belt").status).toBe("incomplete");
    expect(output.unavailable_parts).toEqual(["constraints", "nearby_listed_buildings"]);
  });

  it("sends coordinates in plain decimals", async () => {
    overrides = hotelReplies(HOTEL.point);
    await run({ latitude: 50.873085, longitude: 0.0000004 });
    expect(calls.find((c) => c.kind === "area")!.url.searchParams.get("longitude")).toBe("0");
    for (const { url } of calls.filter((c) => c.kind === "near")) expect(url.searchParams.get("geometry")).not.toContain("e-");
  });

  it("[upstream-failure] fails unbilled when an English postcode's reply holds no boundary at all", async () => {
    overrides = { area: { body: EMPTY } };
    const err = await failure({ postcode: "SW1A 2AA" });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(isCapabilityRefusal(err)).toBe(false);
  });

  it("[upstream-failure] calls it our gap, not a place outside England, when a cut-off reply holds no boundary", async () => {
    overrides = { area: { body: { entities: [], count: 3 } } };
    const err = await failure({ latitude: 51.5034, longitude: -0.1277 });
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(isCapabilityRefusal(err)).toBe(false);
  });

  it("says a council's count is a minimum when the source stopped counting", async () => {
    overrides = { council: (url) => ({ body: { entities: [{ dataset: url.searchParams.get("dataset") }], count: 10_000, count_is_capped: true } }) };
    const { output } = await run({ postcode: "SN5 7DL" });
    expect(datasetRow(output, "tree")).toMatchObject({ council_records: 10_000, council_records_is_minimum: true });
  });

  it("[upstream-failure] reports council coverage as unknown when the list of councils cannot be read", async () => {
    overrides = { organisations: 503 };
    const { output } = await run({ postcode: "SN5 7DL" });
    expect(datasetRow(output, "conservation-area")).toMatchObject({ council_coverage: "unknown", council_records: null });
    expect(output.unavailable_parts).toEqual(["council_coverage"]);
  });

  it.each<[string, typeof overrides]>([
    ["an empty list of councils", { organisations: { body: EMPTY } }],
    ["a list of councils without codes", { organisations: { body: { count: 1, entities: [{ entity: 328, dataset: "local-authority" }] } } }],
    ["a list of councils with an unreadable row", { organisations: { body: { count: 2, entities: [{ entity: 1, dataset: "local-authority", "local-planning-authority": "E60000001" }, null] } } }],
    ["a council count without its record", { council: { body: { count: 5, entities: [] } } }],
    ["a council record without its count", { council: (url) => ({ body: { count: 0, entities: [{ dataset: url.searchParams.get("dataset") }] } }) }],
    ["an unreadable council record", { council: { body: { count: 0, entities: [null] } } }],
  ])("[upstream-failure] reports coverage as unknown for %s, and does not remember it", async (_what, broken) => {
    overrides = broken;
    const { output } = await run({ postcode: "SN5 7DL" });
    expect(datasetRow(output, "conservation-area")).toMatchObject({ council_coverage: "unknown", council_records: null });
    expect(output.unavailable_parts).toEqual(["council_coverage"]);
    overrides = {};
    expect(datasetRow((await run({ postcode: "SN5 7DL" })).output, "conservation-area").council_records).toBe(28);
  });

  it("says so when more areas cover the point than were read", async () => {
    const saved = planningReplies["area 51.55847"] as { entities: unknown[]; count: number };
    expect((await run({ postcode: "SN5 7DL" })).output.constraints_truncated).toBe(false);
    overrides = { area: { body: { ...saved, count: saved.entities.length + 1 } } };
    const { output } = await run({ postcode: "SN5 7DL" });
    expect(output.constraints_truncated).toBe(true);
    expect(output.summary).toContain("the list is not complete");
    expect(output.summary).not.toContain("No area constraint is recorded");
    expect(output.unavailable_parts).toEqual(["constraints"]);
    expect(datasetRow(output, "green-belt")).toMatchObject({ status: "incomplete", matches: 0 });
    expect(datasetRow(output, "green-belt").if_none_found).toContain("not a finding of none");
    expect(datasetRow(output, "listed-building").status).toBe("checked");
  });

  it("[upstream-failure] names flood_warnings as incomplete when one covers the point and another could not be read", async () => {
    const alert = savedAlert();
    overrides = { area: { body: planningReplies["area 51.55847"] }, floods: { body: { items: [alert, { ...alert, floodAreaID: "UNREAD" }] } }, outline: (url) => (url.pathname.includes("UNREAD") ? 500 : undefined) };
    const { output } = await run({ latitude: 51.4013, longitude: -0.5442 });
    expect(output.flood_warnings).toMatchObject({ status: "in_force", undetermined_count: 1 });
    expect(output.unavailable_parts).toEqual(["flood_warnings"]);
  });

  it("[upstream-failure] fails unbilled when the planning source or the postcode directory does not answer", async () => {
    for (const [kind, override] of [["area", 503], ["area", "timeout"], ["area", { body: { detail: "x" } }], ["ons", 500], ["ons", "timeout"], ["ons", { body: { error: { code: 400 } } }]] as const) {
      overrides = { [kind]: override };
      const err = await failure({ postcode: "SW1A 2AA" });
      expect(err, `${kind} ${JSON.stringify(override)}`).toBeInstanceOf(UpstreamUnavailableError);
    }
  });

  it("[upstream-failure] reports the flood part as unavailable, not as none, when the Agency is down", async () => {
    overrides = { floods: "timeout" };
    const { output } = await run({ postcode: "SW1A 2AA" });
    expect(output.flood_warnings).toMatchObject({ status: "unavailable", covering_location: null, nearby: null, active_in_england: null });
    expect(output.unavailable_parts).toEqual(["flood_warnings"]);
    expect(output.summary).toContain("does not say whether one is in force");
    expect(output.constraints_found).toBe(4);
  });

  it("[upstream-failure] reports listed buildings, trees and council coverage as unread, not as zero", async () => {
    overrides = { near: 504, council: 503 };
    const { output } = await run({ postcode: "SN5 7DL" });
    expect(output.nearby.listed_buildings).toEqual({ status: "unavailable", count: null, count_is_minimum: false, items: null });
    expect(datasetRow(output, "listed-building")).toMatchObject({ status: "unavailable", matches: null });
    expect(datasetRow(output, "listed-building").if_none_found).toContain("not a finding of none");
    expect(datasetRow(output, "article-4-direction-area")).toMatchObject({ council_coverage: "unknown", council_records: null, council_records_is_minimum: null });
    expect(output.unavailable_parts).toEqual(["nearby_listed_buildings", "nearby_protected_trees", "council_coverage"]);
    expect(output.summary).toContain("listed buildings could not be checked");
    // A failed count is not remembered as an answer.
    overrides = {};
    expect(datasetRow((await run({ postcode: "SN5 7DL" })).output, "conservation-area").council_records).toBe(28);
  });

  it("[not-in-england] refuses Wales, Northern Ireland and the islands, unbilled", async () => {
    const wales = await failure({ postcode: "CF10 1EP" });
    expect(isCapabilityRefusal(wales)).toBe(true);
    expect(wales.message).toBe("'postcode' must be in England; CF10 1EP is in Wales.");
    expect(calls.map((c) => c.kind)).toEqual(["ons"]);

    calls = [];
    for (const postcode of ["BT1 5GS", "JE2 3QA", "IM1 1AA"]) {
      expect(isCapabilityRefusal(await failure({ postcode }))).toBe(true);
    }
    // Northern Ireland postcodes need another licence: none is ever looked up.
    expect(calls).toEqual([]);

    const scotland = { features: [{ attributes: { PCDS: "EH1 1YZ", LAT: 55.95, LONG: -3.19, CTRY26CD: "S92000003" } }] };
    overrides = { ons: { body: scotland } };
    expect((await failure({ postcode: "EH1 1YZ" })).message).toContain("EH1 1YZ is in Scotland");
  });

  it("[not-in-england] refuses coordinates outside England's boundary, unbilled", async () => {
    // Cardiff: inside the coarse box, outside the published boundary (saved answer: no records).
    const cardiff = await failure({ latitude: 51.4758, longitude: -3.1792 });
    expect(isCapabilityRefusal(cardiff)).toBe(true);
    expect(cardiff.message).toContain("outside England's boundary");

    calls = [];
    expect((await failure({ latitude: -0.1277, longitude: 51.5034 })).message).toContain("not swapped");
    expect(calls).toEqual([]);
  });

  it("[bad-input] refuses input it cannot use before any request", async () => {
    const bad = [{}, { postcode: "" }, { postcode: "London" }, { postcode: "SW1A" }, { postcode: 12345 }, { latitude: 51.5 }, { latitude: "north", longitude: 0 }, { latitude: 91, longitude: 0 }, { postcode: "SW1A 2AA", latitude: 51.5, longitude: -0.1 }, { postcode: "ZZ1 1AA" }];
    for (const input of bad) {
      expect(isCapabilityRefusal(await failure(input)), JSON.stringify(input)).toBe(true);
    }
    expect(calls).toEqual([]);
  });

  it("holds radius_m to 250 metres and reports the radius used", async () => {
    expect((await run({ postcode: "SW1A 2AA", radius_m: 5000 })).output.nearby.radius_m).toBe(250);
  });

  it.each(["", "  ", null])("uses the default radius when radius_m is blank (%j)", async (radius_m) => {
    expect((await run({ postcode: "SW1A 2AA", radius_m })).output.nearby.radius_m).toBe(100);
  });

  it("[bad-input] refuses a postcode the directory holds without a position", async () => {
    // 99.999999 is the directory's "no grid reference" value.
    overrides = { ons: { body: { features: [{ attributes: { PCDS: "SW1A 2AA", LAT: 99.999999, LONG: 0, CTRY26CD: "E92000001" } }] } } };
    const err = await failure({ postcode: "SW1A 2AA" });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain("SW1A 2AA has none");
    expect(calls.some((c) => c.kind === "area")).toBe(false);
  });

  it("[bad-input] refuses a well-formed postcode the directory does not hold", async () => {
    const err = await failure({ postcode: "SW1A 9ZZ" });
    expect(isCapabilityRefusal(err)).toBe(true);
    expect(err.message).toContain("must be a live UK postcode");
  });

  it("drops ended records, strips markup from names and flags a cut-off count", async () => {
    const e = { entity: 1, dataset: "conservation-area", reference: "R1", "entry-date": "2024-01-01", "end-date": "", point: "POINT (-1.83 51.558)" };
    overrides = {
      area: { body: { count: 3, entities: [{ ...e, dataset: "border" }, { ...e, name: "<b>Old</b> Town", "documentation-url": "https://www.planning.data.gov.uk/entity/1" }, { ...e, name: "Gone", "end-date": "2020-01-01" }] } },
      near: (url) => url.searchParams.get("dataset") === "listed-building"
        ? { body: { count: 700, entities: [{ ...e, dataset: "listed-building", point: "POINT (-1.829544 51.558470)" }, { ...e, dataset: "listed-building", point: "POINT (-1.829544 51.568470)" }] } }
        : undefined,
    };
    const { output } = await run({ postcode: "SN5 7DL" });
    expect(output.constraints).toHaveLength(1);
    expect(output.constraints[0]).toMatchObject({ name: "Old Town", council_page_url: null });
    expect(output.nearby.listed_buildings).toMatchObject({ status: "incomplete", count: 1, count_is_minimum: true });
    expect(output.unavailable_parts).toContain("nearby_listed_buildings");
    expect(output.nearby.listed_buildings.items[0].distance_m).toBe(0);
    // No council boundary at the point: coverage cannot be known.
    expect(datasetRow(output, "conservation-area").council_coverage).toBe("unknown");
  });

  it("asks ONS with the postcode area's box, which keeps the lookup fast", async () => {
    await run({ postcode: "SN5 7DL" });
    const q = calls.find((c) => c.kind === "ons")!.url.searchParams;
    expect(q.get("where")).toBe("PCD7='SN5 7DL'");
    expect(q.get("geometry")!.split(",")).toHaveLength(4);
    expect(formatPostcode(" m11ae ")).toBe("M1 1AE");
    expect(formatPostcode("SW1A 2AA' OR 1=1")).toBeNull();
  });
});

describe("flood warnings at a point", () => {
  // Inside the saved outline of 061WAF29Chertsey, the one alert in force that morning.
  const CHERTSEY = [51.4013, -0.5442] as const;

  const NEW_AREA = { body: { items: [{ ...savedAlert(), floodAreaID: "NEWAREA" }] } };

  it("[success] reports the alert whose boundary covers the point", async () => {
    const section = await floodsAt(...CHERTSEY, currentFloods(1000), 5000);
    expect(section.status).toBe("in_force");
    expect(section.covering_location).toEqual([expect.objectContaining({ area_id: "061WAF29Chertsey", severity: "flood alert", severity_level: 3, covers_location: true, raised_at: "2026-12-23T08:53:37" })]);
  });

  it("leaves out a warning no longer in force, and says none only when every outline was read", async () => {
    // Leominster: its own warning (031WAF116) is at level 4, no longer in force.
    const section = await floodsAt(52.22, -2.74, currentFloods(1000), 5000);
    expect(section).toMatchObject({ status: "none_covering_location", covering_location: [], active_in_england: 1 });
    expect((await floodsAt(51.5034, -0.1277, currentFloods(1000), 5000)).status).toBe("none_covering_location");
  });

  it("[upstream-failure] is incomplete, not none, when an outline or an area's place is missing", async () => {
    overrides = { outline: 500 };
    const unread = await floodsAt(...CHERTSEY, currentFloods(1000), 5000);
    expect(unread).toMatchObject({ status: "incomplete", covering_location: [] });
    expect(unread.nearby![0]).toMatchObject({ area_id: "061WAF29Chertsey", covers_location: null });

    clearFloodCaches();
    overrides = { floods: NEW_AREA, "area-record": 503 };
    expect(await floodsAt(...CHERTSEY, currentFloods(1000), 5000)).toMatchObject({ status: "incomplete", covering_location: [], active_in_england: 1 });
  });

  it("[upstream-failure] counts warnings past the outline limit as not known, never as not covering", async () => {
    const items = Array.from({ length: MAX_OUTLINES + 1 }, (_, i) => ({ ...savedAlert(), floodAreaID: `AREA${i}` }));
    overrides = { floods: { body: { items } } };
    // 29 km from every one of the areas, outside each outline that is read.
    const section = await floodsAt(51.5034, -0.1277, currentFloods(1000), 5000);
    expect(calls.filter((c) => c.kind === "outline")).toHaveLength(MAX_OUTLINES);
    expect(section).toMatchObject({ status: "incomplete", covering_location: [], undetermined_count: 1 });
  });

  it("[success] finds a covering warning whose area is centred far away", async () => {
    // Outlines reach at most 58.7 km from their centre; this one's centre is put 78 km off.
    overrides = { floods: NEW_AREA, "area-record": { body: { items: { lat: 52.1, long: -0.5328 } } } };
    const section = await floodsAt(...CHERTSEY, currentFloods(1000), 5000);
    expect(section.status).toBe("in_force");
    expect(section.covering_location![0]!.distance_to_area_centre_km).toBeGreaterThan(70);
  });

  it("does not claim to have checked warnings centred past the search radius", async () => {
    // Carlisle is about 430 km from the one alert in force.
    const section = await floodsAt(54.895, -2.934, currentFloods(1000), 5000);
    expect(section).toMatchObject({ status: "none_covering_location", search_radius_km: FLOOD_SEARCH_KM });
    expect(section.explanation).toContain(`centred more than ${FLOOD_SEARCH_KM} km away were not examined`);
  });

  it("places an area newer than the held index by asking for that area alone", async () => {
    overrides = { floods: NEW_AREA };
    expect((await floodsAt(...CHERTSEY, currentFloods(1000), 5000)).status).toBe("in_force");
    expect(calls.map((c) => c.kind)).toEqual(["floods", "area-record", "outline"]);
  });

  it("[upstream-failure] is incomplete, not none, when the Agency's list reached its limit", async () => {
    const items = saved.floods.items;
    overrides = { floods: { body: { meta: { limit: items.length }, items } } };
    const section = await floodsAt(52.22, -2.74, currentFloods(1000), 5000);
    expect(section).toMatchObject({ status: "incomplete", covering_location: [], undetermined_count: null, active_in_england: null });
    expect(section.explanation).toContain("cut short");
    // The live service answers 503 to a limit of 5,000 and 200 to 2,000.
    expect(calls[0]!.url.searchParams.get("_limit")).toBe("2000");

    clearFloodCaches();
    overrides = { floods: { body: { meta: { limit: 2 }, items: Array(2).fill({ ...savedAlert(), severityLevel: 4 }) } } };
    expect((await floodsAt(52.22, -2.74, currentFloods(1000), 5000)).status).toBe("incomplete");
  });

  it("[upstream-failure] reads exponents in outlines, and is incomplete when part of one cannot be read", async () => {
    const ring = [[-6.5e-5, 50], [1e-1, 50], [1e-1, 52], [-6.5e-5, 52], [-6.5e-5, 50]];
    const polygon = { geometry: { type: "Polygon", coordinates: [ring] } };
    expect(pointInPolygons(51, 1e-5, polygonsOf(JSON.parse(JSON.stringify({ features: [polygon] }))))).toBe(true);
    for (const bad of [{ geometry: { type: "GeometryCollection", geometries: [] } }, { geometry: null }, { geometry: { type: "Polygon", coordinates: [[[null, 50], ...ring]] } }]) {
      clearFloodCaches();
      overrides = { outline: { body: { features: [polygon, bad] } } };
      expect(await floodsAt(51.5034, -0.1277, currentFloods(1000), 5000), JSON.stringify(bad)).toMatchObject({ status: "incomplete", undetermined_count: 1 });
    }
  });

  const sq = (lon: number, lat: number, size: number) => [[lon, lat], [lon + size, lat], [lon + size, lat + size], [lon, lat + size], [lon, lat]];

  it("treats a hole in an outline as outside", () => {
    const polygons = polygonsOf({ features: [{ geometry: { type: "Polygon", coordinates: [sq(-2, 51, 1), sq(-1.6, 51.4, 0.2)] } }] });
    expect(pointInPolygons(51.2, -1.8, polygons)).toBe(true);
    expect(pointInPolygons(51.5, -1.5, polygons)).toBe(false);
    expect(pointInPolygons(52.5, -1.5, polygons)).toBe(false);
  });

  it("counts a point where two polygons overlap as covered", () => {
    const [a, b] = [[sq(-2, 51, 1)], [sq(-1.5, 51.5, 1)]];
    const multi = { features: [{ geometry: { type: "MultiPolygon", coordinates: [a, b] } }] };
    const separate = { features: [a, b].map((coordinates) => ({ geometry: { type: "Polygon", coordinates } })) };
    for (const outline of [multi, separate]) expect(pointInPolygons(51.7, -1.2, polygonsOf(outline))).toBe(true);
  });

  const whole = { type: "Polygon", coordinates: [sq(-2, 51, 1)] };
  it.each<[string, unknown[]]>([
    ["no feature", []],
    ["a polygon without rings", [{ type: "Polygon", coordinates: [] }]],
    ["an empty ring", [{ type: "Polygon", coordinates: [[]] }]],
    ["a ring of three positions", [{ type: "Polygon", coordinates: [sq(-2, 51, 1).slice(0, 3)] }]],
    ["an empty multipolygon beside a whole polygon", [whole, { type: "MultiPolygon", coordinates: [] }]],
    ["one empty polygon beside a whole one", [{ type: "MultiPolygon", coordinates: [whole.coordinates, []] }]],
    ["latitude and longitude swapped", [{ type: "Polygon", coordinates: [sq(-2, 51, 1).map(([lon, lat]) => [lat, lon])] }]],
  ])("[upstream-failure] is incomplete when an outline comes back with %s", async (_what, geometries) => {
    overrides = { outline: { body: { features: geometries.map((geometry) => ({ geometry })) } } };
    // Outside every outline above, so a skipped part would read as "none".
    expect(await floodsAt(51.5034, -0.1277, currentFloods(1000), 5000)).toMatchObject({ status: "incomplete", covering_location: [], undetermined_count: 1 });
  });

  it.each<[string, unknown, unknown]>([
    ["an entry that is not a record", null, undefined],
    ["an entry that is a list", [], undefined],
    ["a warning without its area", { severityLevel: 3 }, undefined],
    ["an area whose latitude and longitude are swapped", { severityLevel: 3, floodAreaID: "NEWAREA" }, { items: { lat: -0.5328, long: 51.40296 } }],
  ])("[upstream-failure] is incomplete, not none, with %s in the list", async (_what, item, area) => {
    overrides = { floods: { body: { items: [item] } }, "area-record": area ? { body: area } : undefined };
    const section = await floodsAt(...CHERTSEY, currentFloods(1000), 5000);
    expect(section).toMatchObject({ status: "incomplete", covering_location: [], undetermined_count: 1, active_in_england: item === null || Array.isArray(item) ? null : 1 });
    // Never asks for the Agency's whole index in place of one area.
    expect(calls.some((c) => c.url.pathname.endsWith("/floodAreas/"))).toBe(false);
  });
});

describe("manifest (offline onboarding gates; the database-backed ones run at onboarding)", () => {
  const m = yaml.load(readFileSync(new URL(`../../../../manifests/${SLUG}.yaml`, import.meta.url), "utf8")) as Manifest;

  it("passes the authoring and structural gates", () => {
    expect(validateManifest(m, false)).toEqual([]);
    expect(validateCapabilityStructure({
      slug: m.slug, name: m.name, description: m.description, category: m.category,
      priceCents: m.price_cents, isFreeTier: m.is_free_tier ?? false,
      inputSchema: m.input_schema, outputSchema: m.output_schema, dataSource: m.data_source,
      dataClassification: m.data_source_type, transparencyTag: m.transparency_tag ?? null,
      maintenanceClass: m.maintenance_class ?? null, processesPersonalData: m.processes_personal_data,
      gdprArt22Classification: "data_lookup",
    })).toEqual([]);
  });

  it("describes the real output, whole and degraded, and names a reliability for every field", async () => {
    const ajv = new Ajv({ strict: false });
    const validInput = ajv.compile(m.input_schema);
    const validOutput = ajv.compile({ ...m.output_schema, additionalProperties: false });
    const input = (m.test_fixtures.known_answer as { input: Record<string, unknown> }).input;
    expect(validInput(input)).toBe(true);
    expect(validInput({ latitude: 51.5 })).toBe(false);

    const whole = (await getExecutor(SLUG)!(input)).output;
    expect(validOutput(whole), JSON.stringify(validOutput.errors)).toBe(true);
    expect(Object.keys(m.output_field_reliability ?? {}).sort()).toEqual(Object.keys(whole).sort());

    clearFloodCaches();
    clearCoverageCache();
    overrides = { near: 503, council: 503, floods: 503 };
    const degraded = (await getExecutor(SLUG)!(input)).output;
    expect((degraded.unavailable_parts as unknown[]).length).toBeGreaterThan(0);
    expect(validOutput(degraded), JSON.stringify(validOutput.errors)).toBe(true);
  });
});
