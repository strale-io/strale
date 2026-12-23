/**
 * us-medical-device-check against recorded openFDA replies (no network).
 *
 * The fixture was recorded on 2026-12-23. It keeps the US agent, official
 * correspondent and contact fields openFDA really sends, with invented values,
 * so the personal-data test proves the mapping drops them.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect, afterEach, vi } from "vitest";
import "./us-medical-device-check.js";
import { getExecutor } from "./index.js";
import {
  ATTRIBUTION,
  NOT_APPROVAL,
  clearanceSearch,
  companyPhrase,
  listingSearch,
  mapListing,
  normalizeKNumber,
  readQuery,
} from "./us-medical-device-check.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

const live = JSON.parse(
  readFileSync(new URL("./__fixtures__/us-medical-device-check.live.json", import.meta.url), "utf8"),
) as Record<"clearances" | "listings" | "not_found", any>;

type Reply = { status?: number; body?: unknown; text?: string } | Error;
const calls: URL[] = [];

function serve(clearances: Reply, listings: Reply) {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    calls.push(url);
    const reply = url.pathname.endsWith("/510k.json") ? clearances : listings;
    if (reply instanceof Error) throw reply;
    return new Response(reply.text ?? JSON.stringify(reply.body), { status: reply.status ?? 200 });
  });
}
const NONE: Reply = { status: 404, body: live.not_found };

async function run(input: Record<string, unknown>) {
  return (await getExecutor("us-medical-device-check")!(input)) as { output: Record<string, any>; provenance: Record<string, any> };
}

afterEach(() => {
  vi.unstubAllGlobals();
  calls.length = 0;
});

describe("us-medical-device-check", () => {
  it("[success] returns the clearances and listings for a company and device, and says neither is approval", async () => {
    serve({ body: live.clearances }, { body: live.listings });
    const { output, provenance } = await run({ company_name: "Dexcom, Inc.", device_name: "Stelo", limit: 3 });
    expect(output.result).toBe("found");
    expect(output.clearances_total).toBe(live.clearances.meta.results.total);
    expect(output.listings_total).toBe(live.listings.meta.results.total);
    expect(output.clearances[0]).toEqual({
      k_number: "K262472",
      route: "510(k)",
      device_name: "Stelo Glucose Biosensor System",
      applicant: "Dexcom, Inc.",
      decision: "Substantially Equivalent",
      decision_code: "SESE",
      decision_date: "2026-08-11",
      date_received: "2026-07-17",
      product_code: "SBH",
      device_type: "Integrated Continuous Glucose Monitor For Non-Intensive Glucose Management, Over-The-Counter",
      device_class: "2",
      regulation_number: "862.1355",
      medical_specialty: "Clinical Chemistry",
    });
    expect(output.listings[0]).toMatchObject({
      establishment: "Dexcom (Malaysia) Sdn. Bhd.",
      owner_operator: "DEXCOM, INC.",
      registration_status: "active",
      trade_names: ["Stelo"],
      marketing_submissions_cited: ["K261359"],
    });
    expect(output.data_as_of).toEqual({ clearances: "2026-12-14", registration_and_listing: "2026-12-14" });
    expect(output.not_fda_approval).toBe(NOT_APPROVAL);
    expect(NOT_APPROVAL).toMatch(/registration and device listing are not FDA approval/);
    expect(output.attribution).toBe(ATTRIBUTION);
    expect(provenance.source).toContain("openFDA");
  });

  it("sends one request to each dataset, at the fixed host, with the caller's words inside quoted phrases", async () => {
    serve({ body: live.clearances }, { body: live.listings });
    await run({ company_name: 'Dexcom" OR applicant:"x', device_name: "Stelo", limit: 3 });
    expect(calls).toHaveLength(2);
    for (const u of calls) {
      expect(u.origin).toBe("https://api.fda.gov");
      expect(u.searchParams.get("limit")).toBe("3");
    }
    const search = calls.find((u) => u.pathname.endsWith("510k.json"))!.searchParams.get("search");
    expect(search).toBe('(applicant:"Dexcom OR applicant x") AND (device_name:"Stelo" OR openfda.device_name:"Stelo")');
  });

  it("never returns the contact person, US agent, official correspondent, fax, or any part of an address", async () => {
    serve({ body: live.clearances }, { body: live.listings });
    const text = JSON.stringify((await run({ company_name: "Dexcom", device_name: "Stelo" })).output);
    const raw = JSON.stringify(live);
    for (const secret of ["Contact Person", "Agent Person", "Correspondent", "agent@example.com", "0100200", "6340 Sequence", "Persiaran", "Bandar Cassia", "San Diego", "Mesa"]) {
      expect(raw).toContain(secret);
      expect(text).not.toContain(secret);
    }
    const { output } = await run({ company_name: "Dexcom", device_name: "Stelo" });
    for (const row of [...output.clearances, ...output.listings]) {
      expect(Object.keys(row).filter((k) => /city|state$|country|address|postal|zip/.test(k))).toEqual([]);
    }
  });

  it("[not-found] openFDA's NOT_FOUND reply is an answer: nothing on record", async () => {
    serve(NONE, NONE);
    const { output } = await run({ company_name: "Zzqxv Nonexistent Devices" });
    expect(output).toMatchObject({
      result: "not_found",
      clearances_total: 0,
      listings_total: 0,
      clearances: [],
      listings: [],
      data_as_of: { clearances: null, registration_and_listing: null },
    });
    expect(output.summary).toMatch(/premarket approval, which is not searched here/);
    expect(output.not_fda_approval).toBe(NOT_APPROVAL);
  });

  it("explains a cleared 510(k) number that no listing cites", async () => {
    serve({ body: live.clearances }, NONE);
    const { output } = await run({ k_number: "K262472" });
    expect(output.result).toBe("found");
    expect(output.listings_total).toBe(0);
    expect(output.summary).toMatch(/can have no listing under this number/);
  });

  const failures: [string, Reply, string][] = [
    ["HTTP 503", { status: 503, body: {} }, "HTTP 503"],
    ["a timeout", Object.assign(new Error("timed out"), { name: "TimeoutError" }), "timeout"],
    ["a refused connection", Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } }), "ECONNREFUSED"],
    ["a 404 that is not NOT_FOUND", { status: 404, text: "<html>gone</html>" }, "HTTP 404"],
    ["a 200 without a result list", { body: { meta: {} } }, "unparseable"],
    ["the used-up shared allowance (429)", { status: 429, body: { error: { code: "OVER_RATE_LIMIT" } } }, "HTTP 429"],
  ];
  it.each(failures)("[upstream-failure] %s on either dataset fails the call and never reads as nothing found", async (_name, reply, code) => {
    for (const legs of [[reply, { body: live.listings }], [{ body: live.clearances }, reply]] as [Reply, Reply][]) {
      serve(...legs);
      const err = await run({ company_name: "Dexcom" }).then(() => null, (e: unknown) => e);
      expect(err).toBeInstanceOf(UpstreamUnavailableError);
      expect((err as UpstreamUnavailableError).code).toBe(code);
      expect(outcomeFromError(err).fault).toBe("provider");
    }
  });

  it("refuses bad input before any request", async () => {
    serve(NONE, NONE);
    await expect(run({})).rejects.toThrow(/Provide 'company_name'/);
    await expect(run({ company_name: "." })).rejects.toThrow(/at least 2/);
    await expect(run({ k_number: "12345" })).rejects.toThrow(/510\(k\) number such as/);
    await expect(run({ k_number: "P160007" })).rejects.toThrow(/premarket approval/);
    await expect(run({ product_code: "SB" })).rejects.toThrow(/three-letter/);
    expect(calls).toHaveLength(0);
  });

  it("searches both plain spellings of an accented name, because openFDA refuses accents and its records use either", async () => {
    // Checked live 2026-12-23: Draeger 109 and Drager 0 registrations; Molnlycke 109 and Moelnlycke 0.
    for (const name of ["Dräger GmbH", "Dra\u0308ger GmbH"]) {
      calls.length = 0;
      serve({ body: live.clearances }, { body: live.listings });
      expect((await run({ company_name: name })).output.result).toBe("found");
      const searches = calls.map((u) => u.searchParams.get("search")!);
      expect(searches).toHaveLength(2);
      for (const s of searches) {
        expect(s).toMatch(/^[ -~]+$/);
        expect(s).toContain('"Drager"');
        expect(s).toContain('"Draeger"');
      }
    }
    expect(clearanceSearch(readQuery({ company_name: "Mölnlycke" }))).toBe('(applicant:"Molnlycke" OR applicant:"Moelnlycke")');
    expect(clearanceSearch(readQuery({ company_name: "Łódź Ørsted Weiß" }))).toBe('(applicant:"Lodz Orsted Weiss" OR applicant:"Lodz Oersted Weiss")');
    expect(clearanceSearch(readQuery({ company_name: "Cardioméd™" }))).toBe('(applicant:"Cardiomed")');
  });

  it.each(["日本光電", "Медтроник", "Nihon 光電"])("refuses %s, which openFDA cannot search, as the caller's input and before any request", async (name) => {
    serve(NONE, NONE);
    for (const input of [{ company_name: name }, { device_name: name }]) {
      const err = await run(input).then(() => null, (e: unknown) => e);
      expect(String(err)).toMatch(/must be in Latin letters/);
      expect(err).not.toBeInstanceOf(UpstreamUnavailableError);
      expect(outcomeFromError(err)).toMatchObject({ fault: "caller" });
    }
    expect(calls).toHaveLength(0);
  });

  it("drops the legal form from a company name, and keeps names that are only that", () => {
    expect(companyPhrase("Dexcom Inc.")).toBe("Dexcom");
    expect(companyPhrase("Becton Dickinson and Company")).toBe("Becton Dickinson");
    expect(companyPhrase("Beispiel Medizintechnik GmbH & Co. KG")).toBe("Beispiel Medizintechnik");
    expect(companyPhrase("Medtronic")).toBe("Medtronic");
    expect(companyPhrase("Cochlear Limited")).toBe("Cochlear");
    expect(companyPhrase("3M Company")).toBe("3M");
  });

  it("reads 510(k) and De Novo numbers, and builds both searches from every field given", () => {
    expect(normalizeKNumber(" k 262472 ")).toBe("K262472");
    expect(normalizeKNumber("510(k) K262472")).toBe("K262472");
    expect(normalizeKNumber("DEN160014")).toBe("DEN160014");
    const q = readQuery({ k_number: "K262472", product_code: "sbh" });
    expect(clearanceSearch(q)).toBe('(k_number:"K262472") AND (product_code:"SBH")');
    expect(listingSearch(q)).toBe('(k_number:"K262472") AND (products.product_code:"SBH")');
  });

  it("caps long lists with the matching trade name and product first", () => {
    const row = {
      proprietary_name: [...Array.from({ length: 30 }, (_, i) => `Other ${i}`), "Stelo"],
      products: [...Array.from({ length: 15 }, () => ({ product_code: "AAA" })), { product_code: "SBH" }],
      registration: { status_code: "5" },
      pma_number: "P160007",
    };
    const m = mapListing(row, readQuery({ device_name: "stelo", product_code: "SBH" }));
    expect(m.trade_names).toHaveLength(10);
    expect(m.trade_names[0]).toBe("Stelo");
    expect(m.trade_names_total).toBe(31);
    expect(m.products[0].product_code).toBe("SBH");
    expect(m.products_total).toBe(16);
    expect(m.registration_status).toBe("active, awaiting a registration number");
    expect(m.marketing_submissions_cited).toEqual(["P160007"]);
  });
});
