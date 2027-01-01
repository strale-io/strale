/**
 * Answers built from licensed data carry the notice the licence asks for.
 *
 * Each licence below was read on 2026-12-23 and asks whoever passes the data
 * on for a credit: Otvorena dozvola (Croatia), ODC-BY 1.0 (Greek GEMI),
 * CC BY 4.0 (European Commission), Licence Ouverte 2.0 (BODACC), OGL v3.0
 * (Food Standards Agency), the ESMA legal notice and the CPSC website policy.
 * hs-code-lookup has no data source at all: its answer comes from a model, so
 * it says so and tells the reader to check it.
 *
 * The notice sits in provenance, which the audit body stores whole. Offline:
 * every upstream is stubbed with made-up companies.
 */
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/anthropic-client.js", () => ({
  createAnthropicClient: () => ({
    messages: {
      create: async () => ({
        stop_reason: "end_turn",
        content: [{ type: "text", text: '{"query":"steel bolt","primary_hs_code":"7318.15","confidence":"high"}' }],
      }),
    },
  }),
}));

type Provenance = Record<string, string | undefined>;
const vasp = (name: string) => readFileSync(new URL(`./__fixtures__/vasp/${name}`, import.meta.url), "utf8");

/** The recall search refuses anything but the whole register, so it gets the one saved on 2026-12-23, in the parts it asks for. */
const REGISTER = JSON.parse(brotliDecompressSync(readFileSync(new URL("./__fixtures__/cpsc-register-2026-12-23.json.br", import.meta.url))).toString()) as Array<{ RecallDate: string }>;
const recallsAskedFor = (url: string) => {
  const { RecallDateStart: from = "", RecallDateEnd: to = "9999" } = Object.fromEntries(new URL(url).searchParams);
  return REGISTER.filter(({ RecallDate }) => RecallDate.slice(0, 10) >= from && RecallDate.slice(0, 10) <= to);
};

/** Answers by the first key the URL contains; an unlisted URL is a test error. */
function stubFetch(routes: Record<string, unknown>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: unknown) => {
      const url = String(input);
      const key = Object.keys(routes).find((k) => url.includes(k));
      if (!key) throw new Error(`not routed: ${url}`);
      const route = routes[key];
      const body = typeof route === "function" ? route(url) : route;
      return typeof body === "string"
        ? new Response(body, { headers: { "last-modified": new Date().toUTCString() } })
        : Response.json(body);
    }),
  );
}

async function provenanceOf(slug: string, input: Record<string, unknown>): Promise<Provenance> {
  vi.resetModules();
  const index = await import("./index.js");
  const module = `./${slug}.js`;
  await import(module);
  const run = index.getDirectExecutor(slug);
  if (!run) throw new Error(`${slug} is not registered`);
  return (await run(input)).provenance as unknown as Provenance;
}

