/**
 * A company in bankruptcy or liquidation stays registered until it is removed.
 * The Danish, Swedish, Polish and Austrian tools received the proceeding from
 * the register and still answered "active", so a KYB narrative passed it.
 *
 * Every case runs the real tool on the source's documented payload shape. The
 * companies, case numbers and dates are made up, except NIKI (public Firmenbuch
 * fixture) and ORLEN (public KRS fixture). The Austrian cases use the OMV fixture
 * under a made-up name.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDirectExecutor } from "./index.js";
import { withIdentifier } from "../test-helpers/register-answers.js";
import "./danish-company-data.js";
import "./swedish-company-data.js";
import "./polish-company-data.js";
import "./austrian-company-data.js";
import "./risk-narrative-generate.js";
import {
  austrianLegalSituation, danishLegalSituation, polishLegalSituation, statusFromSituation, swedishLegalSituation,
  type LegalSituationCategory,
} from "./lib/registry-legal-situation.js";

const { messageCreate } = vi.hoisted(() => ({ messageCreate: vi.fn(async () => { throw new Error("no network in tests"); }) }));
vi.mock("@anthropic-ai/sdk", () => ({ default: class { messages = { create: messageCreate }; } }));
beforeEach(() => {
  vi.stubEnv("BOLAGSVERKET_CLIENT_ID", "test");
  vi.stubEnv("BOLAGSVERKET_CLIENT_SECRET", "test");
  vi.stubEnv("JUSTIZONLINE_API_KEY", "test");
  vi.stubEnv("ANTHROPIC_API_KEY", "test");
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

type Output = Record<string, any>;
const run = async (slug: string, input: Record<string, unknown>) => (await getDirectExecutor(slug)!(input)).output as Output;
const answers = (body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(body)));
const file = (name: string) => readFileSync(new URL(`./__fixtures__/${name}`, import.meta.url), "utf8");

// ── Denmark ──
const danish = (over: Record<string, unknown> = {}) => {
  answers({
    vat: 99999999, name: "Eksempel Test ApS", address: "Testvej 1", zipcode: "2100", city: "København Ø",
    startdate: "01/01 - 2010", enddate: null, companydesc: "Anpartsselskab",
    creditstartdate: null, creditbankrupt: false, creditstatus: null, ...over,
  });
  return run("danish-company-data", { cvr_number: "99999999" });
};

// ── Sweden ──
const swedish = (procedures: unknown, over: Record<string, unknown> = {}) => {
  vi.stubGlobal("fetch", vi.fn(async (url: unknown) => Response.json(String(url).includes("/token")
    ? { access_token: "test", expires_in: 3600 }
    : { organisationer: [{
        organisationsidentitet: { identitetsbeteckning: "5560000001" },
        organisationsnamn: { organisationsnamnLista: [{ namn: "Exempel Test AB", organisationsnamntyp: { kod: "FORETAGSNAMN" } }] },
        verksamOrganisation: { kod: "JA" },
        pagaendeAvvecklingsEllerOmstruktureringsforfarande: procedures, ...over,
      }] })));
  return run("swedish-company-data", { org_number: "556000-0001" });
};
const procedure = (kod: string | undefined, klartext: string | null) => ({
  dataproducent: "Bolagsverket", fel: null,
  pagaendeAvvecklingsEllerOmstruktureringsforfarandeLista: [{ kod, klartext, fromDatum: "2026-10-01" }],
});

// ── Poland: element and field names as in the live extracts ──
const RESTRUCTURING = "postepowanieRestrukturyzacyjneNaprawczePrzymusowaRestrukturyzacjaUporzadkowanaLikwidacja";
const RESTRUCTURING_OPENED = "otwarciePostepowaniaRestrukturyzacyjnegoNaprawczegoPrzymusowejRestrukturyzacjiUporzadkowanejLikwidacji";
const RESTRUCTURING_CLOSED = "zakonczeniePostepowaniaRestrukturyzacyjnegoNaprawczegoPrzymusowejRestrukturyzacjiUporzadkowanejLikwidacji";
const NO_DISSOLUTION = { rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [] } };
const bankruptcyOpened = { informacjaOOgloszeniuUpadlosci: [{ organWydajacy: "SĄD REJONOWY", sposobProwadzeniaPostepowania: "UPADŁOŚĆ", nrWpisuWprow: "10" }] };
const registered = [{ numerWpisu: 1, opis: "REJESTRACJA W KRAJOWYM REJESTRZE SĄDOWYM", dataWpisu: "02.01.2010" }];
const removed = [...registered, { numerWpisu: 20, opis: "WYKREŚLENIE Z KRAJOWEGO REJESTRU SĄDOWEGO", dataWpisu: "02.01.2026" }];
const polish = (section6: unknown, wpis: unknown = registered, section4?: unknown, nazwa?: string) => {
  const dzial1 = nazwa ? { danePodmiotu: { nazwa: [{ nazwa, nrWpisuWprow: "1" }] } } : {};
  answers({ odpis: { naglowekP: { numerKRS: "0009999999", wpis }, dane: { dzial1, dzial4: section4, dzial6: section6 } } });
  return run("polish-company-data", { krs_number: "0009999999" });
};

// ── Austria ──
const austrianXml = (xml: string) => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(xml)));
  return run("austrian-company-data", { registration_number: "FN 93363 z" });
};
const entry = (text: string, date = "2026-10-01", reference = "1 S 1/26a") =>
  `<ns6:RECHTSTATSACHE ns6:UNR="001"><ns6:RTS_DKZ50 ns6:AUFRECHT="true" ns6:VNR="099"><ns6:CODE>0930</ns6:CODE>` +
  `<ns6:DATUM_VOM>${date}</ns6:DATUM_VOM><ns6:ZEICHEN>${reference}</ns6:ZEICHEN><ns6:TEXT>${text}</ns6:TEXT></ns6:RTS_DKZ50></ns6:RECHTSTATSACHE>`;
const austrian = (...entries: string[]) => austrianNamed("Muster AG", ...entries);
/** A court's entry as the register sends it (FN 230533 w): the decision, the court and the content, each in its own TEXT. */
const ruling = (text: string, date = "2026-10-01", reference = "1 S 1/26a") =>
  entry(`Beschluss des Gerichtes  vom ${date.split("-").reverse().join(".")} ${reference}</ns6:TEXT><ns6:TEXT>Landesgericht Korneuburg</ns6:TEXT><ns6:TEXT>${text}`, date, reference);
const austrianNamed = (name: string, ...entries: string[]) =>
  austrianXml(file("at-firmenbuch-auszug-omv.xml").replace(/(<ns6:FI_DKZ02[^>]*><ns6:BEZEICHNUNG>)[^<]*/, `$1${name}`).replace("</ns6:FIRMA>", `${entries.join("")}</ns6:FIRMA>`));

const narrate = (slug: string, company: Output, context = "kyb") =>
  run("risk-narrative-generate", { context, check_results: { [slug]: company, "vat-validate": { valid: true } } });

type Case = [name: string, lookup: () => Promise<Output>, status: string, category: string];

describe("danish-company-data", () => {
  it.each<Case>([
    ["bankrupt flag", () => danish({ creditbankrupt: true, creditstatus: 3 }), "bankrupt", "bankruptcy"],
    ["bankrupt status code only", () => danish({ creditbankrupt: null, creditstatus: "3" }), "bankrupt", "bankruptcy"],
    ["voluntary liquidation by registered name", () => danish({ name: "Eksempel Test ApS i frivillig likvidation" }), "liquidation", "liquidation"],
    ["double spaces in the ending", () => danish({ name: "Eksempel Test ApS  under  konkurs", creditbankrupt: null }), "bankrupt", "bankruptcy"],
    ["compulsory dissolution without the Danish letter", () => danish({ name: "Eksempel Test ApS under tvangsoplosning" }), "liquidation", "liquidation"],
    ["a comma after the ending", () => danish({ name: "Eksempel Test ApS i likvidation," }), "liquidation", "liquidation"],
    ["a closing quote after the ending", () => danish({ name: "\"Eksempel Test ApS i likvidation\"" }), "liquidation", "liquidation"],
    ["in liquidation by registered name", () => danish({ name: "Eksempel Test ApS i likvidation" }), "liquidation", "liquidation"],
    ["compulsory dissolution by registered name", () => danish({ name: "Eksempel Test ApS under tvangsopløsning" }), "liquidation", "liquidation"],
    ["reconstruction by registered name", () => danish({ name: "EKSEMPEL TEST A/S UNDER REKONSTRUKTIONSBEHANDLING" }), "restructuring", "reorganisation"],
    ...([
      ["i likvidation ApS", "liquidation", "liquidation"], ["i likvidation A/S", "liquidation", "liquidation"], ["(under konkurs) ApS", "bankrupt", "bankruptcy"],
      ["ApS - under konkursbehandling -", "bankrupt", "bankruptcy"], ["ApS under konkursbehandling", "bankrupt", "bankruptcy"], ["ApS under likvidation", "liquidation", "liquidation"],
      ["ApS [i likvidation]", "liquidation", "liquidation"], ["ApS »under tvangsopløsning«", "liquidation", "liquidation"], ["ApS – under rekonstruktion –", "restructuring", "reorganisation"],
      ["under tvangsopløsning Anpartsselskab", "liquidation", "liquidation"],
    ] as const).map(([ending, status, category]): Case => [`the name "Eksempel Test ${ending}"`, () => danish({ name: `Eksempel Test ${ending}`, creditbankrupt: status === "bankrupt" ? null : false }), status, category]),
    ["healthy", () => danish(), "active", "normal"],
    ["ended: decree lifted", () => danish({ creditstatus: 2 }), "active", "normal"],
    ["a decree, not a bankruptcy", () => danish({ creditstatus: 1 }), "unknown", "other"],
    ["an unlisted status code", () => danish({ creditstatus: 9 }), "unknown", "other"],
    ["fields that contradict each other", () => danish({ creditbankrupt: false, creditstatus: 3 }), "unknown", "other"],
    ["an empty bankruptcy field", () => danish({ creditbankrupt: null }), "unknown", "unknown"],
    ["closed", () => danish({ enddate: "01/10 - 2026" }), "ceased", "ceased"],
    ["closed by bankruptcy", () => danish({ enddate: "01/10 - 2026", creditbankrupt: true, creditstatus: 3 }), "ceased", "bankruptcy"],
  ])("%s", async (_name, lookup, status, category) => {
    expect(await lookup()).toMatchObject({ status, legal_situation_category: category });
  });

  it("does not read a word inside a name as a proceeding", async () => {
    expect((await danish({ name: "Konkurs og Likvidation Rådgivning ApS" })).status).toBe("active");
    expect((await danish({ name: "Hjælp i likvidation og konkurs ApS" })).status).toBe("active");
  });

  it("keeps the registration visible beside the proceeding", async () => {
    expect(await danish({ creditbankrupt: true, creditstatus: 3 })).toMatchObject({
      registration_status: "active", legal_situation_code: "3", legal_situation_description: "bankruptcy",
    });
  });
});

describe("swedish-company-data", () => {
  it.each<Case>([
    ["bankrupt", () => swedish(procedure("KK", "Konkurs")), "bankrupt", "bankruptcy"],
    ["bankrupt by text only", () => swedish(procedure(undefined, "Konkurs inledd")), "bankrupt", "bankruptcy"],
    ["in liquidation", () => swedish(procedure("LI", "Likvidation")), "liquidation", "liquidation"],
    ["reorganisation", () => swedish(procedure("FR", "Företagsrekonstruktion")), "restructuring", "reorganisation"],
    ["healthy, no block", () => swedish(null), "active", "normal"],
    ["healthy, empty list", () => swedish({ fel: null, pagaendeAvvecklingsEllerOmstruktureringsforfarandeLista: [] }), "active", "normal"],
    ["an ended procedure", () => swedish(procedure("XX", "Konkurs avslutad")), "unknown", "other"],
    ["a petition", () => swedish(procedure("XX", "Ansökan om konkurs")), "unknown", "other"],
    ["a merger", () => swedish(procedure("FU", "Fusion")), "unknown", "other"],
    ["an entry with no code or text", () => swedish(procedure(undefined, null)), "unknown", "other"],
    ["a list Bolagsverket could not load", () => swedish({ fel: { typ: "OTILLGANGLIG" }, pagaendeAvvecklingsEllerOmstruktureringsforfarandeLista: null }), "unknown", "unknown"],
    ["deregistered", () => swedish(null, { avregistreradOrganisation: { avregistreringsdatum: "2026-10-01" } }), "deregistered", "ceased"],
    ["not operating and bankrupt", () => swedish(procedure("KK", "Konkurs"), { verksamOrganisation: { kod: "NEJ" } }), "deregistered", "bankruptcy"],
  ])("%s", async (_name, lookup, status, category) => {
    expect(await lookup()).toMatchObject({
      status, legal_situation_category: category, is_active: status === "active" ? true : status === "unknown" ? null : false,
    });
  });

  it("reads the key as Bolagsverket's own example misspells it", async () => {
    const output = await swedish(undefined, {
      pagandeAvvecklingsEllerOmstruktureringsforfarande: { pagandeAvvecklingsEllerOmstruktureringsforfarandeLista: [{ kod: "KK", klartext: "Konkurs" }] },
    });
    expect(output.status).toBe("bankrupt");
    expect(output.ongoing_procedures).toHaveLength(1);
  });

  it("reports the most serious of several procedures", async () => {
    const both = procedure("LI", "Likvidation");
    both.pagaendeAvvecklingsEllerOmstruktureringsforfarandeLista.push({ kod: "KK", klartext: "Konkurs", fromDatum: "2026-11-01" });
    expect(await swedish(both)).toMatchObject({ status: "bankrupt", legal_situation: "Konkurs", legal_situation_code: "KK" });
  });
});

