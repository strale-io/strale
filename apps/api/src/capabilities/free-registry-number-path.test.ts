/**
 * The seven company registers classed free: each manifest fixture that gives a
 * registration number is answered inside a test run, by the register alone,
 * with no paid call. Free text, where a tool takes it, still needs the paid
 * name extraction, and the paid-call guard refuses it there. Registry replies
 * are stubbed.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as yaml from "js-yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getKnownAnswerFixtures, type Manifest } from "../lib/capability-manifest-types.js";
import { expectedFieldsToChecks, runKnownAnswerCheck } from "../lib/known-answer-checks.js";
import { isPaidCallBlockedMessage, runWithoutPaidCalls } from "../lib/paid-call-guard.js";
import { getExecutor, type CapabilityInput } from "./index.js";
import "./norwegian-company-data.js";
import "./finnish-company-data.js";
import "./french-company-data.js";
import "./uk-company-data.js";
import "./cz-company-data.js";
import "./estonian-company-data.js";
import "./us-company-data.js";

// The Estonian tool reads directors from our own table; an unreachable table
// is reported in its answer and does not fail the lookup.
vi.mock("../db/index.js", () => ({ getDb: () => { throw new Error("no database in this test"); } }));

/** Each tool, and the input field it takes free text in; null for a tool that takes none. */
const FREE_TEXT_FIELD = {
  "norwegian-company-data": "task", "finnish-company-data": "task", "french-company-data": "task",
  "uk-company-data": null, "cz-company-data": "company_name", "estonian-company-data": "task", "us-company-data": "company",
};
const SLUGS = Object.keys(FREE_TEXT_FIELD) as Array<keyof typeof FREE_TEXT_FIELD>;

const brreg = (n: string) => `https://data.brreg.no/enhetsregisteret/api/enheter/${n}`;
const PRH = "https://avoindata.prh.fi/opendata-ytj-api/v3/companies?businessId=0112038-9&totalResults=false&maxResults=1";
const ARES = "https://ares.gov.cz/ekonomicke-subjekty-v-be/rest/ekonomicke-subjekty";
const RIK = "https://ariregister.rik.ee/est/api/autocomplete?q=";
const CH = "https://api.company-information.service.gov.uk/company/00445790";
const DEAD_CZ_VR = { zaznamy: [{ primarniZaznam: true, statutarniOrgany: [{ typOrganu: "LIKVIDATOR", clenoveOrganu: [{}] }] }] };

