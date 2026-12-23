/**
 * No answer may leave out a field the manifest guarantees, on any path.
 *
 * `test-helpers/guaranteed-output-paths.ts` reads every executor's source. The
 * list below is what it still finds: tools whose second answer ("not found",
 * "invalid", "not available") lacks a guaranteed field. It may only shrink. A
 * new entry means a new fault: return null for what the answer does not know,
 * and allow null in the manifest's output_schema.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const dns = vi.hoisted(() => ({ resolve4: vi.fn(), resolve6: vi.fn() }));
vi.mock("dns/promises", () => ({ default: dns }));
import { getDirectExecutor } from "./index.js";
import { withAcquisitionMethod } from "../lib/data-access.js";
import { __resetRobotsCacheForTests } from "../lib/robots-txt.js";
import { checkGuaranteedFieldsPresent } from "../lib/guaranteed-fields-sentinel.js";
import { exampleFailure } from "../lib/x402-discovery-metadata.js";
import { scanCatalogue, scanSource } from "../test-helpers/guaranteed-output-paths.js";
import { MANIFESTS_DIR } from "../test-helpers/known-answer-contract.js";
import "./api-health-check.js";
import "./bank-bic-lookup.js";
import "./barcode-lookup.js";
import "./cron-explain.js";
import "./exchange-rate.js";
import "./iban-to-bank.js";
import "./sitemap-parse.js";
import "./timezone-lookup.js";

/** Found 2026-12-23 and left for their own change. Remove a line when its tool is fixed; never add one. */
const KNOWN: Record<string, string[]> = {
  "age-verify": ["age_days", "age_months", "age_years", "meets_minimum", "minimum_age_checked", "reference_date"],
  "charity-lookup-uk": ["charity_name", "charity_number", "latest_income", "status"],
  "credit-score-band": ["band", "next_band_threshold", "points_to_next", "score_range", "system_name", "universal_risk_level"],
  "crontab-generate": ["next_5_runs"],
  "cz-bank-account-validate": ["account", "account_checksum_ok", "bank_code", "checksum_algorithm", "prefix", "prefix_checksum_ok"],
  "cz-birth-number-validate": ["birth_day", "birth_month", "birth_year", "checksum_ok", "date_valid", "gender", "has_check_digit", "normalized"],
  "cz-ico-validate": ["checksum_algorithm"],
  "email-reputation-score": ["domain", "provider_type"],
  "eori-validate": ["trader_name"],
  "flight-status": ["airline", "arrival", "departure", "status"],
  "incoterms-explain": ["incoterm", "published_by", "version"],
  "phone-normalize": ["country_code", "e164", "international_format", "national_format", "type"],
  "phone-type-detect": ["is_premium", "is_toll_free"],
  "uk-disqualified-director-check": ["candidates", "query", "total_results"],
  "vat-format-validate": ["country_code", "country_name", "format_valid"],
};

describe("scan of every executor's answers", () => {
  const scans = scanCatalogue();

  it("finds a missing guaranteed field only where already listed", () => {
    const found = Object.fromEntries([...scans].filter(([, scan]) => scan.missing.length).map(([slug, scan]) => [slug, scan.missing]));
    expect(found).toEqual(KNOWN);
  });

  it("reads most of the catalogue, so an empty result means something", () => {
    const totals = [...scans.values()].reduce((sum, scan) => ({ read: sum.read + scan.read, unread: sum.unread + scan.unread }), { read: 0, unread: 0 });
    expect(scans.size).toBeGreaterThan(300);
    expect(totals.read).toBeGreaterThan(totals.unread * 2);
  });
});

describe("the scan itself", () => {
  const answer = (output: string, before = "") => `${before}\nfunction f(x) { return { output: ${output}, provenance: {} }; }`;
  it.each([
    ["a missing key", answer(`{ a: 1 }`), ["b"], 1, 0],
    ["a null key", answer(`{ a: 1, b: null }`), [], 1, 0],
    ["a key that is literally undefined", answer(`{ a: 1, b: undefined }`), ["b"], 1, 0],
    ["a spread it can follow", answer(`{ ...base, a: 1 }`, `const base = { b: 2 };`), [], 1, 0],
    ["a key present on one side of a conditional only", answer(`{ a: 1, ...(x ? { b: 2 } : {}) }`), ["b"], 1, 0],
    ["a spread it cannot follow", answer(`{ a: 1, ...lookup() }`), [], 0, 1],
    ["an object filled in later", answer(`out`, `const out = { a: 1 }; out.b = 2;`), [], 0, 1],
  ])("%s", (_name, source, missing, read, unread) => {
    expect(scanSource(source, ["a", "b.c"])).toMatchObject({ missing, read, unread });
  });

  it("names the line of each faulty answer", () => {
    expect(scanSource(answer(`{ a: 1 }`), ["a", "b"], "x.ts").where).toEqual(["x.ts:2: b"]);
  });
});