describe("polish-company-data", () => {
  const restructuring = (kind: string, ...more: unknown[]) => ({
    ...NO_DISSOLUTION,
    [RESTRUCTURING]: [{ [RESTRUCTURING_OPENED]: [{ rodzajPostepowania: kind, nrWpisuWprow: "10" }] }, ...more],
  });
  const bankruptcyEnded = (how: string) => ({ opisSposobuZakonczeniaPostepowania: how, dataZakonczeniaPostepowania: "02.12.2026", nrWpisuWprow: "12" });
  it.each<Case>([
    ["bankrupt", () => polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [bankruptcyOpened] }), "bankrupt", "bankruptcy"],
    ["in liquidation", () => polish({
      rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "ROZWIĄZANIE", nrWpisuWprow: "9" }] },
      likwidacja: [{ otwarcieLikwidacji: [{ dataOtwarciaLikwidacji: "01.10.2026", nrWpisuWprow: "10" }] }],
    }), "liquidation", "liquidation"],
    ["dissolved, no liquidation entry", () => polish({
      rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "ROZWIĄZANIE", nrWpisuWprow: "9" }] },
    }), "dissolved", "dissolution"],
    ["in restructuring", () => polish(restructuring("POSTĘPOWANIE SANACYJNE")), "restructuring", "reorganisation"],
    ["orderly liquidation", () => polish(restructuring("UPORZĄDKOWANA LIKWIDACJA")), "liquidation", "liquidation"],
    ["healthy", () => polish(NO_DISSOLUTION), "active", "normal"],
    ["healthy after a merger", () => polish({ ...NO_DISSOLUTION, polaczeniePodzialPrzeksztalcenie: [{ okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "PRZEJĘCIE INNEJ SPÓŁKI", nrWpisuWprow: "5" }] }] }), "active", "normal"],
    ["ended bankruptcy", () => polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [{
      ...bankruptcyOpened, opisZakonczeniaProcesuUpadlosci: [bankruptcyEnded("POSTANOWIENIE SĄDU REJONOWEGO DLA ŁODZI-ŚRÓDMIEŚCIA W ŁODZI,SYGN.AKT XIV GUP 999/09 ZAKOŃCZENIE POSTĘPOWANIA UPADŁOŚCIOWEGO W ZWIĄZKU Z PRAWOMOCNYM ZATWIERDZENIEM  UKŁADU")],
    }] }), "active", "normal"],
    ["completed restructuring, recorded in a later element", () => polish(restructuring("POSTĘPOWANIE UKŁADOWE",
      { [RESTRUCTURING_CLOSED]: [{ data: "02.12.2026", opis: "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU", nrWpisuWprow: "12" }] })), "active", "normal"],
    ["a bankruptcy entry that was struck out", () => polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [{
      informacjaOOgloszeniuUpadlosci: [{ organWydajacy: "SĄD REJONOWY", nrWpisuWprow: "10", nrWpisuWykr: "11" }],
    }] }), "active", "normal"],
    ["an element of an unknown kind", () => polish({ ...NO_DISSOLUTION, nowyRodzajPostepowania: [{ opis: "COŚ NOWEGO", nrWpisuWprow: "10" }] }), "unknown", "other"],
    ["a bankruptcy element with neither start nor end", () => polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [{ cos: [{ opis: "COŚ", nrWpisuWprow: "10" }] }] }), "unknown", "other"],
    ["no section 6", () => polish(undefined), "unknown", "unknown"],
    ["removed from the register", () => polish(NO_DISSOLUTION, removed), "deregistered", "ceased"],
    ["removed after a bankruptcy", () => polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [bankruptcyOpened] }, removed), "deregistered", "bankruptcy"],
  ])("%s", async (_name, lookup, status, category) => {
    expect(await lookup()).toMatchObject({ status, legal_situation_category: category });
  });

  // Shapes as in live extracts; the numbers and dates are made up.
  const suspended = (from: string, entered: string, ...resumed: Array<{ dataWznowienia: string; nrWpisuWprow: string }>) =>
    ({ dataZawieszenia: [{ dataZawieszenia: from, nrWpisuWprow: entered }], dataWznowienia: resumed });
  const oldBankruptcyEnd = (how: string) => ({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [{
    informacjaOOgloszeniuUpadlosci: [{ organWydajacy: "SĄD REJONOWY", nrWpisuWprow: "10", nrWpisuWykr: "15" }],
    opisZakonczeniaProcesuUpadlosci: [{ opisSposobuZakonczeniaPostepowania: how, dataZakonczeniaPostepowania: "01.03.2012", nrWpisuWprow: "15" }],
  }] });
  const approvedUnderArrangement = (how: string) => ({
    ...NO_DISSOLUTION,
    [RESTRUCTURING]: [{ [RESTRUCTURING_OPENED]: [{ rodzajPostepowania: "PRZYSPIESZONE POSTĘPOWANIE UKŁADOWE", sygnaturaSprawy: "GR/999/2024", nrWpisuWprow: "66" }] }],
    postepowanieUkladowe: [{ zakonczeniePostepowaniaUkladowego: [{ data: "01.02.2025", opis: how, nrWpisuWprow: "70" }] }],
  });
  const refusedPetition = { zabezpieczenieMajatkuOddalenieWnioskuOUpadlosc: [{ oddalenieWnioskuOUpadlosc: [{ dataWydaniaOrzeczenia: "01.02.2015", nrWpisuWprow: "9" }] }] };
  it.each<[string, () => Promise<Output>, string, string, string | RegExp]>([
    ["suspended and resumed", () => polish({ ...NO_DISSOLUTION, zawieszenieWznowienie: [suspended("01.01.2019", "19", { dataWznowienia: "01.01.2020", nrWpisuWprow: "24" })] }),
      "active", "normal", /no open bankruptcy/],
    ["still suspended", () => polish({ ...NO_DISSOLUTION, zawieszenieWznowienie: [suspended("01.10.2026", "52")] }), "unknown", "other", "business suspended"],
    ["resumed once, now suspended again", () => polish({ ...NO_DISSOLUTION, zawieszenieWznowienie: [
      suspended("01.01.2019", "19", { dataWznowienia: "01.01.2020", nrWpisuWprow: "24" }), suspended("01.10.2026", "30")] }), "unknown", "other", "business suspended"],
    ["a suspension that was struck out", () => polish({ ...NO_DISSOLUTION, zawieszenieWznowienie: [
      { dataZawieszenia: [{ dataZawieszenia: "01.01.2019", nrWpisuWprow: "19", nrWpisuWykr: "20" }], dataWznowienia: [] }] }), "active", "normal", /no open bankruptcy/],
    ["arrangement proceedings that ended", () => polish({ ...NO_DISSOLUTION, postepowanieUkladowe: [{
      otwarciePostepowaniaUkladowego: [{ sygnaturaSprawy: "U 999/03", dataNadaniaKlauzuliWykonalnosci: "01.02.2003", nrWpisuWprow: "4" }],
      zakonczeniePostepowaniaUkladowego: [{ data: "01.02.2009", opis: "POSTANOWIENIE SĄDU REJONOWEGO GDAŃSK-PÓŁNOC W GDAŃSKU WYDZIAŁ VI GOSPODARCZY; SYGN. AKT VI GUU 999/09, O UZNANIE POSTĘPOWANIA UKŁADOWEGO ZA UKOŃCZONE", nrWpisuWprow: "26" }],
    }] }), "active", "normal", /recorded as ended/],
    ["open arrangement proceedings", () => polish({ ...NO_DISSOLUTION, postepowanieUkladowe: [{ otwarciePostepowaniaUkladowego: [{ sygnaturaSprawy: "U 999/03", nrWpisuWprow: "4" }] }] }),
      "restructuring", "reorganisation", "in arrangement proceedings with creditors"],
    ["a bankruptcy that was discontinued", () => polish(oldBankruptcyEnd("UMORZENIE POSTĘPOWANIA UPADŁOŚCIOWEGO")),
      "unknown", "other", "an earlier bankruptcy case that was discontinued, not completed"],
    ["a bankruptcy that was completed", () => polish(oldBankruptcyEnd("STWIERDZENIE UKOŃCZENIA POSTĘPOWANIA UPADŁOŚCIOWEGO")), "unknown", "other", /^an earlier bankruptcy case that was recorded as ended, but not/],
    ["a bankruptcy that ended with an approved arrangement", () => polish(oldBankruptcyEnd("ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU")), "active", "normal", /recorded as ended/],
    ["a discontinued restructuring", () => polish(restructuring("POSTĘPOWANIE SANACYJNE", { [RESTRUCTURING_CLOSED]: [{ data: "02.12.2026", opis: "UMORZENIE POSTĘPOWANIA", nrWpisuWprow: "12" }] })),
      "unknown", "other", /^earlier restructuring proceedings that were discontinued/],
    ["a restructuring whose approval sits under arrangement proceedings", () => polish(approvedUnderArrangement("POSTANOWIENIE SR W RZESZOWIE WYDZIAŁ V GOSPODARCZY SEKCJA DS. UPADŁOŚCIOWYCH I RESTRUKTURYZACYJNYCH O ZATWIERDZENIU UKŁADU, RZ1Z/GRP/999/2024")),
      "active", "normal", /recorded as ended/],
    ["the same while the name still says so", () => polish(approvedUnderArrangement("POSTANOWIENIE SR W RZESZOWIE WYDZIAŁ V GOSPODARCZY SEKCJA DS. UPADŁOŚCIOWYCH I RESTRUKTURYZACYJNYCH O ZATWIERDZENIU UKŁADU, RZ1Z/GRP/999/2024"), registered, undefined, "PRZYKŁAD SPÓŁKA AKCYJNA W RESTRUKTURYZACJI"),
      "unknown", "other", /^the registered name still says "w restrukturyzacji"/],
    ["the same, discontinued instead", () => polish(approvedUnderArrangement("UMORZENIE POSTĘPOWANIA")), "unknown", "other", /discontinued/],
    ["a refused bankruptcy petition", () => polish(NO_DISSOLUTION, registered, refusedPetition),
      "unknown", "other", "a bankruptcy petition refused because the assets do not cover the costs of the case"],
    ["a refused petition and no section 6", () => polish(undefined, registered, refusedPetition), "unknown", "other", /petition refused/],
    ["a refused petition that was struck out", () => polish(NO_DISSOLUTION, registered, { zabezpieczenieMajatkuOddalenieWnioskuOUpadlosc: [
      { oddalenieWnioskuOUpadlosc: [{ dataWydaniaOrzeczenia: "01.02.2015", nrWpisuWprow: "9", nrWpisuWykr: "11" }] }] }), "active", "normal", /no open bankruptcy/],
    ["other entries in section 4", () => polish(NO_DISSOLUTION, registered, { zaleglosci: [{ charakterZaleglosci: [{ charakterZaleglosci: "PODATKOWE", nrWpisuWprow: "9" }] }] }), "active", "normal", /no open bankruptcy/],
    ["likwidacjaPZ", () => polish({ ...NO_DISSOLUTION, likwidacjaPZ: [{ opis: "WPIS", nrWpisuWprow: "10" }] }), "unknown", "other", "a liquidation entry whose details this tool does not read"],
    ["a compulsory administrator", () => polish({ ...NO_DISSOLUTION, zarzadKomisaryczny: [{ opis: "WPIS", nrWpisuWprow: "10" }] }), "unknown", "other", "an entry on compulsory administration of the company"],
  ])("%s", async (_name, lookup, status, category, description) => {
    expect(await lookup()).toMatchObject({ status, legal_situation_category: category, legal_situation_description: typeof description === "string" ? description : expect.stringMatching(description) });
  });

  it("the live ORLEN extract stays active", async () => {
    answers(withIdentifier("polish-company-data", JSON.parse(file("registry-status/pl-orlen.json")).response));
    expect(await run("polish-company-data", { krs_number: "0000028860" })).toMatchObject({ status: "active", registration_status: "active" });
  });

  // Entry 63 ends the first case, entry 64 opens the one that still runs.
  const FIRST_CASE_DISCONTINUED = "POSTANOWIENIE O UMORZENIU PRZYSPIESZONEGO POSTĘPOWANIA UKŁADOWEGO";
  const secondCase = (openings: object[], ends: object[]) => polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [{
    informacjaOOgloszeniuUpadlosci: openings, opisZakonczeniaProcesuUpadlosci: ends }] });
  const first = { data: "01.02.2019", nrWpisuWprow: "62", nrWpisuWykr: "64" }, second = { data: "01.03.2020", nrWpisuWprow: "64" };
  const endAt = (nrWpisuWprow: string, how: string | null = "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU") =>
    ({ opisSposobuZakonczeniaPostepowania: how, dataZakonczeniaPostepowania: "01.09.2019", nrWpisuWprow });
  it.each<[string, object[], object[], string, string]>([
    ["the first case discontinued, a second one open", [first, second], [endAt("63", FIRST_CASE_DISCONTINUED)], "bankrupt", "bankruptcy"],
    ["the first case ended by an arrangement, a second one open", [first, second], [endAt("63")], "bankrupt", "bankruptcy"],
    ["the same with the first opening not struck out", [{ ...first, nrWpisuWykr: undefined }, second], [endAt("63")], "bankrupt", "bankruptcy"],
    ["only the later opening left beside the earlier end", [second], [endAt("63")], "bankrupt", "bankruptcy"],
    ["both cases ended by an arrangement", [first, second], [endAt("63"), endAt("70")], "active", "normal"],
    ["both ended, ends listed in reverse", [first, second], [endAt("70"), endAt("63")], "active", "normal"],
    ["an end entered with the opening itself", [second], [endAt("64")], "active", "normal"],
    ["an empty end field with the opening's own number", [second], [{ nrWpisuWprow: "64" }], "bankrupt", "bankruptcy"],
    ["two openings in force, one end after both", [{ data: "01.01.2019", nrWpisuWprow: "50" }, { data: "01.02.2019", nrWpisuWprow: "51" }], [endAt("63")], "unknown", "other"],
    ["an end without an entry number", [second], [{ opisSposobuZakonczeniaPostepowania: "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU" }], "unknown", "other"],
    ...[null, "", "0", undefined].map((number): [string, object[], object[], string, string] =>
      [`an opening whose entry number is ${JSON.stringify(number)}`, [{ data: "01.03.2020", nrWpisuWprow: number }], [endAt("70")], "unknown", "other"]),
  ])("%s", async (_name, openings, ends, status, category) => {
    expect(await secondCase(openings, ends)).toMatchObject({ status, legal_situation_category: category });
  });

  it("two cases beside an open arrangement entry is bankrupt", async () => {
    expect(await polish({ ...NO_DISSOLUTION,
      postepowanieUkladowe: [{ otwarciePostepowaniaUkladowego: [{ dataNadaniaKlauzuliWykonalnosci: "01.02.2019", nrWpisuWprow: "61" }] }],
      postepowanieUpadlosciowe: [{ informacjaOOgloszeniuUpadlosci: [first, second], opisZakonczeniaProcesuUpadlosci: [endAt("63", FIRST_CASE_DISCONTINUED)] }],
    })).toMatchObject({ status: "bankrupt", legal_situation_category: "bankruptcy" });
  });

  it("an end filed in a later element does not close a restructuring opened after it", async () => {
    const element = (nrWpisuWprow: string) => ({ [RESTRUCTURING_OPENED]: [{ rodzajPostepowania: "POSTĘPOWANIE SANACYJNE", nrWpisuWprow }] });
    const approved = { [RESTRUCTURING_CLOSED]: [{ data: "02.12.2026", opis: "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU", nrWpisuWprow: "12" }] };
    expect((await polish({ ...NO_DISSOLUTION, [RESTRUCTURING]: [element("14"), approved] })).status).toBe("restructuring");
    expect((await polish({ ...NO_DISSOLUTION, [RESTRUCTURING]: [element("12"), approved] })).status).toBe("active");
  });

  // What an end text means, one line each. "approved" leaves the company trading in every kind of
  // case, "completed" only in arrangement proceedings opened before 2016, and anything else settles nothing.
  // The approved and completed texts are the ones found on live companies, with made-up case numbers.
  const RULING_LODZ = "POSTANOWIENIE SĄDU REJONOWEGO DLA ŁODZI-ŚRÓDMIEŚCIA W ŁODZI,SYGN.AKT XIV GUP 999/09";
  const RULING_GDANSK = "POSTANOWIENIE SĄDU REJONOWEGO GDAŃSK-PÓŁNOC W GDAŃSKU WYDZIAŁ VI GOSPODARCZY; SYGN. AKT VI GUU 999/09,";
  const END_TEXTS: Array<[how: string | null, meaning: "approved" | "completed" | "unclear"]> = [
    ["ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU", "approved"],
    ["ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU".normalize("NFD"), "approved"],
    ["ZAKONCZENIE PRZEZ ZATWIERDZENIE UKLADU.", "approved"],
    ["POSTANOWIENIE O ZATWIERDZENIU UKŁADU", "approved"],
    ["POSTANOWIENIE SR W RZESZOWIE WYDZIAŁ V GOSPODARCZY SEKCJA DS. UPADŁOŚCIOWYCH I RESTRUKTURYZACYJNYCH O ZATWIERDZENIU UKŁADU, RZ1Z/GRP/999/2024", "approved"],
    ["POSTANOWIENIE Z DNIA 02.12.2025 R. SĄDU REJONOWEGO DLA M.ST. WARSZAWY W WARSZAWIE XVIII WYDZIAŁ GOSPODARCZY O ZATWIERDZENIU UKŁADU", "approved"],
    [`${RULING_LODZ} ZAKOŃCZENIE POSTĘPOWANIA UPADŁOŚCIOWEGO W ZWIĄZKU Z PRAWOMOCNYM ZATWIERDZENIEM  UKŁADU`, "approved"],
    [`${RULING_GDANSK} O UZNANIE POSTĘPOWANIA UKŁADOWEGO ZA UKOŃCZONE`, "completed"],
    [`${RULING_GDANSK} O UZNANIE POSTĘPOWANIA UKŁADOWEGO PRZYKŁAD S.A. Z SIEDZIBĄ W GDAŃSKU ZA UKOŃCZONE`, "completed"],
    [`${RULING_GDANSK} O UZNANIE POSTĘPOWANIA UKŁADOWEGO INNA FIRMA S.A. ZA UKOŃCZONE`, "unclear"],
    [`${RULING_GDANSK} O UZNANIE POSTĘPOWANIA UKŁADOWEGO ZA UKOŃCZONE, UCHYLONE`, "unclear"],
    // The name of a proceeding, not an approval.
    ["ZAKOŃCZENIE POSTĘPOWANIA O ZATWIERDZENIE UKŁADU", "unclear"],
    ["ZAKOŃCZENIE POSTĘPOWANIA O ZATWIERDZENIE UKŁADU WSKUTEK UPŁYWU TERMINU", "unclear"],
    ["OCZEKIWANIE NA ZATWIERDZENIE UKŁADU", "unclear"],
    // A known text with anything left over.
    ["ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU W POSTĘPOWANIU ODWOŁAWCZYM", "unclear"],
    ["APELACJA OD POSTANOWIENIA O ZATWIERDZENIU UKŁADU", "unclear"],
    ["POSTANOWIENIE SĄDU OKRĘGOWEGO W GDAŃSKU O ZATWIERDZENIU UKŁADU", "unclear"],
    ["POSTANOWIENIE SR W ODWOŁANIU O ZATWIERDZENIU UKŁADU", "unclear"],
    ["POSTANOWIENIE O ZATWIERDZENIU UKŁADU, V GRP 998/24, V GRP 999/25", "unclear"],
    ["POSTANOWIENIE O ZATWIERDZENIU UKŁADU, ZAWIESZONE", "unclear"],
    ["ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU, WZNOWIENIE POSTĘPOWANIA", "unclear"],
    ["WARUNKOWO: ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU", "unclear"],
    ["WARUNKOWE ZATWIERDZENIE UKŁADU", "unclear"],
    ["ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU, UKŁAD UTRACIŁ MOC", "unclear"],
    ["ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU, NASTĘPNIE OGŁOSZENIE UPADŁOŚCI", "unclear"],
    ["ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU CZĘŚCIOWEGO", "unclear"],
    ["POSTANOWIENIE O ZATWIERDZENIU UKŁADU LIKWIDACYJNEGO", "unclear"],
    ["ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU?", "unclear"],
    // Approvals in words not found on a live company.
    ["POSTANOWIENIE ZATWIERDZAJĄCE UKŁAD", "unclear"],
    ["UKŁAD ZOSTAŁ ZATWIERDZONY", "unclear"],
    ["ZATWIERDZENIE UKŁADU", "unclear"],
    ["STWIERDZENIE UKOŃCZENIA POSTĘPOWANIA", "unclear"],
    ["UKŁAD NIE ZOSTAŁ ZATWIERDZONY", "unclear"],
    ["POSTĘPOWANIE NIE ZOSTAŁO UKOŃCZONE", "unclear"],
    ["BRAK ZATWIERDZENIA UKŁADU", "unclear"],
    ["BEZ ZATWIERDZENIA UKŁADU", "unclear"],
    ["NIE DOSZŁO DO ZATWIERDZENIA UKŁADU", "unclear"],
    ["ODDALENIE WNIOSKU DŁUŻNIKA O ZATWIERDZENIE UKŁADU", "unclear"],
    ["ODDALENIE ŻĄDANIA O ZATWIERDZENIE UKŁADU", "unclear"],
    ["STWIERDZENIE NIEWAŻNOŚCI POSTANOWIENIA O ZATWIERDZENIU UKŁADU", "unclear"],
    ["ROZWIĄZANIE ZATWIERDZONEGO UKŁADU", "unclear"],
    ["ROZWIĄZANIE UKŁADU PO JEGO UKOŃCZENIU, ZATWIERDZENIE UKŁADU", "unclear"],
    ["ZMIANA POSTANOWIENIA O ZATWIERDZENIU UKŁADU I ODDALENIE WNIOSKU", "unclear"],
    ["ZMIANA POSTANOWIENIA O ZATWIERDZENIU UKŁADU", "unclear"],
    ["SĄD ODMÓWIŁ ZATWIERDZENIA UKŁADU".normalize("NFD"), "unclear"],
    ["ZATWIERDZENIE PLANU PODZIAŁU", "unclear"],
    ["BEZSKUTECZNE ZATWIERDZENIE UKŁADU", "unclear"],
    ["NIEPRAWOMOCNE ZATWIERDZENIE UKŁADU", "unclear"],
    ["WSTRZYMANIE WYKONANIA POSTANOWIENIA O ZATWIERDZENIU UKŁADU", "unclear"],
    ["ZASKARŻENIE POSTANOWIENIA O ZATWIERDZENIU UKŁADU", "unclear"],
    ["ZAŻALENIE NA ZATWIERDZENIE UKŁADU", "unclear"],
    ["ZATWIERDZENIE SPRAWOZDANIA W POSTĘPOWANIU UKŁADOWYM", "unclear"],
    ["ODMOWA ZATWIERDZENIA UKŁADU", "unclear"],
    ["POSTANOWIENIE O ODMOWIE ZATWIERDZENIA UKŁADU", "unclear"],
    ["ODMÓWIONO ZATWIERDZENIA UKŁADU", "unclear"],
    ["WYGAŚNIĘCIE UKŁADU", "unclear"],
    ["ODRZUCENIE UKŁADU", "unclear"],
    ["UCHYLENIE UKŁADU", "unclear"],
    ["UCHYLENIE POSTANOWIENIA O ZATWIERDZENIU UKŁADU", "unclear"],
    ["UMORZENIE POSTĘPOWANIA", "unclear"],
    ["NIEZATWIERDZENIE UKŁADU", "unclear"],
    ["NIE ZATWIERDZONO UKŁADU", "unclear"],
    ["WNIOSEK O ZATWIERDZENIE UKŁADU", "unclear"],
    ["ZAKOŃCZENIE", "unclear"],
    ["SĄD REJONOWY, XI GUP 999/12", "unclear"],
    ["", "unclear"],
    [null, "unclear"],
  ];
  it.each(END_TEXTS)("a case whose end says %j is %s", async (how, meaning) => {
    const trading = meaning === "approved" ? "active" : "unknown";
    expect((await secondCase([{ data: "01.02.2019", nrWpisuWprow: "62" }], [endAt("63", how)])).status).toBe(trading);
    const end = { [RESTRUCTURING_CLOSED]: [{ data: "02.12.2026", opis: how, nrWpisuWprow: "12" }] };
    expect((await polish(restructuring("POSTĘPOWANIE UKŁADOWE", end))).status).toBe(trading);
    expect((await polish({ ...NO_DISSOLUTION, postepowanieUkladowe: [{
      otwarciePostepowaniaUkladowego: [{ sygnaturaSprawy: "U 999/03", dataNadaniaKlauzuliWykonalnosci: "01.02.2003", nrWpisuWprow: "4" }],
      zakonczeniePostepowaniaUkladowego: [{ data: "01.02.2009", opis: how, nrWpisuWprow: "26" }],
    }] }, registered, undefined, "PRZYKŁAD SPÓŁKA AKCYJNA")).status).toBe(meaning === "unclear" ? "unknown" : "active");
  });

  it("a second text field in an end counts as left-over words", async () => {
    expect((await secondCase([second], [{ ...endAt("70"), uwagi: "NIEPRAWOMOCNE" }])).status).toBe("unknown");
  });

  // Cases under the new law are filed in this element too.
  it.each<[string, string | undefined, string]>([
    ["the last day of 2015", "31.12.2015", "active"], ["the first day of 2016", "01.01.2016", "unknown"], ["2018", "01.04.2018", "unknown"], ["no date", undefined, "unknown"], ["an unreadable date", "1 LUTEGO 2003", "unknown"],
  ])("arrangement proceedings recorded as completed, opened on %s", async (_name, dataNadaniaKlauzuliWykonalnosci, status) => {
    expect((await polish({ ...NO_DISSOLUTION, postepowanieUkladowe: [{
      otwarciePostepowaniaUkladowego: [{ sygnaturaSprawy: "U 999/03", dataNadaniaKlauzuliWykonalnosci, nrWpisuWprow: "4" }],
      zakonczeniePostepowaniaUkladowego: [{ data: "03.06.2019", opis: "POSTANOWIENIE O UZNANIE POSTĘPOWANIA UKŁADOWEGO ZA UKOŃCZONE", nrWpisuWprow: "26" }],
    }] })).status).toBe(status);
  });

  // The approval is entry 30, its revocation entry 40, and the later bankruptcy entry 50.
  it("a revoked arrangement is not a company that trades on, and a later bankruptcy still decides", async () => {
    const revoked = { ...NO_DISSOLUTION, [RESTRUCTURING]: [{
      [RESTRUCTURING_OPENED]: [{ rodzajPostepowania: "PRZYSPIESZONE POSTĘPOWANIE UKŁADOWE", dataNadaniaKlauzuliWykonalnosci: "01.02.2017", nrWpisuWprow: "20" }],
      [RESTRUCTURING_CLOSED]: [{ data: "01.02.2019", opis: "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU", nrWpisuWprow: "30" }],
      uchylenieUkladu: [{ organWydajacy: "SĄD REJONOWY", sygnaturaSprawy: "GRP 999/17", dataNadaniaKlauzuliWykonalnosci: "01.02.2023", nrWpisuWprow: "40" }],
      nadzorcaZarzadcaReprezentujacyAdministratorZastepcaPelnomocnikZarzadcaNadzwyczajny: [{ funkcja: "NADZORCA SĄDOWY", nrWpisuWprow: "20", nrWpisuWykr: "30" }],
    }] };
    expect(await polish(revoked)).toMatchObject({ status: "unknown", legal_situation_description: "an entry on the revocation of an arrangement with creditors" });
    expect((await polish({ ...revoked, postepowanieUpadlosciowe: [{ informacjaOOgloszeniuUpadlosci: [{ organWydajacy: "SĄD REJONOWY", nrWpisuWprow: "50" }] }] })).status).toBe("bankrupt");
  });

  const HARMLESS: Array<[element: string, block: Record<string, unknown>, harmless: string[], status: string]> = [
    ["postepowanieUpadlosciowe", { informacjaOOgloszeniuUpadlosci: [{ data: "01.01.2008", nrWpisuWprow: "10" }], opisZakonczeniaProcesuUpadlosci: [endAt("12")] }, ["sposobProwadzeniaPostepowania", "daneSyndyka", "daneOsobyReprezentujacejUpadlego"], "active"],
    [RESTRUCTURING, { [RESTRUCTURING_OPENED]: [{ rodzajPostepowania: "POSTĘPOWANIE UKŁADOWE", nrWpisuWprow: "10" }], [RESTRUCTURING_CLOSED]: [{ opis: "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU", nrWpisuWprow: "12" }] },
      ["nadzorcaZarzadcaReprezentujacyAdministratorZastepcaPelnomocnikZarzadcaNadzwyczajny"], "active"],
    ["postepowanieUkladowe", { otwarciePostepowaniaUkladowego: [{ sygnaturaSprawy: "U 999/03", nrWpisuWprow: "10" }], zakonczeniePostepowaniaUkladowego: [{ opis: "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU", nrWpisuWprow: "12" }] }, [], "active"],
    ["zawieszenieWznowienie", { dataZawieszenia: [{ dataZawieszenia: "01.01.2019", nrWpisuWprow: "10" }], dataWznowienia: [{ dataWznowienia: "01.01.2020", nrWpisuWprow: "12" }] }, [], "active"],
    ["polaczeniePodzialPrzeksztalcenie", { okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "PRZEJĘCIE INNEJ SPÓŁKI", nrWpisuWprow: "10" }] }, ["opisPolaczeniaPodzialuPrzeksztalcenia", "podmiotyPrzejmowane", "podmiotyPowstalePrzejmujace"], "active"],
    ["likwidacja", { otwarcieLikwidacji: [{ otwarcieLikwidacji: "01.10.2026", nrWpisuWprow: "10" }] }, ["likwidatorzy", "sposobReprezentacjiPodmiotuPrzezLikwidatorow"], "liquidation"],
  ];
  it.each(HARMLESS)("%s: only the listed inner keys change nothing", async (element, block, harmless, status) => {
    const row = [{ opis: "WPIS", nrWpisuWprow: "20" }];
    const read = async (extra: Record<string, unknown>) => (await polish({ ...NO_DISSOLUTION, [element]: [{ ...block, ...extra }] })).status;
    expect(await read(Object.fromEntries(harmless.map((key) => [key, row])))).toBe(status);
    expect(await read({ nowyKlucz: row })).toBe(status === "active" ? "unknown" : status);
    expect(await read({ nowyKlucz: [{ ...row[0], nrWpisuWykr: "21" }] })).toBe(status);
  });

  it.each([
    ["PRZYKŁAD W LIKWIDACJI SPÓŁKA Z OGRANICZONĄ ODPOWIEDZIALNOŚCIĄ", "unknown"], ["PRZYKŁAD W UPADŁOŚCI S.A.", "unknown"], ["PRZYKŁAD W LIKWIDACJI SP. Z O.O.", "unknown"],
    ["PRZYKŁAD S.A. - W LIKWIDACJI -", "unknown"], ["PRZYKŁAD S.A. [W UPADŁOŚCI]", "unknown"], ["PRZYKŁAD S.A. „W RESTRUKTURYZACJI”", "unknown"], ["PRZYKŁAD S.A. –W LIKWIDACJI–", "unknown"], ["PRZYKŁAD (W RESTRUKTURYZACJI) S.A.", "unknown"],
    ["PORADNICTWO W LIKWIDACJI SZKÓD SP. Z O.O.", "active"],
    ["PRZYKŁAD SPÓŁKA AKCYJNA W UPADŁOŚCI", "unknown"], ["PRZYKŁAD SP. Z O.O. W LIKWIDACJI", "unknown"], ["Przykład S.A. w restrukturyzacji", "unknown"],
    ["PRZYKŁAD S.A. W UPADŁOŚCI LIKWIDACYJNEJ", "unknown"], ["\"PRZYKŁAD SPÓŁKA AKCYJNA W  UPADŁOŚCI\"", "unknown"],
    ["PRZYKLAD S.A. W UPADLOSCI", "unknown"], ["PRZYKŁAD S.A. W UPADŁOŚCI".normalize("NFD"), "unknown"], ["PRZYKŁAD S.A. (W LIKWIDACJI)", "unknown"],
    ["PRZYKŁAD S.A. W STANIE LIKWIDACJI", "unknown"], ["PRZYKŁAD S.A. W LIKWIDACJI,", "unknown"],
    ["DORADZTWO W RESTRUKTURYZACJI SPÓŁKA AKCYJNA", "unknown"], ["PRZYKŁAD SPÓŁKA AKCYJNA", "active"],
  ])("no open proceeding, but the name is %s", async (name, status) => {
    expect((await polish(NO_DISSOLUTION, registered, undefined, name)).status).toBe(status);
  });

  it("an open proceeding outranks the name, and a removed company stays removed", async () => {
    expect((await polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [bankruptcyOpened] }, registered, undefined, "PRZYKŁAD S.A. W RESTRUKTURYZACJI")).status).toBe("bankrupt");
    expect(await polish(NO_DISSOLUTION, removed, undefined, "PRZYKŁAD S.A. W LIKWIDACJI")).toMatchObject({ status: "deregistered", legal_situation_category: "ceased" });
  });

  it.each<[string, unknown, string]>([
    ["a list of blocks", [{ okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "ROZWIĄZANIE", nrWpisuWprow: "9" }] }], "dissolved"],
    ["only a description", { opis: [{ opis: "WPIS", nrWpisuWprow: "9" }] }, "unknown"],
    ["a struck-out entry", { okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "ROZWIĄZANIE", nrWpisuWprow: "9", nrWpisuWykr: "10" }] }, "active"],
  ])("rozwiazanieUniewaznienie as %s", async (_name, rozwiazanieUniewaznienie, status) => {
    expect((await polish({ rozwiazanieUniewaznienie })).status).toBe(status);
  });

  it("never passes on the free text of section 6, which can name people", async () => {
    const output = await polish({
      rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "ROZWIĄZANIE", nrWpisuWprow: "9" }], opis: [{ opis: "NOTARIUSZ PRZYKŁADOWA OSOBA", nrWpisuWprow: "9" }] },
      likwidacja: [{ otwarcieLikwidacji: [{ sposob: "LIKWIDATOR PRZYKŁADOWA OSOBA", nrWpisuWprow: "10" }] }],
    });
    expect(output.status).toBe("liquidation");
    expect(JSON.stringify(output)).not.toMatch(/PRZYKŁADOWA/i);
  });
});

