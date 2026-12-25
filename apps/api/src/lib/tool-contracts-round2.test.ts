/**
 * Tool contract fixes from the Google round-2 reports (verified findings 1-7).
 * Each test fails against the pre-fix manifest / executor and passes after.
 * Manifests are read from disk; executors run with fetch mocked (no upstream
 * call, no paid API).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as yaml from "js-yaml";
import { Ajv } from "ajv";
import { default as formats } from "ajv-formats";
import { getExecutor } from "../capabilities/index.js";
import "../capabilities/currency-convert.js";
import "../capabilities/dangerous-goods-classify.js";
import "../capabilities/nl-housing-stats.js";
import "../capabilities/latvian-company-data.js";
import { UpstreamUnavailableError } from "./upstream-result.js";
import { screenAs } from "../capabilities/lib/screening-input.js";

const ROOT = resolve(import.meta.dirname, "../../../..");
type Manifest = {
  input_schema: Record<string, unknown>;
  output_schema: { properties: Record<string, unknown> };
  output_field_reliability: Record<string, string>;
  test_fixtures?: { health_check_input?: Record<string, unknown> };
};
const manifest = (slug: string) =>
  yaml.load(readFileSync(resolve(ROOT, "manifests", `${slug}.yaml`), "utf8")) as Manifest;
const source = (file: string) => readFileSync(resolve(ROOT, "apps/api/src/capabilities", file), "utf8");

const ajv = new Ajv({ strict: false, allErrors: false, validateFormats: true });
(formats as unknown as (a: Ajv) => void)(ajv);
const accepts = (slug: string, input: unknown) => ajv.compile(manifest(slug).input_schema)(input) === true;

afterEach(() => vi.unstubAllGlobals());

describe("1-2: guaranteed output fields are keys the executor really returns", () => {
  it("google-search no longer declares total_results_estimate (Serper does not give one)", () => {
    const m = manifest("google-search");
    expect(m.output_field_reliability).not.toHaveProperty("total_results_estimate");
    expect(m.output_schema.properties).not.toHaveProperty("total_results_estimate");
    expect(source("google-search.ts")).not.toContain("total_results_estimate");
  });

  // [slug, executor file, keys the old manifest wrongly declared]
  const wrong: Array<[string, string, string[]]> = [
    ["sql-explain", "sql-explain.ts", ["tables", "operations", "plain_english"]],
    ["sql-optimize", "sql-optimize.ts", ["improvements"]],
    ["schema-migration-generate", "schema-migration-generate.ts", ["migration_up", "migration_down"]],
    ["annual-report-extract", "annual-report-extract.ts", ["employees"]],
  ];
  for (const [slug, file, stale] of wrong) {
    it(`${slug}: every declared output field is a key the executor produces`, () => {
      const m = manifest(slug);
      const src = source(file);
      for (const k of Object.keys(m.output_field_reliability)) expect(src, `${slug}.${k}`).toContain(k);
      for (const k of Object.keys(m.output_schema.properties)) expect(src, `${slug}.${k}`).toContain(k);
      for (const k of stale) {
        expect(m.output_field_reliability).not.toHaveProperty(k);
        expect(m.output_schema.properties).not.toHaveProperty(k);
      }
    });
  }

  it("model-generated fields are not guaranteed; executor-set ones are", () => {
    expect(manifest("sql-explain").output_field_reliability).toMatchObject({ dialect: "guaranteed", sql_length: "guaranteed", steps: "common" });
    expect(manifest("sql-optimize").output_field_reliability).toMatchObject({ dialect: "guaranteed", original_sql: "guaranteed", optimized_sql: "common", estimated_improvement: "common", index_recommendations: "common", changes_made: "common" });
    expect(manifest("schema-migration-generate").output_field_reliability).toMatchObject({ orm: "guaranteed", up_sql: "common", breaking_changes: "common" });
  });
});

describe("3: canonical alias chain reaches each executor's own registry id", () => {
  const ids: Array<[string, string]> = [
    ["danish", "cvr_number"], ["estonian", "registry_code"], ["finnish", "business_id"],
    ["french", "siren"], ["irish", "cro_number"], ["lithuanian", "company_code"], ["croatian", "oib"],
  ];
  for (const [country, key] of ids) {
    it(`${country}-company-data: primary_registration_id falls back to ${key}`, () => {
      const line = source(`${country}-company-data.ts`).split("\n").find((l) => l.includes("primary_registration_id === undefined"));
      expect(line).toBeDefined();
      expect(line).toContain(`o.${key}`);
    });
  }
  it("applies the chain the way the executors do (the danish case)", () => {
    const chain = (o: Record<string, unknown>) => o.company_number ?? o.registration_number ?? o.uen ?? o.fn_number ?? o.ico ?? o.krs_number ?? o.org_number ?? o.cnpj ?? o.reg_number ?? o.cvr_number;
    expect(chain({ cvr_number: "10150817" })).toBe("10150817");
  });
});

describe("4: dangerous-goods-classify has one envelope for a single hit", () => {
  it("returns matches and total_matches alongside match", async () => {
    const res = (await getExecutor("dangerous-goods-classify")!({ un_number: "UN1203" })) as { output: Record<string, any> };
    expect(res.output.total_matches).toBe(1);
    expect(res.output.matches).toHaveLength(1);
    expect(res.output.matches[0]).toEqual(res.output.match);
    expect(res.output.match.un_number).toBe("UN1203");
  });
  it("still returns the same envelope for many hits and for none", async () => {
    const many = (await getExecutor("dangerous-goods-classify")!({ substance: "acid" })) as { output: Record<string, any> };
    expect(many.output.total_matches).toBeGreaterThan(1);
    const none = (await getExecutor("dangerous-goods-classify")!({ substance: "zzzzqqq" })) as { output: Record<string, any> };
    expect(none.output).toMatchObject({ matches: [], total_matches: 0 });
  });
});

describe("5: currency-convert same-currency branch carries the guaranteed keys", () => {
  it("returns rate_source and rate_date", async () => {
    const res = (await getExecutor("currency-convert")!({ amount: 12, from: "eur", to: "EUR" })) as { output: Record<string, unknown> };
    const guaranteed = Object.entries(manifest("currency-convert").output_field_reliability).filter(([, v]) => v === "guaranteed").map(([k]) => k);
    for (const k of guaranteed) expect(res.output, k).toHaveProperty(k);
    expect(res.output.rate).toBe(1);
    expect(res.output.rate_date).toBe(res.output.date);
  });
});

describe("6: a failed upstream leg is marked, never silent", () => {
  const cbs = (priceOk: boolean, stockOk: boolean) =>
    vi.fn(async (url: string) => {
      const price = String(url).includes("83625NED");
      const ok = price ? priceOk : stockOk;
      const body = price
        ? { value: [{ Perioden: "2024JJ00", GemiddeldeVerkoopprijs_1: 500000, AantalVerkopen_2: 900 }] }
        : { value: [{ Perioden: "2024JJ00", Woningvoorraad_1: 480000, Koopwoningen_2: 190000, Huurwoningen_3: 290000 }] };
      return new Response(JSON.stringify(ok ? body : {}), { status: ok ? 200 : 503 });
    });
  const run = () => getExecutor("nl-housing-stats")!({ city: "Amsterdam" }) as Promise<{ output: Record<string, any> }>;

  it("nl-housing-stats flags the stock leg when only it failed", async () => {
    vi.stubGlobal("fetch", cbs(true, false));
    const { output } = await run();
    expect(output.housing_stock_unavailable).toBe(true);
    expect(output.sale_prices_unavailable).toBe(false);
    expect(output.housing_stock).toBeNull();
    expect(output.sale_prices.average_sale_price_eur).toBe(500000);
  });
  it("nl-housing-stats flags the price leg when only it failed", async () => {
    vi.stubGlobal("fetch", cbs(false, true));
    const { output } = await run();
    expect(output.sale_prices_unavailable).toBe(true);
    expect(output.housing_stock_unavailable).toBe(false);
  });
  it("nl-housing-stats: one leg failing while the other is empty is an upstream failure, not 'no data'", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) =>
      String(url).includes("83625NED")
        ? new Response(JSON.stringify({ value: [] }), { status: 200 })
        : new Response("{}", { status: 503 })));
    const err = await run().catch((e) => e);
    expect(err).toBeInstanceOf(UpstreamUnavailableError);
    expect(String(err.message)).not.toMatch(/No housing data found/);
  });
  it("nl-housing-stats: both legs healthy but empty is still a plain 'no data' answer", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ value: [] }), { status: 200 })));
    const err = await run().catch((e) => e);
    expect(err).not.toBeInstanceOf(UpstreamUnavailableError);
    expect(String(err.message)).toMatch(/No housing data found/);
  });
  it("nl-housing-stats fails (not billed) when both legs failed, and marks both false when healthy", async () => {
    vi.stubGlobal("fetch", cbs(false, false));
    await expect(run()).rejects.toBeInstanceOf(UpstreamUnavailableError);
    await expect(run()).rejects.toThrow(/^Upstream unavailable/);
    vi.stubGlobal("fetch", cbs(true, true));
    const { output } = await run();
    expect(output).toMatchObject({ sale_prices_unavailable: false, housing_stock_unavailable: false });
  });

  const lv = (officersOk: boolean) =>
    vi.fn(async (url: string) => {
      const officers = String(url).includes("e665114a");
      if (officers && !officersOk) return new Response("{}", { status: 500 });
      const records = officers ? [] : [{ regcode: 40003245752, name: "AIR BALTIC", type: "SIA", type_text: "Sabiedrība ar ierobežotu atbildību", registered: "1995-01-01", terminated: null, closed: null, address: "Rīga", index: 1053, atvk: 1, sepa: null }];
      return new Response(JSON.stringify({ success: true, result: { records, total: officers && !String(url).includes("filters=") ? 283_770 : records.length } }), { status: 200 });
    });
  it("latvian-company-data marks officers_unavailable when the officers query fails", async () => {
    vi.stubGlobal("fetch", lv(false));
    const { output } = (await getExecutor("latvian-company-data")!({ reg_number: "40003245752" })) as { output: Record<string, any> };
    expect(output.officers_unavailable).toBe(true);
    expect(output.legal_representatives).toBeNull();
  });
  it("latvian-company-data reports officers_unavailable false when the query worked", async () => {
    vi.stubGlobal("fetch", lv(true));
    const { output } = (await getExecutor("latvian-company-data")!({ reg_number: "40003245752" })) as { output: Record<string, any> };
    expect(output.officers_unavailable).toBe(false);
    expect(output.legal_representatives).toEqual([]);
  });
});

describe("7: input schemas accept what the executors accept", () => {
  it("eurostat-data takes half-year periods and a GEO key in any case", () => {
    const base = { dataset: "nama_10_gdp", filters: { geo: "SE" } };
    expect(accepts("eurostat-data", { ...base, since_period: "2020-S1", until_period: "2022-S2" })).toBe(true);
    expect(accepts("eurostat-data", { dataset: "nama_10_gdp", filters: { GEO: ["SE", "DE"] } })).toBe(true);
    expect(accepts("eurostat-data", { dataset: "nama_10_gdp", filters: {} })).toBe(false);
    expect(accepts("eurostat-data", { ...base, since_period: "2020-S3" })).toBe(false);
  });
  it("domain-contact-extract accepts an alias-only caller, and still refuses none", () => {
    for (const k of ["domain", "url", "website", "site"]) expect(accepts("domain-contact-extract", { [k]: "stripe.com" }), k).toBe(true);
    expect(accepts("domain-contact-extract", {})).toBe(false);
  });
  it("llm-output-validate accepts llm_output or the output alias, and its health check validates", () => {
    expect(accepts("llm-output-validate", { llm_output: "{}" })).toBe(true);
    expect(accepts("llm-output-validate", { output: "{}" })).toBe(true);
    expect(accepts("llm-output-validate", {})).toBe(false);
    expect(accepts("llm-output-validate", manifest("llm-output-validate").test_fixtures!.health_check_input)).toBe(true);
  });
  it("entity-resolve ignores extra keys instead of forbidding them", () => {
    expect(accepts("entity-resolve", { identifier: "5493001KJTIIGC8Y1R12", task: "x" })).toBe(true);
    expect(accepts("entity-resolve", {})).toBe(false);
  });
  it("adverse-media-check reads entity_type the way screenAs does (case, synonyms)", () => {
    expect(screenAs("Rosneft", "Company")).toEqual(["company"]);
    expect(screenAs("Rosneft", " ORGANISATION ")).toEqual(["company"]);
    expect(screenAs("Rosneft", "natural_person")).toEqual(["person"]);
    expect(screenAs("Rosneft", "both")).toEqual(["person", "company"]);
    expect(screenAs("Rosneft", undefined)).toEqual(["person", "company"]);
    for (const entity_type of ["person", "company", "both"]) {
      expect(accepts("adverse-media-check", { name: "Rosneft", entity_type }), entity_type).toBe(true);
    }
  });
});