/** The second answers fixed on 2026-12-23, run for real: guaranteed fields present, and valid against the published schema. */
describe("second answers that used to leave fields out", () => {
  beforeEach(() => {
    __resetRobotsCacheForTests();
    dns.resolve4.mockResolvedValue(["93.184.216.34"]);
    dns.resolve6.mockResolvedValue([]);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  const fetchBy = (answer: (url: string) => Response | Promise<Response>) =>
    vi.stubGlobal("fetch", vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith("robots.txt") ? new Response("User-agent: *\nAllow: /") : answer(String(url))));
  const index = `<?xml version="1.0"?><sitemapindex><sitemap><loc>https://site.test/a.xml</loc></sitemap></sitemapindex>`;
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  const cases: Array<[string, string, Record<string, unknown>, Record<string, unknown>, ((url: string) => Response | Promise<Response>)?]> = [
    ["api-health-check", "endpoint unreachable", { url: "https://site.test/health" },
      { is_healthy: false, status_code: null, schema_valid: null, response_body: null, error: "fetch failed" },
      () => { throw new TypeError("fetch failed"); }],
    ["exchange-rate", "same currency twice", { from: "EUR", to: "EUR" }, { rate: 1, inverse_rate: 1, rate_source: "none (same currency)" }],
    ["cron-explain", "too few fields", { cron_expression: "* *" }, { is_valid: false, explanation: null, next_runs: [], field_breakdown: [] }],
    ["timezone-lookup", "unknown place", { query: "Nowhereville-Xyz" }, { found: false, timezone: null, utc_offset: null, is_dst: null }],
    ["bank-bic-lookup", "malformed BIC", { bic: "123" }, { valid: false, bank_name: null, country: null, is_head_office: null }],
    ["bank-bic-lookup", "unknown country in BIC", { bic: "ABCDZZ22" }, { valid: false, bank_name: null, country: null, is_head_office: null }],
    ["iban-to-bank", "unknown country", { iban: "ZZ001234" }, { valid_iban: false, country_name: null, bank_code: null }],
    ["iban-to-bank", "wrong length", { iban: "SE12" }, { valid_iban: false, country_name: "Sweden", bank_code: null }],
    ["barcode-lookup", "in neither database", { barcode: "00000000" }, { found: false, product_name: null, brand: null, nutrition: null },
      (url) => url.includes("upcitemdb") ? json({ code: "OK", items: [] }) : json({ status: 0 }, 404)],
    ["barcode-lookup", "found without nutrition data", { barcode: "00000000" }, { found: true, product_name: "Lamp", nutrition: null },
      (url) => url.includes("upcitemdb") ? json({ code: "OK", items: [{ title: "Lamp", brand: "Acme" }] }) : json({ status: 0 }, 404)],
    ["sitemap-parse", "an index of sitemaps", { url: "https://site.test/sitemap.xml" },
      { type: "sitemap_index", child_count: 1, total_urls: null, sample_urls: [], top_path_segments: [] },
      () => new Response(index)],
  ];
  it.each(cases)("%s: %s", async (slug, _name, input, expected, answer) => {
    fetchBy(answer ?? (() => { throw new Error("no network call expected"); }));
    const manifest = yaml.load(readFileSync(resolve(MANIFESTS_DIR, `${slug}.yaml`), "utf8")) as {
      output_schema: Record<string, unknown>; output_field_reliability: Record<string, string>;
    };
    const { output } = await withAcquisitionMethod("customer_directed_fetch", () => getDirectExecutor(slug)!(input));
    expect(output).toMatchObject(expected);
    expect(checkGuaranteedFieldsPresent(output, manifest.output_field_reliability)).toEqual({ passed: true });
    expect(exampleFailure(manifest.output_schema, output)).toBeUndefined();
  });
});