/** Register replies by exact URL, cut to the fields the tools read. */
const REGISTERS: Record<string, unknown> = {
  [brreg("923609016")]: {
    organisasjonsnummer: "923609016", navn: "EQUINOR ASA", respons_klasse: "Enhet", konkurs: false,
    underAvvikling: false, underTvangsavviklingEllerTvangsopplosning: false,
    organisasjonsform: { kode: "ASA", beskrivelse: "Allmennaksjeselskap" },
    forretningsadresse: { adresse: ["Forusbeen 50"], postnummer: "4035", poststed: "STAVANGER", land: "Norge" },
  },
  [`${brreg("923609016")}/roller`]: { rollegrupper: [] },
  [brreg("994387057")]: { organisasjonsnummer: "994387057", respons_klasse: "SlettetEnhet", slettedato: "2026-10-15" },
  [`${brreg("994387057")}/roller`]: { rollegrupper: [] },
  [PRH]: {
    companies: [{
      businessId: { value: "0112038-9", registrationDate: "1978-03-15" },
      names: [{ type: "1", name: "Nokia Oyj" }], addresses: [], companyForms: [], companySituations: [], status: "2",
    }],
  },
  ["https://recherche-entreprises.api.gouv.fr/search?q=542051180&page=1&per_page=1"]: {
    results: [{
      siren: "542051180", nom_complet: "TOTALENERGIES SE", etat_administratif: "A", dirigeants: [],
      siege: { siret: "54205118000066", adresse: "2 PLACE JEAN MILLIER 92400 COURBEVOIE" },
    }],
  },
  [CH]: {
    company_name: "TESCO PLC", company_number: "00445790", company_status: "active", type: "plc",
    registered_office_address: { address_line_1: "Tesco House", locality: "Welwyn Garden City", postal_code: "AL7 1GA" },
  },
  [`${CH}/officers?items_per_page=100`]: { items: [], total_results: 0 },
  [`${ARES}/00177041`]: {
    ico: "00177041", obchodniJmeno: "Škoda Auto a.s.", sidlo: { textovaAdresa: "tř. Václava Klementa 869, Mladá Boleslav" },
    pravniForma: "121", dic: "CZ00177041", czNace2008: ["29100"], datumVzniku: "1990-11-20", datumAktualizace: "2026-12-01",
    primarniZdroj: "vr", seznamRegistraci: { stavZdrojeRos: "AKTIVNI", stavZdrojeVr: "AKTIVNI" },
  },
  [`${ARES}-vr/00177041`]: { zaznamy: [{ primarniZaznam: true, statutarniOrgany: [] }] },
  [`${ARES}/01485377`]: {
    ico: "01485377", obchodniJmeno: "TIKA stavby s.r.o. v likvidaci",
    seznamRegistraci: { stavZdrojeRos: "AKTIVNI", stavZdrojeVr: "AKTIVNI" },
  },
  [`${ARES}-vr/01485377`]: DEAD_CZ_VR,
  [`${RIK}17449106`]: { data: [{ reg_code: 17449106, name: "Bolt App Services AS", status: "R", legal_form: "1", legal_address: "Vana-Lõuna tn 15, Tallinn" }] },
  [`${RIK}16157985`]: { data: [{ reg_code: 16157985, name: "Likvideerimisel OÜ", status: "L", legal_form: "5", legal_address: "Mooni tee 5, Rae" }] },
  ["https://data.sec.gov/submissions/CIK0000320193.json"]: {
    cik: "0000320193", name: "Apple Inc.", entityType: "operating", tickers: ["AAPL"], exchanges: ["Nasdaq"],
    addresses: { business: {} }, filings: { recent: { form: [], filingDate: [], accessionNumber: [], primaryDocument: [] } },
  },
};

let requested: string[] = [];

beforeEach(() => {
  requested = [];
  // Both keys present: only the guard stands between a test run and the paid call.
  vi.stubEnv("ANTHROPIC_API_KEY", "test-only");
  vi.stubEnv("COMPANIES_HOUSE_API_KEY", "test-only");
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    requested.push(url);
    if (!(url in REGISTERS)) throw new Error(`unexpected request: ${url}`);
    return new Response(JSON.stringify(REGISTERS[url]), { headers: { "content-type": "application/json" } });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const inTestRun = (slug: string, input: Record<string, unknown>) =>
  runWithoutPaidCalls("internal_test", () => getExecutor(slug)!(input as CapabilityInput));

function numberFixtures(slug: string) {
  const file = resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`);
  return getKnownAnswerFixtures(yaml.load(readFileSync(file, "utf8")) as Manifest)
    .filter((f) => !("company_name" in f.input));
}

describe.each(SLUGS)("%s in a scheduled test", (slug) => {
  const fixtures = numberFixtures(slug);

  it("has a registration-number fixture", () => {
    expect(fixtures.length).toBeGreaterThan(0);
  });

  it.each(fixtures.map((f) => [JSON.stringify(f.input), f] as const))("answers %s from the register alone", async (_, fixture) => {
    const { output } = await inTestRun(slug, fixture.input);
    for (const check of expectedFieldsToChecks(fixture.expected_fields)) {
      expect(runKnownAnswerCheck(check, output as Record<string, unknown>), `${check.field} ${check.operator}`).toMatchObject({ passed: true });
    }
    expect(requested.length).toBeGreaterThan(0);
  });

  const freeText = FREE_TEXT_FIELD[slug];
  it.skipIf(!freeText)("is refused the paid name extraction on free text", async () => {
    const message = await inTestRun(slug, { [freeText!]: "please look up the company behind the big yellow signs" })
      .then(() => "answered", (err: Error) => err.message);
    expect(isPaidCallBlockedMessage(message), message).toBe(true);
    // The US tool first tries SEC's own free ticker list.
    expect(requested.filter((url) => !url.startsWith("https://www.sec.gov/"))).toEqual([]);
  });
});