describe("austrian-company-data", () => {
  it.each<Case>([
    ["bankrupt", () => austrian(ruling("KONKURS eröffnet")), "bankrupt", "bankruptcy"],
    ["Sanierungsverfahren changed to Konkurs", () => austrian(ruling("Bezeichnung des Sanierungsverfahrens in Konkursverfahren geändert")), "bankrupt", "bankruptcy"],
    ["in liquidation", () => austrian(entry("Die Gesellschaft befindet sich in Liquidation.")), "liquidation", "liquidation"],
    ["Sanierungsverfahren open", () => austrian(ruling("Sanierungsverfahren mit Eigenverwaltung eröffnet")), "restructuring", "reorganisation"],
    ["healthy", () => austrian(), "active", "normal"],
    ["an unrelated entry", () => austrian(entry("Verschmelzungsvertrag vom 01.10.2026")), "active", "normal"],
    ["ended: opening followed by a lifting", () => austrian(ruling("KONKURS eröffnet"), ruling("Konkurs nach Sanierungsplan aufgehoben", "2026-12-01")), "active", "normal"],
    ["ended: only the lifting is left", () => austrian(ruling("Sanierungsverfahren aufgehoben")), "active", "normal"],
    ["the same without the court's header", () => austrian(entry("KONKURS eröffnet"), entry("Konkurs nach Sanierungsplan aufgehoben", "2026-12-01")), "active", "normal"],
    ["a header in another form", () => austrian(ruling("KONKURS eröffnet"), entry("Beschluss des Gerichtes 36 S 5/18d Landesgericht Korneuburg Konkurs nach Sanierungsplan aufgehoben", "2026-12-01")), "unknown", "other"],
    ["opened and lifted on the same day, the lifting of another kind", () => austrian(ruling("Sanierungsverfahren aufgehoben"), ruling("KONKURS eröffnet")), "unknown", "other"],
    ["opened and lifted on the same day", () => austrian(ruling("KONKURS eröffnet"), ruling("Konkurs nach Sanierungsplan aufgehoben")), "unknown", "other"],
    ["a later lifting of another kind of proceeding", () => austrian(ruling("KONKURS eröffnet"), ruling("Sanierungsverfahren aufgehoben", "2026-12-01")), "unknown", "other"],
    ["Sanierungsverfahren opened and lifted", () => austrian(ruling("Sanierungsverfahren mit Eigenverwaltung eröffnet"), ruling("Sanierungsverfahren aufgehoben", "2026-12-01")), "active", "normal"],
    ["a lifting without a case number", () => austrian(ruling("KONKURS eröffnet"), entry("Konkurs nach Sanierungsplan aufgehoben", "2026-12-01", "")), "unknown", "other"],
    ["a liquidation behind a harmless contract", () => austrian(entry("Einbringungsvertrag vom 01.02.2026; die Gesellschaft ist in Liquidation")), "liquidation", "liquidation"],
    ["opening, then lifted without a reason", () => austrian(ruling("KONKURS eröffnet"), ruling("Konkurs aufgehoben", "2026-12-01")), "unknown", "other"],
    ["opening, then a lifting that is not final", () => austrian(ruling("KONKURS eröffnet"), ruling("Konkurs nach Sanierungsplan aufgehoben, nicht rechtskräftig", "2026-12-01")), "bankrupt", "bankruptcy"],
    ["opening, then a request to lift", () => austrian(ruling("KONKURS eröffnet"), ruling("Antrag auf Aufhebung des Konkurses nach Sanierungsplan", "2026-12-01")), "bankrupt", "bankruptcy"],
    ["dissolved, then continued after the lifting", () => austrian(entry("Die Gesellschaft ist aufgelöst."), entry("Die Gesellschaft wird nach Aufhebung des Konkurses fortgesetzt.")), "unknown", "other"],
    ["dissolved, and not continued", () => austrian(entry("Die Gesellschaft ist aufgelöst."), entry("Die Gesellschaft wird nicht fortgesetzt.")), "dissolved", "dissolution"],
    ["reopened after a lifting", () => austrian(ruling("Konkurs aufgehoben", "2020-01-01", "1 S 1/19a"), ruling("KONKURS eröffnet")), "bankrupt", "bankruptcy"],
    ["a lifting in another case", () => austrian(ruling("KONKURS eröffnet"), ruling("Sanierungsverfahren aufgehoben", "2026-12-01", "9 S 9/20z")), "unknown", "other"],
    ["opening, then lifted after the assets were distributed", () => austrian(ruling("KONKURS eröffnet"), ruling("Konkurs nach Schlussverteilung aufgehoben", "2026-12-01")), "unknown", "other"],
    ["opening, then lifted for lack of assets", () => austrian(ruling("KONKURS eröffnet"), ruling("Konkurs mangels kostendeckenden Vermögens aufgehoben", "2026-12-01")), "unknown", "other"],
    ["a coded entry without text", () => austrian(entry("")), "unknown", "other"],
    ["an open Konkurs beside a coded entry without text", () => austrian(entry(""), ruling("KONKURS eröffnet")), "bankrupt", "bankruptcy"],
    ["a petition", () => austrian(ruling("Antrag auf Eröffnung des Konkursverfahrens")), "unknown", "other"],
    ["refused for lack of assets", () => austrian(ruling("Insolvenzverfahren mangels kostendeckenden Vermögens nicht eröffnet")), "unknown", "other"],
    ["interim measures", () => austrian(ruling("Einstweilige Vorkehrungen vor Eröffnung des Insolvenzverfahrens")), "unknown", "other"],
    ["insolvency of an unnamed kind", () => austrian(ruling("Insolvenzverfahren eröffnet")), "unknown", "other"],
    ["continued with no recorded end", () => austrian(ruling("KONKURS eröffnet"), entry("Die Gesellschaft wird fortgesetzt.")), "unknown", "other"],
    ["dissolved by the owners", () => austrian(entry("Die Gesellschaft ist aufgelöst.")), "dissolved", "dissolution"],
    ["dissolved with the Konkurs still open", () => austrian(ruling("KONKURS eröffnet"), entry("Die Gesellschaft ist infolge Eröffnung des Konkursverfahrens aufgelöst.")), "dissolved", "bankruptcy"],
    ["dissolved, then continued", () => austrian(entry("Die Gesellschaft ist aufgelöst."), entry("Die Gesellschaft wird fortgesetzt.")), "unknown", "other"],
    ["NIKI: Konkurs lifted, still dissolved", () => austrianXml(file("at-firmenbuch-auszug-niki.xml")), "dissolved", "dissolution"],
  ])("%s", async (_name, lookup, status, category) => {
    expect(await lookup()).toMatchObject({
      status, legal_situation_category: category, is_active: status === "active" ? true : status === "unknown" ? null : false,
    });
  });

  it("status_note carries the entry that decided", async () => {
    expect(await austrian(entry("KONKURS eröffnet"))).toMatchObject({ status_note: "KONKURS eröffnet", legal_situation: "KONKURS eröffnet", legal_situation_code: "0930" });
  });
});

