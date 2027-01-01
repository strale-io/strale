/**
 * The credit a source asks for travels with the answer (vendor-terms.data.json says which ask).
 * strale.io/platforms tells platforms to keep it with what their customers see.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchMock, htmlMock, llmMock } = vi.hoisted(() => ({ safeFetchMock: vi.fn(), htmlMock: vi.fn(), llmMock: vi.fn() }));
vi.mock("../lib/safe-fetch.js", async (original) => ({ ...(await original<object>()), safeFetch: safeFetchMock }));
vi.mock("./lib/browserless-extract.js", async (original) => ({ ...(await original<object>()), fetchRenderedHtml: htmlMock }));
vi.mock("./lib/llm-extract.js", async (original) => ({ ...(await original<object>()), extractJsonWithLlm: llmMock }));

import { __resetEcbCacheForTests } from "../lib/fx/ecb.js";
import { getExecutor } from "./index.js";
import "./competitor-compare.js";
import "./country-tax-rates.js";
import "./cve-details.js";
import "./exchange-rate.js";
import { frenchCredit } from "./french-company-data.js";
import "./timezone-lookup.js";

const credit = async (slug: string, input: Record<string, unknown>) =>
  (await getExecutor(slug)!(input)).provenance as unknown as Record<string, unknown>;

beforeEach(() => vi.stubEnv("ANTHROPIC_API_KEY", "test-key"));
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("credits that travel with the answer", () => {
  it("country-tax-rates credits TEDB for the EU, the tax authority elsewhere, and claims no source it did not check", async () => {
    expect(await credit("country-tax-rates", { country_code: "SE" })).toMatchObject({ source: expect.stringContaining("Taxes in Europe Database"), license: "CC-BY-4.0" });
    expect(await credit("country-tax-rates", { country_code: "GB" })).toMatchObject({ source: "www.gov.uk", license: expect.stringContaining("Open Government Licence") });
    const norway = await credit("country-tax-rates", { country_code: "NO" });
    expect(norway.source).toBe("www.skatteetaten.no");
    expect(norway).not.toHaveProperty("license");
    expect(await credit("country-tax-rates", { country_code: "US" })).toMatchObject({ source: "strale-tax-table", source_note: expect.stringContaining("not checked") });
  });

  it("timezone-lookup credits OpenStreetMap when coordinates were looked up, and only then", async () => {
    expect(await credit("timezone-lookup", { query: "59.33, 18.07" })).toMatchObject({ attribution: expect.stringContaining("OpenStreetMap"), license: "ODbL-1.0" });
    expect(await credit("timezone-lookup", { query: "Stockholm" })).not.toHaveProperty("attribution");
  });

  it("cve-details shows the notice NVD asks for", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ vulnerabilities: [{ cve: { id: "CVE-2021-44228" } }] }))));
    expect((await credit("cve-details", { cve_id: "CVE-2021-44228" })).attribution).toBe("This product uses the NVD API but is not endorsed or certified by the NVD.");
  });

  it("competitor-compare names the two pages it read, on a cached answer too", async () => {
    htmlMock.mockResolvedValue("<html><body>About us</body></html>");
    llmMock.mockResolvedValue({ comparison: {} });
    const input = { domain1: "one.example.com", domain2: "two.example.com" };
    const fresh = await credit("competitor-compare", input);
    expect(fresh).toMatchObject({ source: "one.example.com; two.example.com", source_urls: [expect.stringContaining("one.example.com"), expect.stringContaining("two.example.com")] });
    expect(await credit("competitor-compare", input)).toEqual(fresh);
    expect(llmMock).toHaveBeenCalledTimes(1);
  });

  it("exchange-rate says the ECB's rates are free and which figures Strale worked out", async () => {
    __resetEcbCacheForTests();
    safeFetchMock.mockImplementation(async () => new Response('<Cube time="2026-11-06"><Cube currency="USD" rate="1.2"/></Cube>'));
    expect(await credit("exchange-rate", { from: "EUR", to: "USD" })).toMatchObject({
      attribution: expect.stringContaining("free of charge at ecb.europa.eu"), source_note: expect.stringContaining("calculated by Strale"),
    });
  });

  it("french-company-data gives the registers' dates and passes on an objection to marketing", () => {
    expect(frenchCredit({ date_mise_a_jour_insee: "2026-12-01T08:00:00", date_mise_a_jour_rne: null })).toMatchObject({
      attribution: "Insee, base Sirene, updated 2026-12-01; INPI, Registre national des entreprises.",
    });
    expect(frenchCredit({})).not.toHaveProperty("source_note");
    expect(frenchCredit({ opposition_diffusion_commerciale: true }).source_note).toContain("objected to the use of its register data for marketing");
  });
});
