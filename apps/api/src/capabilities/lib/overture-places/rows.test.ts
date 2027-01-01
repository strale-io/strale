import { DuckDBInstance, type DuckDBConnection } from "@duckdb/node-api";
import { beforeAll, describe, expect, it } from "vitest";
import { queryBusinessRows } from "./rows.js";
import type { BusinessQuery } from "./shared.js";

// The real query on a small table with the columns of Overture's places.
let c: DuckDBConnection;
const META = [["meta", "CDLA-Permissive-2.0", "2026-11-02T00:00:00Z", ""]];

interface Place { id: string; name: string | null; cat?: string; tax?: string; hier?: string[]; brand?: string; lat?: number; lon?: number; conf?: number | null; status?: string; phone?: boolean; email?: boolean; sources?: (string | null)[][] }
async function add(p: Place) {
  const str = (v: string | null | undefined) => (v == null ? "NULL" : `'${v.replace(/'/g, "''")}'`);
  const list = (on: boolean | undefined, v: string) => (on ? `['${v}']` : "NULL");
  const { lat = 57.7, lon = 11.97 } = p;
  const sources = (p.sources ?? META).map(([d, l, u, prop]) => `{'property': ${str(prop)}, 'dataset': ${str(d)}, 'license': ${str(l)}, 'update_time': ${str(u)}}`);
  await c.run(`INSERT INTO places VALUES (${str(p.id)}, {'primary': ${str(p.name)}}, ${str(p.cat ?? "dental_clinic")},
    {'primary': ${str(p.tax ?? p.cat ?? "dental_clinic")}, 'hierarchy': [${(p.hier ?? []).map(str).join(",")}]::VARCHAR[]},
    [{'freeform': 'Storgatan 1', 'locality': 'Göteborg', 'postcode': NULL, 'region': NULL, 'country': 'SE'}],
    {'xmin': ${lon}, 'xmax': ${lon}, 'ymin': ${lat}, 'ymax': ${lat}}, ${p.conf === undefined ? 0.9 : p.conf === null ? "NULL" : p.conf}, ${str(p.status ?? "open")},
    ${list(p.phone, "+4631000000")}, NULL, ${list(p.email, "info@example.com")}, NULL, {'names': {'primary': ${str(p.brand)}}}, [${sources.join(",")}])`);
}
const LICENSES = ["CDLA-Permissive-2.0", "Apache-2.0", "CC0-1.0"];
const ask = (over: Partial<BusinessQuery> = {}) => queryBusinessRows(c, "places", {
  box: { west: 11.5, east: 12.3, south: 57.5, north: 57.9 }, circle: null, categories: ["dental_clinic"], brand: null, licenses: LICENSES, limit: 50, offset: 0, ...over,
});
const ids = (r: { rows: { id: string }[] }) => r.rows.map((row) => row.id);

beforeAll(async () => {
  c = await (await DuckDBInstance.create(":memory:")).connect();
  await c.run(`CREATE TABLE places (id VARCHAR, names STRUCT("primary" VARCHAR), basic_category VARCHAR,
    taxonomy STRUCT("primary" VARCHAR, hierarchy VARCHAR[]),
    addresses STRUCT(freeform VARCHAR, locality VARCHAR, postcode VARCHAR, region VARCHAR, country VARCHAR)[],
    bbox STRUCT(xmin DOUBLE, xmax DOUBLE, ymin DOUBLE, ymax DOUBLE), confidence DOUBLE, operating_status VARCHAR,
    phones VARCHAR[], websites VARCHAR[], emails VARCHAR[], socials VARCHAR[], brand STRUCT(names STRUCT("primary" VARCHAR)),
    sources STRUCT(property VARCHAR, dataset VARCHAR, license VARCHAR, update_time VARCHAR)[])`);
  await add({ id: "plain", name: "Tand A", lat: 57.71 });
  await add({ id: "phone", name: "Tand B", lat: 57.72, phone: true });
  await add({ id: "both", name: "Tand C", lat: 57.73, phone: true, email: true });
  await add({ id: "doubtful", name: "Tand D", lat: 57.74, phone: true, email: true, conf: 0.2 });
  await add({ id: "narrower", name: "Ortho", cat: "health", tax: "orthodontics", hier: ["health", "dental_clinic", "orthodontics"], lat: 57.75, conf: null });
  await add({ id: "closed", name: "Closed", status: "permanently_closed" });
  await add({ id: "unlicensed", name: "Odd", sources: [...META, ["someone", "ODbL-1.0", null, "phones"]] });
  await add({ id: "no-licence", name: "Odder", sources: [["someone", null, null, ""]] });
  await add({ id: "no-source", name: "Oddest", sources: [] });
  await add({ id: "elsewhere", name: "Far", lat: 59.3, lon: 18.1 });
  await add({ id: "nameless", name: null });
  const named = (id: string, name: string, brand?: string) => add({ id, name, cat: "shop", brand });
  await named("brand", "Torget", "Café Nord");
  await named("name", "Café Nord");
  await named("name-starts-alike", "Café Nord Hamnen");
  await named("other-brand", "Café Nord", "Kaffehuset");
  await named("korean", "스타벅스 강남점", "스타벅스");
  await named("korean-name", "스타벅스");
  await named("korean-other", "스타필드", "스타필드");
  await named("japanese", "ガスト 新宿店", "ガスト");
  await named("japanese-other", "ガストロ");
  await named("apostrophe", "Bageri", "Anna’s Bröd");
});

describe("queryBusinessRows", () => {
  it("lists a kind in an area: the sure ones with most contact details first, closed and unlicensed rows out", async () => {
    const r = await ask();
    expect(ids(r)).toEqual(["both", "phone", "plain", "doubtful", "narrower"]);
    expect(r).toMatchObject({ total: 5, withheld_unknown_license: 3 });
    expect(r.rows[0]).toMatchObject({
      name: "Tand C", category: "dental_clinic", distance_m: null, phones: ["+4631000000"], websites: [], emails: ["info@example.com"], socials: [],
      address: { locality: "Göteborg", country: "SE", postcode: null },
      sources: [{ dataset: "meta", license: "CDLA-Permissive-2.0", updated: "2026-11-02T00:00:00Z", base: true }],
    });
  });

  it("pages without repeating or dropping a business, and keeps the total", async () => {
    const pages = [];
    for (const offset of [0, 2, 4, 6]) pages.push(await ask({ limit: 2, offset }));
    expect(pages.flatMap(ids)).toEqual(ids(await ask()));
    expect(pages.map((p) => p.total)).toEqual([5, 5, 5, 5]);
    expect(pages[3].rows).toEqual([]);
  });

  it("around a point, takes only the circle, nearest first", async () => {
    const r = await ask({ circle: { latitude: 57.75, longitude: 11.97, radius_m: 2500 } });
    expect(ids(r)).toEqual(["narrower", "doubtful", "both"]);
    expect(r.rows.map((row) => row.distance_m)).toEqual([0, 1112, 2224]);
  });

  it.each([
    ["cafe nord", ["brand", "name"]],
    ["CAFÉ NORD", ["brand", "name"]],
    ["스타벅스", ["korean", "korean-name"]],
    ["ガスト", ["japanese"]],
    ["ガスト".normalize("NFD"), ["japanese"]],
    ["Anna's Brod", ["apostrophe"]],
  ])("finds the brand %s by the row's brand, or by the whole name where it has none", async (brand, expected) => {
    expect(ids(await ask({ categories: null, brand })).sort()).toEqual(expected);
    expect((await ask({ brand })).total).toBe(0);
  });
});