describe("what is not recognised is never active", () => {
  const NEW = "ETWAS NEUES";

  it.each([
    ["creditbankrupt", NEW], ["creditbankrupt", 0], ["creditbankrupt", {}], ["creditstatus", NEW], ["creditstatus", {}], ["creditstatus", 0],
    ["creditstartdate", "01/10 - 2026"], ["creditnew", NEW],
  ])("Denmark: %s is %j", async (key, value) => {
    expect((await danish()).status).toBe("active");
    expect((await danish({ [key]: value })).status).toBe("unknown");
  });

  const LISTA = "pagaendeAvvecklingsEllerOmstruktureringsforfarandeLista";
  const none = { dataproducent: "Bolagsverket", fel: null, [LISTA]: [] };
  it.each<[string, unknown]>([
    ["a string", NEW], ["a number", 1], ["false", false], ["an array", []], ["an array of procedures", [{ kod: "KK", klartext: "Konkurs" }]], ["an empty object", {}],
    ["no list", { dataproducent: "Bolagsverket", fel: null }], ["a list that is null", { ...none, [LISTA]: null }], ["a list that is a string", { ...none, [LISTA]: NEW }],
    ["a list that is an object", { ...none, [LISTA]: { kod: "KK", klartext: "Konkurs" } }], ["a list under another key", { dataproducent: "Bolagsverket", fel: null, nyLista: [] }],
    ["another key beside the list", { ...none, nyNyckel: NEW }], ["an error beside the list", { ...none, fel: { typ: NEW } }],
    ["a list of null", { ...none, [LISTA]: [null] }], ["a list of strings", { ...none, [LISTA]: ["Konkurs"] }], ["a list of empty objects", { ...none, [LISTA]: [{}] }],
    ["a new code", procedure(NEW, null)], ["a new text", procedure(undefined, NEW)], ["a new text beside a known code", procedure("KK", NEW)],
    ["a new code that is not text", { ...none, [LISTA]: [{ kod: 7, klartext: "Konkurs" }] }],
    ["a new key in a procedure", { ...none, [LISTA]: [{ kod: "KK", klartext: "Konkurs", avslutad: "2026-11-01" }] }],
  ])("Sweden: the procedure block is %s", async (_name, block) => {
    expect((await swedish(none)).status).toBe("active");
    expect((await swedish(block)).status).toBe("unknown");
  });

  // A company with one of everything the parser accepts, all of it harmless or ended.
  const ENDED = "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU";
  const everything = {
    dzial4: { zaleglosci: [{ charakterZaleglosci: [{ charakterZaleglosci: "PODATKOWE", nrWpisuWprow: "3" }] }], wierzytelnosci: [], umorzenieEgzekucji: [], zabezpieczenieMajatkuOddalenieWnioskuOUpadlosc: [] },
    dzial6: {
      rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [], informacjaORozwiazaniuUniewaznieniu: [] },
      polaczeniePodzialPrzeksztalcenie: [{ okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "PRZEJĘCIE INNEJ SPÓŁKI", nrWpisuWprow: "5" }] }],
      zawieszenieWznowienie: [{ dataZawieszenia: [{ dataZawieszenia: "01.01.2019", nrWpisuWprow: "10" }], dataWznowienia: [{ dataWznowienia: "01.01.2020", nrWpisuWprow: "12" }] }],
      postepowanieUpadlosciowe: [{ informacjaOOgloszeniuUpadlosci: [{ data: "01.01.2008", nrWpisuWprow: "10" }], opisZakonczeniaProcesuUpadlosci: [{ dataZakonczeniaPostepowania: "01.12.2010", opisSposobuZakonczeniaPostepowania: ENDED, nrWpisuWprow: "12" }] }],
      postepowanieUkladowe: [{ otwarciePostepowaniaUkladowego: [{ sygnaturaSprawy: "U 999/03", nrWpisuWprow: "10" }], zakonczeniePostepowaniaUkladowego: [{ data: "01.12.2010", opis: ENDED, nrWpisuWprow: "12" }] }],
      [RESTRUCTURING]: [{ [RESTRUCTURING_OPENED]: [{ rodzajPostepowania: "POSTĘPOWANIE RESTRUKTURYZACYJNE", nrWpisuWprow: "10" }], [RESTRUCTURING_CLOSED]: [{ data: "01.12.2010", opis: ENDED, nrWpisuWprow: "12" }] }],
    },
  };
  /** Fields that say when, where or in which case, never what: their content is not judged. Arrears are debts, not proceedings. */
  const NOT_JUDGED = /informacjaOOgloszeniuUpadlosci\.0\.data$|\.(?:sygnaturaSprawy|dataZawieszenia\.0\.dataZawieszenia|polaczenie\w+\.0\.okreslenieOkolicznosci\.0\.nrWpisuWprow)$|zaleglosci\.0\.charakterZaleglosci$/;
  const changes = (value: any, path = ""): Array<[string, any]> => {
    const replaced: Array<[string, any]> = path ? [[`${path} replaced`, NEW]] : [];
    if (Array.isArray(value)) {
      return [...replaced, [`${path} with a new item`, [...value, NEW]], ...value.flatMap((v, i) => changes(v, `${path}.${i}`).map(([name, c]): [string, any] => [name, value.with(i, c)]))];
    }
    if (typeof value !== "object") return replaced;
    return [...replaced, [`${path} with a new key`, { ...value, nowyKlucz: NEW }],
      ...Object.entries(value).filter(([key]) => !NOT_JUDGED.test(`${path}.${key}`)).flatMap(([key, v]) => changes(v, `${path}.${key}`).map(([name, c]): [string, any] => [name, { ...value, [key]: c }]))];
  };
  const read = (dane: any) => polish(dane.dzial6, registered, dane.dzial4);
  const sections = [...changes(everything.dzial4).map(([name, dzial4]): [string, unknown] => [`dzial4${name}`, { ...everything, dzial4 }]),
    ...changes(everything.dzial6).map(([name, dzial6]): [string, unknown] => [`dzial6${name}`, { ...everything, dzial6 }]),
    ["dzial4 replaced", { ...everything, dzial4: NEW }] as [string, unknown], ["dzial6 replaced", { ...everything, dzial6: NEW }] as [string, unknown], ["dzial6 as a list", { ...everything, dzial6: [everything.dzial6] }] as [string, unknown]];
  it("Poland: one of everything, harmless or ended, is active", async () => {
    expect((await read(everything)).status).toBe("active");
    expect(sections.length).toBeGreaterThan(80);
  });
  it.each(sections)("Poland: %s", async (_name, dane) => {
    expect((await read(dane)).status).toBe("unknown");
  });

  const HARMLESS_TEXTS = [
    "Verschmelzungsvertrag vom 01.10.2026", "Erklärung über die Errichtung der Gesellschaft vom 11.09.2012", "Sanierungsverfahren aufgehoben", "Konkurs nach Sanierungsplan aufgehoben", "Fortsetzung der Gesellschaft",
    "Verschmelzungsvertrag vom 12.09.2008 Generalversammlungsbeschluss vom 12.09.2008 Diese Gesellschaft wurde als übernehmende Gesellschaft mit der Muster Beteiligungs GmbH (FN 999999 a) als übertragender Gesellschaft verschmolzen. Sitz der übertragenden Gesellschaft ist in Wien.",
    "Generalversammlungsbeschluss vom 9.2.2023 Änderung des Gesellschaftsvertrages in den Punkten 11., 12. und 13.",
    "Generalversammlungsbeschluss vom 2.1.2023 Fortsetzung der Gesellschaft.",
  ];
  it.each(HARMLESS_TEXTS)("Austria: %s, alone and with anything beside it", async (text) => {
    expect((await austrian(entry(text))).status).toBe("active");
    for (const changed of [`${text} ${NEW}`, `${NEW} ${text}`, `${text}; ${NEW}`, `${NEW}; ${text}`, `${text}</ns6:TEXT><ns6:TEXT>${NEW}`]) {
      expect((await austrian(entry(changed))).status, changed).toBe("unknown");
    }
    expect((await austrian(entry(text), entry(NEW))).status).toBe("unknown");
  });
  it("Austria: another company's name cannot carry a statement, and a long text is read at once", () => {
    const read = (text: string) => austrianLegalSituation([{ code: null, date: null, reference: null, text }]).situation.category;
    for (const name of ["Muster GmbH", "Muster & Söhne Handels- und Beteiligungs GmbH & Co KG", "Muster Abwicklungsgesellschaft m.b.H."]) {
      expect(read(`Verschmelzung mit der ${name}`), name).toBe("normal");
    }
    for (const name of ["insolventen Muster GmbH", "Muster GmbH Nichtigerklärung der Muster GmbH", "Muster GmbH in Liquidation", "Muster Verschmelzung abgelehnt GmbH", "Muster"]) {
      expect(read(`Verschmelzung mit der ${name}`), name).toBe("other");
    }
    const before = Date.now();
    for (const part of ["Verschmelzung mit der A GmbH ", "Verschmelzung mit der A & Co KG B AG ", "Einbringungsvertrag vom 01.01.2020 mit der A GmbH "]) expect(read(`${part.repeat(2000)}x`)).toBe("other");
    expect(Date.now() - before).toBeLessThan(2000);
  });
  it("Austria: a new kind of block, a new search status, a new date or case number", async () => {
    expect((await austrian(entry("Verschmelzungsvertrag vom 01.10.2026").replaceAll("RTS_DKZ50", "RTS_DKZ51"))).status).toBe("unknown");
    expect(austrianLegalSituation([], { searchMarker: NEW }).situation.category).toBe("other");
    expect((await austrian(ruling("KONKURS eröffnet"), ruling("Konkurs nach Sanierungsplan aufgehoben", "2026-12-01"))).status).toBe("active");
    expect((await austrian(ruling("KONKURS eröffnet"), entry("Konkurs nach Sanierungsplan aufgehoben", NEW))).status).toBe("unknown");
    expect((await austrian(ruling("KONKURS eröffnet"), entry("Konkurs nach Sanierungsplan aufgehoben", "2026-12-01", NEW))).status).toBe("unknown");
  });
});