beforeEach(() => {
  vi.stubEnv("GEMI_API_KEY", "test");
  vi.stubEnv("SUDREG_CLIENT_ID", "test");
  vi.stubEnv("SUDREG_CLIENT_SECRET", "test");
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const BODACC_NOTICE = {
  id: "A1",
  dateparution: "2026-12-01",
  familleavis: "collective",
  commercant: "EXEMPLE SARL",
  registre: ["123456789"],
};
const CASES: Array<{
  slug: string;
  input: Record<string, unknown>;
  routes: Record<string, unknown>;
  /** The day the saved data was read, for a source that must be recent. */
  today?: string;
  source: string;
  license: string;
  licenseUrl: string;
  credit: string[];
}> = [
  {
    slug: "croatian-company-data",
    input: { oib: "12345678903" },
    routes: {
      "/oauth/token": { access_token: "t", expires_in: 3600 },
      "/detalji_subjekta": { oib: 12345678903, mbs: 80000000, status: 1, tvrtka: { ime: "PRIMJER d.o.o." } },
    },
    source: "sudreg-data.gov.hr (Sudski registar — Croatian Court Register)",
    license: "Otvorena dozvola (Croatian Open Licence)",
    licenseUrl: "https://data.gov.hr/otvorena-dozvola",
    credit: ["Sudski registar", "Sadrži informacije tijela javne vlasti u skladu s Otvorenom dozvolom"],
  },
  {
    slug: "greek-company-data",
    input: { gemi_number: "123456789000" },
    routes: { "/companies/123456789000": { arGemi: "123456789000", coNameEl: "ΠΑΡΑΔΕΙΓΜΑ ΑΕ", status: { descr: "Ενεργή" } } },
    source: "opendata-api.businessportal.gr",
    license: "ODC-BY-1.0",
    licenseUrl: "https://opendatacommons.org/licenses/by/1-0/",
    credit: ["GEMI", "which is made available under the ODC Attribution License"],
  },
  {
    slug: "fr-bodacc-lookup",
    input: { siren: "123456789" },
    routes: { "bodacc-datadila.opendatasoft.com": { total_count: 1, results: [BODACC_NOTICE] } },
    source: "bodacc-datadila.opendatasoft.com",
    license: "Licence Ouverte 2.0",
    licenseUrl: "https://github.com/etalab/licence-ouverte/blob/master/LO.md",
    credit: ["bodacc.fr / DILA"],
  },
  {
    slug: "french-insolvency-check",
    input: { siren: "123456789" },
    routes: { "bodacc-datadila.opendatasoft.com": { total_count: 1, results: [BODACC_NOTICE] } },
    source: "bodacc.fr",
    license: "Licence Ouverte 2.0",
    licenseUrl: "https://github.com/etalab/licence-ouverte/blob/master/LO.md",
    credit: ["bodacc.fr / DILA"],
  },
  {
    slug: "food-safety-rating-uk",
    input: { name: "Example Cafe" },
    routes: { "api.ratings.food.gov.uk": { establishments: [{ FHRSID: 1, BusinessName: "Example Cafe", RatingValue: "5" }], meta: {} } },
    source: "api.ratings.food.gov.uk",
    license: "OGL-UK-3.0",
    licenseUrl: "https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
    credit: ["Contains public sector information licensed under the Open Government Licence v3.0.", "Food Standards Agency"],
  },
  {
    slug: "us-product-recall-search",
    input: { query: "hoverboard" },
    routes: { "saferproducts.gov": recallsAskedFor },
    today: "2026-12-24T08:00:00Z",
    source: "saferproducts.gov",
    license: "Public information; recall notices may be freely copied and distributed (CPSC website policy)",
    licenseUrl: "https://www.cpsc.gov/About-CPSC/Policies-Statements-and-Directives/Privacy-Policy",
    credit: ["U.S. Consumer Product Safety Commission", "does not endorse"],
  },
  {
    slug: "vat-rate-lookup",
    input: { country_code: "SE" },
    routes: {},
    source: "strale-vat-rate-table",
    license: "CC-BY-4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    credit: ["European Commission", "TEDB", "changed by Strale"],
  },
  ...(["vasp-verify", "vasp-non-compliant-check"] as const).map((slug) => ({
    slug,
    input: { entity_name: "Example Exchange" },
    routes: { "NCASP.csv": vasp("NCASP.sample.csv"), "CASPS.csv": vasp("CASPS.sample.csv") },
    source: slug === "vasp-verify" ? "esma.europa.eu (MiCA CASP register)" : "esma.europa.eu (MiCA non-compliant register)",
    license: "Reproduction authorised with the source acknowledged (ESMA legal notice)",
    licenseUrl: "https://www.esma.europa.eu/legal-notice",
    credit: ["drafted using material downloaded from ESMA's website", "free of charge", "ESMA does not endorse this publication"],
  })),
];

describe("licence notices in provenance", () => {
  it.each(CASES.map((c) => [c.slug, c] as const))("%s credits its source and names the licence", async (_slug, c) => {
    if (c.today) vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(c.today) });
    stubFetch(c.routes);
    const p = await provenanceOf(c.slug, c.input);
    expect(p.source).toBe(c.source);
    expect(p.license).toBe(c.license);
    expect(p.license_url).toBe(c.licenseUrl);
    expect(p.source_url).toMatch(/^https:\/\//);
    for (const text of c.credit) expect(p.attribution).toContain(text);
  }, 60_000);

  it.each(["vat-rate-lookup", "country-tax-rates"])("%s claims the Commission's licence only for EU member states", async (slug) => {
    for (const [code, name] of [["GB", "GOV.UK"], ["NO", "Skatteetaten"], ["CH", "Swiss"], ["IS", "Skatturinn"]] as const) {
      const p = await provenanceOf(slug, { country_code: code });
      expect(p.attribution, code).toContain(name);
      expect(p.attribution, code).not.toContain("European Commission");
      expect(p.upstream_vendor, code).toContain(name);
      if (code !== "GB") {
        expect(p.license, code).toBeUndefined();
        expect(p.license_url, code).toBeUndefined();
      }
    }
    // The UK rates were taken from GOV.UK, which states its own licence on the page.
    const gb = await provenanceOf(slug, { country_code: "GB" });
    expect(gb.source_url).toBe("https://www.gov.uk/vat-rates");
    expect(gb.license).toBe("Open Government Licence v3.0");
    expect(gb.license_url).toBe("https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/");
  });

  it("country-tax-rates names no licence for a country no official source was checked for", async () => {
    const p = await provenanceOf("country-tax-rates", { country_code: "US" });
    expect(p.license).toBeUndefined();
    expect(p.attribution).toBeUndefined();
  });

  it("vat-rate-lookup dates its table with the table's own date", async () => {
    const p = await provenanceOf("vat-rate-lookup", { country_code: "SE" });
    const { VAT_RATES_AS_OF } = await import("./vat-rate-lookup.js");
    expect(p.source_note).toContain(VAT_RATES_AS_OF);
  });

  it("hs-code-lookup says the code is AI-generated and must be checked before use", async () => {
    const p = await provenanceOf("hs-code-lookup", { product: "steel bolt" });
    expect(p.source).toBe("llm-classification");
    expect(p.source_note).toMatch(/AI-generated/);
    expect(p.source_note).toMatch(/check .* before use/);
  });
});