describe("the sixth review", () => {
  it.each([
    ["Auflösung durch Gesellschafterbeschluss vom 01.02.2026", "dissolved"], ["Auflösung der Genossenschaft", "dissolved"], ["Auflösung der Privatstiftung", "dissolved"], ["Die Gesellschaft wird abgewickelt", "liquidation"],
    ["Die Gesellschaft ist aufgelöst und befindet sich in Liquidation", "dissolved"], ["Die Gesellschaft wurde aufgelöst", "dissolved"], ["Die Gesellschaft ist aufgrund der Eröffnung des Konkursverfahrens aufgelöst", "dissolved"],
    ["Die Gesellschaft ist gemäß § 39 FBG infolge rechtskräftiger Abweisung eines Antrages auf Eröffnung des Insolvenzverfahrens mangels kostendeckenden Vermögens aufgelöst", "dissolved"],
    ["Gemäß § 39 FBG infolge rechtskräftiger Abweisung eines Antrages auf Eröffnung des Insolvenzverfahrens mangels kostendeckenden Vermögens aufgelöst", "dissolved"],
    ["Die Gesellschaft wurde mit Gesellschafterbeschluss vom 01.02.2026 aufgelöst", "dissolved"], ["Die Gesellschaft ist gemäß § 1 AmtsLG aufgelöst", "dissolved"],
    ...["wurde nicht aufgelöst", "ist keineswegs aufgelöst", "ist infolge Gesellschafterbeschluss nicht mehr aufgelöst", "ist nach Aufhebung des Gesellschafterbeschlusses keinesfalls aufgelöst", "ist aufgelöst und wird fortgesetzt", "ist nicht aufgelöst und befindet sich in Liquidation",
      "wurde aufgelöst, der Auflösungsbeschluss wurde aufgehoben", "ist nach Fortsetzungsbeschluss vom 01.02.2026 nur vorläufig aufgelöst", "wird möglicherweise aufgelöst"].map((rest): [string, string] => [`Die Gesellschaft ${rest}`, "unknown"]),
    ["Die Auflösung der Gesellschaft wurde aufgehoben", "unknown"], ["Die Gesellschaft wurde aufgelöst; die Auflösung wurde aufgehoben", "unknown"], ["Die Gesellschaft wurde aufgelöst; Fortsetzung der Gesellschaft", "unknown"],
    ["Geschäftsaufsicht angeordnet", "unknown"], ["Löschung wegen Vermögenslosigkeit eingeleitet", "unknown"], ["Einbringungsvertrag vom 01.02.2026; die Gesellschaft ist in Liquidation", "liquidation"],
    ["Einbringungsvertrag vom 01.02.2026 die Gesellschaft ist in Liquidation", "unknown"],
    // Real wording from court decisions that is not harmless.
    ["Diese Gesellschaft wurde als übertragende Gesellschaft mit der Muster Beteiligungs GmbH (FN 999999 a) als übernehmender Gesellschaft verschmolzen.", "unknown"],
    ["Der Rechtsträger gilt als SCHEINUNTERNEHMEN", "unknown"], ["Generalversammlungsbeschluss vom 01.02.2026", "unknown"], ["Generalversammlungsbeschluss vom 01.02.2026 Auflösung der Gesellschaft", "dissolved"],
    ["Die Gesellschaft ist nicht aufgelöst", "unknown"], ["Verschmelzung mit der Muster GmbH die Gesellschaft ist aufgelöst Muster GmbH", "unknown"],
  ])("Austria: %s", async (text, status) => {
    expect((await austrian(entry(text))).status).toBe(status);
  });

  it.each(["Die Auflösung der Gesellschaft wurde aufgehoben.", "Der Auflösungsbeschluss wurde widerrufen.", "Aufhebung der Auflösung", "Die Gesellschaft ist nicht mehr aufgelöst.", "Die Gesellschaft gilt als nicht aufgelöst."])("Austria: dissolved, and in another entry: %s", async (text) => {
    expect((await austrian(entry("Die Gesellschaft wurde aufgelöst."), entry(text, "2026-12-01"))).status).toBe("unknown");
  });

  it("Austria: an entry that denies a dissolution does not hide an open bankruptcy", async () => {
    expect((await austrian(entry("KONKURS eröffnet"), entry("Die Gesellschaft ist nicht aufgelöst.", "2026-12-01"))).status).toBe("bankrupt");
  });

  it.each([
    ["Muster GmbH in Liquidation", "liquidation"], ["Muster GmbH in Liqu.", "liquidation"], ["Muster GmbH i.L.", "liquidation"], ["Muster in Liquidation GmbH", "liquidation"], ["Muster GmbH (in Abwicklung)", "liquidation"],
    ["Muster GmbH in Liquidation, Zweigniederlassung Wien", "liquidation"], ["Muster GmbH in Konkurs", "unknown"], ["Muster I.L. GmbH", "unknown"], ["Muster I.L. Handels GmbH", "active"], ["Muster GmbH I.L. Handel", "unknown"],
    ["Beratung in Liquidation und Konkurs GmbH", "active"], ["Muster Liquidationsverwertung GmbH", "active"], ["Muster GmbH", "active"],
  ])("Austria, no legal fact, the name is %s", async (name, status) => {
    expect((await austrianNamed(name)).status).toBe(status);
  });

  it("Austria: a current liquidator or insolvency administrator is not an ordinary officer", async () => {
    const officer = (role: string, from = "20261002") => `<ns6:FUN ns6:FKEN="XX" ns6:FKENTEXT="${role}" ns6:PNR=" ZZ"><ns6:FU_DKZ10 ns6:AUFRECHT="true" ns6:VNR="099"><ns6:DATVON>${from}</ns6:DATVON></ns6:FU_DKZ10></ns6:FUN>`;
    expect((await austrian(officer("LIQUIDATOR/IN"))).status).toBe("unknown");
    expect((await austrian(officer("INSOLVENZVERWALTER/IN"))).status).toBe("unknown");
    expect((await austrian(officer("PROKURIST/IN"))).status).toBe("active");
    // FN 230533 w still lists the administrator of its lifted case.
    const lifted = [ruling("KONKURS eröffnet"), ruling("Konkurs nach Sanierungsplan aufgehoben", "2026-12-01")];
    expect((await austrian(...lifted, officer("INSOLVENZVERWALTER/IN"))).status).toBe("active");
    expect((await austrian(...lifted, officer("INSOLVENZVERWALTER/IN", "20261210"))).status).toBe("unknown");
  });

  const opening = (w: string, struck?: string) => ({ data: "01.02.2019", nrWpisuWprow: w, nrWpisuWykr: struck });
  const approved = (w: string) => ({ opisSposobuZakonczeniaPostepowania: "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU", dataZakonczeniaPostepowania: "01.09.2019", nrWpisuWprow: w });
  const element = (openings: object[], ends: object[] = []) => ({ informacjaOOgloszeniuUpadlosci: openings, opisZakonczeniaProcesuUpadlosci: ends });
  it.each<[string, object[], string]>([
    ["62 struck by 64, opening 64, end 64", [element([opening("62", "64"), opening("64")], [approved("64")])], "unknown"],
    ["the same over three elements", [element([opening("62", "64")]), element([opening("64")]), element([], [approved("64")])], "unknown"],
    ["62 struck by 70, opening 64, end 70", [element([opening("62", "70"), opening("64")], [approved("70")])], "unknown"],
    ["62 struck by 64, opening 64, ends 64 and 70", [element([opening("62", "64"), opening("64")], [approved("64"), approved("70")])], "active"],
    ["openings 30 and 10 in one element, end 20 in the next", [element([opening("30"), opening("10")]), element([], [approved("20")])], "bankrupt"],
    ["openings 10 and 30 in one element, end 20 in the next", [element([opening("10"), opening("30")]), element([], [approved("20")])], "bankrupt"],
    ["openings 10 and 30 in one element, end 40 in the next", [element([opening("30"), opening("10")]), element([], [approved("40")])], "unknown"],
    ["openings 10 and 30 in two elements, end 40 in a third", [element([opening("10")]), element([opening("30")]), element([], [approved("40")])], "unknown"],
    ["openings 10 and 30 in two elements, ends 40 and 50 in a third", [element([opening("10")]), element([opening("30")]), element([], [approved("50"), approved("40")])], "active"],
    ["two ends in one element, an opening in another", [element([opening("10")], [approved("12"), approved("14")]), element([opening("13")])], "bankrupt"],
    ["an end with no opening before it", [element([], [approved("20")])], "unknown"],
  ])("Poland: %s", async (_name, postepowanieUpadlosciowe, status) => {
    for (const order of [postepowanieUpadlosciowe, [...postepowanieUpadlosciowe].reverse()]) {
      expect((await polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: order })).status).toBe(status);
    }
  });

  it("Poland: only the named date fields of an end are left out of its text", async () => {
    const end = { ...approved("12"), danePostanowienia: "NIEPRAWOMOCNE" };
    expect((await polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [element([opening("10")], [end])] })).status).toBe("unknown");
  });

  const from = (w: string) => ({ dataZawieszenia: "01.01.2019", nrWpisuWprow: w }), until = (w: string) => ({ dataWznowienia: "01.01.2020", nrWpisuWprow: w });
  it.each<[string, object[], string]>([
    ["two in one element, one resumption", [{ dataZawieszenia: [from("10"), from("20")], dataWznowienia: [until("30")] }], "unknown"],
    ["two elements, one resumption", [{ dataZawieszenia: [from("10")] }, { dataZawieszenia: [from("20")], dataWznowienia: [until("30")] }], "unknown"],
    ["two, both resumed", [{ dataZawieszenia: [from("10")], dataWznowienia: [until("15")] }, { dataZawieszenia: [from("20")], dataWznowienia: [until("30")] }], "active"],
    ["a resumption before the suspension", [{ dataZawieszenia: [from("20")], dataWznowienia: [until("15")] }], "unknown"],
  ])("Poland, suspensions: %s", async (_name, zawieszenieWznowienie, status) => {
    expect((await polish({ ...NO_DISSOLUTION, zawieszenieWznowienie })).status).toBe(status);
  });

  it.each([
    ["PRZYKŁAD W UPADŁOŚCI PROSTA SPÓŁKA AKCYJNA", "unknown"], ["PRZYKŁAD S.A. W UPADŁOŚCI OBEJMUJĄCEJ LIKWIDACJĘ MAJĄTKU", "unknown"], ["PRZYKŁAD SP. Z O.O. W UPADŁOŚCI Z MOŻLIWOŚCIĄ ZAWARCIA UKŁADU", "unknown"],
    ["PRZYKŁAD PROSTA SPÓŁKA AKCYJNA", "active"],
  ])("Poland, the name is %s", async (name, status) => {
    expect((await polish(NO_DISSOLUTION, registered, undefined, name)).status).toBe(status);
  });

  // Kinds as the register names them; the last two were seen only on companies that were removed.
  it.each([
    ["ROZWIĄZANIE", "dissolved"], ["ROZWIĄZANIE BEZ PRZEPROWADZENIA LIKWIDACJI", "dissolved"], ["ROZWIĄZANIE UNIEWAŻNIONE", "unknown"], ["ROZWIĄZANIE UCHYLONE", "unknown"],
  ])("Poland: rozwiazanieUniewaznienie says %s", async (okreslenieOkolicznosci, status) => {
    expect((await polish({ rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [{ okreslenieOkolicznosci, nrWpisuWprow: "9" }] } })).status).toBe(status);
  });
  it.each([
    ["PRZEJĘCIE INNEJ SPÓŁKI", "active"], ["POŁĄCZENIE", "active"], ["PRZEJĘCIE CZĘŚCI MAJĄTKU INNEJ SPÓŁKI W WYNIKU PODZIAŁU", "active"], ["WYDZIELENIE CZĘŚCI MAJĄTKU SPÓŁKI W WYNIKU PODZIAŁU", "active"],
    ["PRZEJĘCIE PRZEZ INNĄ SPÓŁKĘ", "unknown"], ["PRZEKSZTAŁCENIE W INNĄ SPÓŁKĘ HANDLOWĄ", "unknown"],
  ])("Poland: polaczeniePodzialPrzeksztalcenie says %s", async (okreslenieOkolicznosci, status) => {
    expect((await polish({ ...NO_DISSOLUTION, polaczeniePodzialPrzeksztalcenie: [{ okreslenieOkolicznosci: [{ okreslenieOkolicznosci, nrWpisuWprow: "9" }] }] })).status).toBe(status);
  });

  it("Poland: a court's security over the assets on a bankruptcy petition is not an ordinary entry", async () => {
    const row = { organWydajacy: "SĄD REJONOWY", sygnaturaSprawy: "GU 1/26", nrWpisuWprow: "9" };
    const section4 = (extra: object) => ({ zabezpieczenieMajatkuOddalenieWnioskuOUpadlosc: [{ zabezpieczenieMajatkuDluznikaWPostepowaniuUpadlosciowym: [{ ...row, ...extra }] }] });
    expect((await polish(NO_DISSOLUTION, registered, section4({}))).status).toBe("unknown");
    expect((await polish(NO_DISSOLUTION, registered, section4({ nrWpisuWykr: "11" }))).status).toBe("active");
  });

  it.each([
    ["KK", "Konkurs ej inledd"], ["KK", "Konkursbeslut undanröjt"], ["KK", "Konkurs nekad"], ["LI", "Likvidation ej beslutad"], ["LI", "Konkurs"], [undefined, "Rekonstruktion nekad"],
  ])("Sweden: code %s with the text %s is not a definite status", async (kod, klartext) => {
    expect((await swedish(procedure(kod, klartext))).status).toBe("unknown");
  });

  it.each([
    ["Eksempel Test ApS under tvangsopløsning ved skifteretten", "liquidation"], ["Eksempel Test under tvangsopløsning ved skifteretten ApS", "liquidation"], ["Eksempel Test ApS under tvangslikvidation", "liquidation"],
    ["Eksempel Test ApS i likv.", "liquidation"], ["Eksempel Test A/S i likv", "liquidation"], ["Hjælp i likv. og konkurs ApS", "active"],
  ])("Denmark: the name is %s", async (name, status) => {
    expect((await danish({ name })).status).toBe(status);
  });
});

describe("the KYB and invoice narratives see it", () => {
  const bankrupt: Array<[string, string, () => Promise<Output>]> = [
    ["danish-company-data", "Danish", () => danish({ creditbankrupt: true, creditstatus: 3 })],
    ["swedish-company-data", "Swedish", () => swedish(procedure("KK", "Konkurs"))],
    ["polish-company-data", "Polish", () => polish({ ...NO_DISSOLUTION, postepowanieUpadlosciowe: [bankruptcyOpened] })],
    ["austrian-company-data", "Austrian", () => austrian(entry("KONKURS eröffnet"))],
  ];
  const liquidating: typeof bankrupt = [
    ["danish-company-data", "Danish", () => danish({ name: "Eksempel Test ApS i likvidation" })],
    ["swedish-company-data", "Swedish", () => swedish(procedure("LI", "Likvidation"))],
    ["polish-company-data", "Polish", () => polish({ ...NO_DISSOLUTION, likwidacja: [{ otwarcieLikwidacji: [{ data: "01.10.2026", nrWpisuWprow: "10" }] }] })],
    ["austrian-company-data", "Austrian", () => austrian(entry("Die Gesellschaft befindet sich in Liquidation."))],
  ];
  const TRADES = "that does not settle whether the company still trades";
  const NOT_SAID = "but the record does not say whether the company is in bankruptcy or liquidation";
  const unsettled: Array<[string, string, () => Promise<Output>, "high" | "medium", string]> = [
    // An entry is there, but it does not decide the question.
    ["danish-company-data", "a decree", () => danish({ creditstatus: 1 }), "high", `The Danish register lists the registration as active, with an entry ${TRADES}.`],
    ["swedish-company-data", "a merger", () => swedish(procedure("FU", "Fusion")), "high", `The Swedish register lists the registration as active, with an entry ("Fusion") ${TRADES}.`],
    ["swedish-company-data", "a closed bankruptcy", () => swedish(procedure("KK", "Konkurs avslutad")), "high", `The Swedish register lists the registration as active, with an entry ("Konkurs avslutad") ${TRADES}.`],
    ["polish-company-data", "an unknown element", () => polish({ ...NO_DISSOLUTION, nowyRodzajPostepowania: [{ opis: "COŚ NOWEGO", nrWpisuWprow: "10" }] }), "high", `The Polish register lists the registration as active, with an entry ${TRADES}.`],
    ["polish-company-data", "a suspended business", () => polish({ ...NO_DISSOLUTION, zawieszenieWznowienie: [{ dataZawieszenia: [{ dataZawieszenia: "01.10.2026", nrWpisuWprow: "52" }], dataWznowienia: [] }] }),
      "medium", 'The Polish register lists the registration as active, with an entry ("zawieszenie działalności"): business suspended.'],
    ["polish-company-data", "a suspended business with a discontinued bankruptcy", () => polish({ ...NO_DISSOLUTION, zawieszenieWznowienie: [{ dataZawieszenia: [{ dataZawieszenia: "01.10.2026", nrWpisuWprow: "52" }], dataWznowienia: [] }],
      postepowanieUpadlosciowe: [{ ...bankruptcyOpened, opisZakonczeniaProcesuUpadlosci: [{ opisSposobuZakonczeniaPostepowania: "UMORZENIE POSTĘPOWANIA", nrWpisuWprow: "15" }] }] }),
      "high", 'The Polish register lists the registration as active, with an entry ("postępowanie upadłościowe"): an earlier bankruptcy case that was discontinued, not completed.'],
    ["polish-company-data", "a suspended business with an entry that is not read", () => polish({ ...NO_DISSOLUTION, zawieszenieWznowienie: [{ dataZawieszenia: [{ dataZawieszenia: "01.10.2026", nrWpisuWprow: "52" }], dataWznowienia: [] }],
      nowyRodzajPostepowania: [{ opis: "COŚ NOWEGO", nrWpisuWprow: "10" }] }), "high", `The Polish register lists the registration as active, with an entry ${TRADES}.`],
    ["austrian-company-data", "a coded entry without text", () => austrian(entry("")), "high", "The Austrian register shows an entry: a register entry with no text that can be read."],
    ["austrian-company-data", "interim measures", () => austrian(entry("Einstweilige Vorkehrungen")), "high", `The Austrian register shows an entry ("Einstweilige Vorkehrungen") ${TRADES}.`],
    // The source gave nothing to read: a gap in the data, not a finding about the company.
    ["danish-company-data", "no bankruptcy field", () => danish({ creditbankrupt: null }), "medium", `The Danish register lists the registration as active, ${NOT_SAID}.`],
    ["swedish-company-data", "a list that failed to load", () => swedish({ fel: { typ: "OTILLGANGLIG" } }), "medium", `The Swedish register lists the registration as active, ${NOT_SAID}.`],
    ["polish-company-data", "no section 6", () => polish(undefined), "medium", `The Polish register lists the registration as active, ${NOT_SAID}.`],
    ["swedish-company-data", "no registration status", () => swedish(null, { verksamOrganisation: null }), "medium", "The Swedish register record does not say whether the company is still registered."],
    ["polish-company-data", "no registration entry", () => polish(NO_DISSOLUTION, []), "medium", "The Polish register record does not say whether the company is still registered."],
  ];
  const healthy: typeof bankrupt = [
    ["danish-company-data", "Danish", () => danish()],
    ["swedish-company-data", "Swedish", () => swedish(null)],
    ["polish-company-data", "Polish", () => polish(NO_DISSOLUTION)],
    ["austrian-company-data", "Austrian", () => austrian()],
  ];

  it.each([...bankrupt, ...liquidating])("%s: a %s proceeding is flagged without asking a model", async (slug, country, lookup) => {
    const company = await lookup();
    for (const context of ["kyb", "invoice_fraud"]) {
      const output = await narrate(slug, company, context);
      expect(output.risk_level).toBe("high");
      expect(output.passed_checks).not.toContain(slug.replace(/-/g, " "));
      expect(output.flags).toEqual([expect.objectContaining({ source_check: slug, severity: "high" })]);
      expect(output.flags[0].finding).toMatch(new RegExp(`^The ${country} company registry lists this company as .*(bankrupt|liquidation)`));
    }
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it.each(unsettled)("%s: %s is stated as the register has it", async (slug, _name, lookup, severity, finding) => {
    const output = await narrate(slug, await lookup());
    expect(output).toMatchObject({ risk_level: severity, risk_score: severity === "high" ? 75 : 50 });
    expect(output.flags).toEqual([expect.objectContaining({ source_check: slug, severity, finding })]);
    expect(JSON.stringify(output.flags)).not.toMatch(/not (?:confirm|establish)/);
    expect(messageCreate).not.toHaveBeenCalled();
  });

  it("a gap in the register data does not lower a sanctions match or a failed validation", async () => {
    const company = await danish({ creditbankrupt: null });
    const assess = (other: Record<string, unknown>) => run("risk-narrative-generate", { context: "kyb", check_results: { "danish-company-data": company, ...other } });
    expect((await assess({ "sanctions-check": { is_sanctioned: true } })).risk_level).toBe("critical");
    expect((await assess({ "vat-validate": { valid: false } })).risk_level).toBe("high");
  });

  it.each(healthy)("%s: a healthy %s company raises no flag and goes to the model as before", async (slug, _country, lookup) => {
    expect(await narrate(slug, await lookup())).toMatchObject({ risk_level: "none", flags: [] });
    expect(messageCreate).toHaveBeenCalledOnce();
  });
});

describe("the whole table of readings", () => {
  const DK_NAMES = { plain: "Eksempel ApS", likvidation: "Eksempel ApS i likvidation", konkurs: "Eksempel ApS under konkurs", rekonstruktion: "Eksempel ApS under rekonstruktionsbehandling", kort: "Eksempel ApS under rekonstruktion", tvang: "Eksempel ApS under tvangsopløsning" };
  // Columns: creditstatus null, 1 (decree), 2 (decree lifted), 3 (bankrupt), 9 (not documented).
  it.each<[keyof typeof DK_NAMES, boolean | null, LegalSituationCategory[]]>([
    ["plain", false, ["normal", "other", "normal", "other", "other"]],
    ["plain", true, ["bankruptcy", "bankruptcy", "other", "bankruptcy", "bankruptcy"]],
    ["plain", null, ["unknown", "other", "unknown", "bankruptcy", "other"]],
    ["likvidation", false, ["liquidation", "other", "liquidation", "other", "other"]],
    ["likvidation", true, ["bankruptcy", "bankruptcy", "other", "bankruptcy", "bankruptcy"]],
    ["likvidation", null, ["liquidation", "other", "liquidation", "bankruptcy", "other"]],
    ["konkurs", false, ["other", "other", "other", "other", "other"]],
    ["konkurs", null, ["bankruptcy", "bankruptcy", "other", "bankruptcy", "bankruptcy"]],
    ["rekonstruktion", false, ["reorganisation", "other", "reorganisation", "other", "other"]],
    ["kort", false, ["reorganisation", "other", "reorganisation", "other", "other"]],
    ["tvang", false, ["liquidation", "other", "liquidation", "other", "other"]],
  ])("Denmark: %s name, creditbankrupt %s", (name, creditbankrupt, expected) => {
    expect([null, 1, 2, 3, 9].map((creditstatus) => danishLegalSituation({ name: DK_NAMES[name], creditbankrupt, creditstatus }).category)).toEqual(expected);
  });

  it.each<[string | undefined, string | null, LegalSituationCategory]>([
    ["KK", "Konkurs", "bankruptcy"], ["KK", null, "bankruptcy"], ["kk", "", "bankruptcy"], [undefined, "Konkurs inledd", "bankruptcy"],
    ["LI", "Likvidation", "liquidation"], ["LI", null, "liquidation"], [undefined, "Likvidation beslutad", "liquidation"],
    [undefined, "Företagsrekonstruktion", "reorganisation"],
    ["KK", "Konkurs avslutad", "other"], ["KK", "Konkurs upphävd", "other"], ["KK", "Konkursen har hävts", "other"], ["KK", "Konkurs avskriven", "other"],
    ["LI", "Likvidation avslutad", "other"], ["LI", "Likvidation upphörd", "other"], [undefined, "Företagsrekonstruktion upphörd", "other"],
    [undefined, "Ansökan om konkurs", "other"], ["FU", "Fusion", "other"], ["ZZ", null, "other"], [undefined, null, "other"],
  ])("Sweden: code %s, text %s", (kod, klartext, expected) => {
    expect(swedishLegalSituation(procedure(kod, klartext)).category).toBe(expected);
  });

  const at = "10", end = "12";
  const opened = { nrWpisuWprow: at, organWydajacy: "SĄD" }, closed = { nrWpisuWprow: end, data: "02.12.2026", opis: "ZAKOŃCZENIE PRZEZ ZATWIERDZENIE UKŁADU" };
  it.each<[string, Record<string, unknown>, LegalSituationCategory]>([
    ["postepowanieUpadlosciowe open", { postepowanieUpadlosciowe: [{ informacjaOOgloszeniuUpadlosci: [opened] }] }, "bankruptcy"],
    ["postepowanieUpadlosciowe closed", { postepowanieUpadlosciowe: [{ informacjaOOgloszeniuUpadlosci: [opened], opisZakonczeniaProcesuUpadlosci: [closed] }] }, "normal"],
    ["postepowanieUpadlosciowe closed, then a new one", { postepowanieUpadlosciowe: [
      { informacjaOOgloszeniuUpadlosci: [opened], opisZakonczeniaProcesuUpadlosci: [closed] }, { informacjaOOgloszeniuUpadlosci: [{ ...opened, nrWpisuWprow: "14" }] }] }, "bankruptcy"],
    ["likwidacja open", { likwidacja: [{ otwarcieLikwidacji: [opened] }] }, "liquidation"],
    ["likwidacja closed, still registered", { likwidacja: [{ otwarcieLikwidacji: [opened], zakonczenieLikwidacji: [closed] }] }, "other"],
    ["restructuring open", { [RESTRUCTURING]: [{ [RESTRUCTURING_OPENED]: [{ ...opened, rodzajPostepowania: "POSTĘPOWANIE SANACYJNE" }] }] }, "reorganisation"],
    ["orderly liquidation open", { [RESTRUCTURING]: [{ [RESTRUCTURING_OPENED]: [{ ...opened, rodzajPostepowania: "UPORZĄDKOWANA LIKWIDACJA" }] }] }, "liquidation"],
    ["restructuring closed", { [RESTRUCTURING]: [{ [RESTRUCTURING_OPENED]: [opened] }, { [RESTRUCTURING_CLOSED]: [closed] }] }, "normal"],
    ["rozwiazanie", { rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "ROZWIĄZANIE", nrWpisuWprow: at }] } }, "dissolution"],
    ["rozwiazanie revoked", { rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "ROZWIĄZANIE UCHYLONE", nrWpisuWprow: at }] } }, "other"],
    ["uniewaznienie", { rozwiazanieUniewaznienie: { okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "UNIEWAŻNIENIE", nrWpisuWprow: at }] } }, "other"],
    ["merger, division or conversion", { polaczeniePodzialPrzeksztalcenie: [{ okreslenieOkolicznosci: [{ okreslenieOkolicznosci: "POŁĄCZENIE", nrWpisuWprow: at }] }] }, "normal"],
    ["an element not on the list", { cosNowego: [{ opis: "X", nrWpisuWprow: at }] }, "other"],
    ["an empty section", {}, "normal"],
  ])("Poland: %s", (_name, section, expected) => {
    expect(polishLegalSituation(section).category).toBe(expected);
  });

  it.each<[string, LegalSituationCategory]>([
    ["KONKURS eröffnet", "bankruptcy"], ["Konkursverfahren eröffnet", "bankruptcy"],
    ["Bezeichnung des Sanierungsverfahrens in Konkursverfahren geändert", "bankruptcy"],
    ["Bezeichnung des Konkursverfahrens in Sanierungsverfahren geändert", "other"],
    ["Sanierungsverfahren ohne Eigenverwaltung eröffnet", "reorganisation"], ["Ausgleichsverfahren eröffnet", "reorganisation"],
    ["Insolvenzverfahren eröffnet", "other"], ["Konkurs aufgehoben", "other"], ["Konkursverfahren eingestellt", "other"], ["Insolvenzverfahren aufgehoben", "other"],
    ["Konkurs nach Zwangsausgleich aufgehoben", "normal"], ["Konkurs nach Ausgleich aufgehoben", "normal"], ["Der Konkurs ist infolge rechtskräftiger Bestätigung des Sanierungsplans aufgehoben.", "normal"],
    ["Konkurs mit Einverständnis der Gläubiger aufgehoben", "normal"], ["Insolvenzverfahren mit Zustimmung aller Insolvenzgläubiger gemäß § 123b IO aufgehoben", "normal"],
    ["Aufhebung des Konkurses nach Bestätigung des Sanierungsplans", "normal"], ["Handelsgericht Wien Konkurs aufgehoben nach Zwangsausgleich am 01.10.2026", "normal"],
    ["Konkurs nach Bestätigung des Sanierungsplans aufgehoben".normalize("NFD"), "normal"], ["Konkurs nicht aufgehoben".normalize("NFD"), "other"],
    ["Sanierungsverfahren aufgehoben", "normal"], ["Sanierungsverfahren nach Sanierungsplan aufgehoben", "normal"], ["Ausgleichsverfahren aufgehoben", "normal"],
    ["Konkurs nach Sanierungsplan nicht aufgehoben", "other"], ["Sanierungsverfahren nicht aufgehoben", "other"], ["Antrag auf Aufhebung des Sanierungsverfahrens", "other"],
    ["Sanierungsverfahren aufgehoben, nicht rechtskräftig", "other"], ["Sanierungsverfahren wegen Vermögenslosigkeit aufgehoben", "other"], ["Konkurs wegen Vermögenslosigkeit aufgehoben", "other"],
    ["Konkurs nach Ablehnung des Sanierungsplans aufgehoben", "other"], ["Konkurs ohne Sanierungsplan aufgehoben", "other"], ["Aufhebung der Bestätigung des Sanierungsplans im Konkurs", "other"],
    ["Konkurs nach Sanierungsplan aufgehoben, Rekurs erhoben", "other"], ["Konkurs nach Sanierungsplan und Schlussverteilung aufgehoben", "other"], ["Sanierungsverfahren eingestellt", "other"],
    ["Die Gesellschaft wird nicht fortgesetzt.", "other"], ["Antrag auf Fortsetzung der Gesellschaft", "other"], ["Verschmelzung mit der Muster GmbH; Konkurs aufgehoben", "other"], ["Konkursverfahren beendet", "other"],
    ["Antrag auf Eröffnung des Konkursverfahrens", "other"], ["Konkurs mangels Masse nicht eröffnet", "other"], ["Zahlungsunfähigkeit", "other"],
    ["Einstweilige Vorkehrungen aufgehoben", "other"], ["Eigenverwaltung entzogen im Sanierungsverfahren", "other"],
    ["Die Gesellschaft befindet sich in Liquidation.", "liquidation"], ["Abwicklung", "liquidation"], ["Liquidation beendet", "other"],
    ["Die Gesellschaft ist aufgelöst.", "dissolution"], ["Die Gesellschaft wird fortgesetzt.", "normal"], ["Verschmelzungsvertrag", "normal"],
    ["Konkurs aufgehoben, Sanierungsverfahren eröffnet", "other"], ["Das am 01.10.2026 eröffnete Konkursverfahren ist aufgehoben", "other"],
    ["Konkurs mangels kostendeckenden Vermögens aufgehoben", "other"], ["Konkurs mangels Vermögens eingestellt", "other"],
    ["Konkurs nach Schlussverteilung aufgehoben", "other"], ["Insolvenzverfahren nach Verteilung des Vermögens aufgehoben", "other"],
    ["Konkurs gemäß § 123a IO aufgehoben", "other"], ["Konkurs nach Sanierungsplan gemäß § 152b IO aufgehoben", "normal"],
    ["Firma geändert in Muster Abwicklungsgesellschaft mbH", "normal"], ["Die Gesellschaft befindet sich in Abwicklung", "liquidation"],
    ["Umwandlung in Konkurs", "bankruptcy"], ["Umwandlung des Sanierungsverfahrens in ein Konkursverfahren", "bankruptcy"], ["Antrag auf Umwandlung in Konkurs", "other"],
    ["Umwandlung in eine Aktiengesellschaft", "normal"],
    ["Abwickler bestellt", "liquidation"], ["Liquidator bestellt", "liquidation"], ["Liquidator abberufen", "other"],
    ["Reorganisationsverfahren eingeleitet", "reorganisation"], ["Reorganisationsverfahren aufgehoben", "normal"], ["Nichtigerklärung der Gesellschaft", "other"],
    ["Konkurs über das Vermögen des Gesellschafters eröffnet", "other"], ["Konkurs über das Vermögen der Komplementärin eröffnet", "other"],
    ["Auflösung der Gesellschaft", "dissolution"], ["Auflösung der Gesellschaft widerrufen", "other"],
    ["Verschmelzung mit der Muster GmbH in Liquidation", "other"], ["Spaltungs- und Übernahmsvertrag mit der Muster Liquidationsverwertung GmbH", "normal"],
    ["Verschmelzung mit der Muster GmbH; Konkurs eröffnet", "bankruptcy"],
  ])("Austria: %s", (text, expected) => {
    expect(austrianLegalSituation([{ code: null, date: "2026-10-01", reference: null, text }]).situation.category).toBe(expected);
  });

  it("only the four definite categories give a proceeding status, and only on an open registration", () => {
    const categories: LegalSituationCategory[] = ["normal", "bankruptcy", "liquidation", "dissolution", "reorganisation", "ceased", "other", "unknown"];
    const row = (registration: string) => categories.map((category) => statusFromSituation(registration, category));
    expect(row("active")).toEqual(["active", "bankrupt", "liquidation", "dissolved", "restructuring", "unknown", "unknown", "unknown"]);
    expect(row("unknown")).toEqual(["unknown", "bankrupt", "liquidation", "dissolved", "restructuring", "unknown", "unknown", "unknown"]);
    for (const closedRegistration of ["ceased", "deregistered", "dissolved"]) expect(new Set(row(closedRegistration))).toEqual(new Set([closedRegistration]));
  });
});
