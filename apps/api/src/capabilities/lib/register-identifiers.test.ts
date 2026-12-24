/**
 * The name in a "company name or number" field. When a number stands in the
 * text, only what is clearly a company name beside it may be screened: a
 * skipped name is disclosed, a screened number reads as clean.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DE_COMPANY_ID_RE, DE_REGISTER_NUMBER_RE, germanNumberIn, isPlaceholderName, nameInText, normaliseEsIdentifier, normaliseFnr } from "./register-identifiers.js";
import { SOLUTIONS } from "../../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../../db/kyb-solution-builders.js";
import { findCik } from "../us-company-data.js";
import { findCro } from "../irish-company-data.js";
import { findRegistryNumber } from "../canadian-company-data.js";
import { getExecutor } from "../index.js";
import "../singapore-company-data.js";
import { EHRAID_RE, UID_RE } from "../providers/swiss-company-data.js";

/** Numbers with nothing that is clearly a company name, grouped by the country that issues them. No register may give a name for one. */
const NUMBERS: Record<string, string[]> = {
  german: [
    "HRB 12345", "hrb12345", "HRB 12345 B", "HRB12345B", "HRB 12345, Amtsgericht Charlottenburg", "Amtsgericht München HRB 12345",
    "HRB 12345 (Amtsgericht München)", "HRB 12345 / Amtsgericht München", "Registergericht München HRB 12345", "HRB 12345 Amtsgericht Weiden i.d. OPf.",
    "HRB 2001 Amtsgericht Landsberg a. Lech", "HRB 12345, AG München", "AG München HRB 12345", "München HRB 12345", "HRB 12345 Berlin (Charlottenburg)",
    "HRB-12345", "HRB: 12345", "HRB Nr. 12345", "HRB Nr 12345 B", "HR B 12345", "HRB 12.345", "HRB 12 345", "Handelsregister HRB 12345",
    "Handelsregisternummer: HRB 12345", "Reg. No. HRB 12345", "DEK1101R.HRB12345", "DE-HRB-F1103-267645", "DE123456789", "DE 123 456 789",
    "USt-IdNr.: DE123456789", "123456789", "143/123/12345", "Umsatzsteuer-ID: DE123456789", "DE123456789 (USt-IdNr.)", "HRB 12345 Germany", "Deutschland, HRB 12345",
    "Umsatzsteuer-Identifikationsnummer DE123456789", "Handelsregister Berlin HRB 12345", "VR 4711 Amtsgericht Köln",
    "Handelsregister-Nr. HRB 12345 beim Amtsgericht Frankfurt am Main, Deutschland",
    "ABCDEFGHJKLMNPQRST44", "LEI ABCDEFGHJKLMNPQRST44", "AG Hagen GmbH HRB 6684", "Muster, SE Wien, HRB 6684", "AG Hagen HRB 6684", "HRB 6684, AG Hagen", "HRB 6684 AG Hagen", "Eingetragen beim Amtsgericht München unter HRB 6684", "Amtsgericht München · HRB 6684", "HRB 6684.",
    "\u202AHRB 6684\u202C", "Registernr. HRB 6684", "Handelsregister Abt. B Nr. 6684", "HR München B 6684", "HRB 12345, USt-IdNr. DE129273398", "DE129273398 HRB 12345",
    "HRB 12345 / HRA 54321", "HRB 12345 und DE129273398", "HRB 12345, Amtsgericht München, AG", "H\u0052\u0412 6684",
  ],
  austrian: [
    "FN 93363 z", "FN 93363z", "FN: 93363 z", "FN-93363z", "93363z", "093363Z", "fn 123 a", "Firmenbuchnummer 93363 z", "Firmenbuch FN 93363 z",
    "FN 93363 z, Handelsgericht Wien", "FN 93363 z HG Wien", "ATU12345678", "UID: ATU12345678",
    "UID-Nr. ATU12345678", "FN-Nr. 93363z", "FN-Nr. 3363z", "FN 93363 z Landesgericht Linz", "ATU12345678 Handelsgericht Wien",
    "FN 93363z, HG Wien, UID ATU14189108", "FB-Nr. 93363z", "Firmenbuchnummer 1234a", "FN 93363 z Wien",
  ],
  irish: ["249885", "CRO 249885", "C.R.O. 249885", "Company number: 249885", "Reg. No. 249885", "Registered number 249885", "#249885", "IE249885", "IE 249885", "IE1234567T", "249885 Ireland", "249885, Ireland"],
  spanish: ["A15075062", "ES-A15075062", "a-15.075.062", "ESA15075062", "B1234567J", "CIF A15075062", "C.I.F. A15075062", "CIF núm. A39000013", "CIF A39000013, Madrid"],
  swiss: ["CHE-123.456.789", "CHE123456789", "CHE-123.456.789 MWST", "CHE-123.456.789/MWST", "CHE-123.456.789 HR", "CHE-123.456.789 TVA", "CH-020.3.020.910-7", "1024873",
    "MWST-Nr. CHE-123.456.789", "UID-Nr. CHE-123.456.789", "TVA CHE-123.456.789", "CHE-123.456.789 (MWST)", "Numéro TVA: CHE-123.456.789", "UID CHE-123.456.789 Schweiz",
    "Unternehmens-Identifikationsnummer CHE-105.909.036", "CHE-105.909.036 Zürich"],
  us: ["12-3456789", "0000320193", "320193", "CIK 0000320193", "CIK0000320193", "EIN 12-3456789", "EIN #12-3456789", "Tax ID: 12-3456789",
    "Employer Identification Number 12-3456789", "EIN 12-3456789 (United States)",
    "Federal Tax ID 94-2404110", "Taxpayer ID: 94-2404110", "Taxpayer Identification Number 94-2404110", "CIK 320193, EIN 94-2404110"],
  canadian: ["1234567", "123456-7", "123456789 RC0001", "123456789RT0001", "BN 123456789", "Corp. No. 1234567", "Business Number 123456789RC0001 Canada",
    "GST/HST 847871746RT0001", "Numéro d'entreprise 847871746", "Ontario Corporation Number 1234567", "1234567 Canada"],
  singapore: [
    "197200078R", "197200078r", "1972 00078 R", "UEN 197200078R", "UEN: 197200078R", "UEN197200078R", "(197200078R)", "Co. Reg. No. 197200078R",
    "GST Reg No. M90367177A", "52812345A", "T09LL0001B", "S12345678A",
    "197200078R (Singapore)", "ACRA UEN 197200078R",
    "Unique Entity Number 197200078R", "Unique Entity Number (UEN): 197200078R", "200312345Z & 201212345K",
  ],
  other: [
    // The number the United States gives its suppliers: twelve letters and digits.
    "UEI ABCDEFGHJ2K3", "UEI: ABCDEFGH2K4M", "UEI#ABCDE2FGHJKL",
    "SC123456", "SE556012579001", "OrgNr AB 5560125790", "Sociedad SA A39000013", "GB123456789", "KRS 0000019193", "Org.nr 556703-7485", "NL803441526B01", "ABN 51 824 753 556",
    "5493001KJTIIGC8Y1R12", "HWUPKR0MPOU8FGXBT394", "12345678", "12 345 678",
    "SC123456 (Scotland)", "VAT registration no. GB 123 4567 89", "NIF: A15075062 España", "Company No. 249885 Ireland",
    // A label that names the register, or says "company number", leaves no doubt, however short the number is.
    "Company No. 5", "Company no. 123", "CRO 3049", "CIK 1750", "UEN 123", "File number 1234", "State file number 1234567", "IRS EIN 1234", "Incorporation number 1234567",
    "HRB-Nr. 12345", "Handelsregister B 12345", "Handelsregister B 77", "Handelsregister Abteilung B 12345", "Companies House 123", "Companies House 01234567",
    "Registered in Ireland 3049", "Registered in Ireland No. 3049", "Registered in England and Wales 1234", "N° 1234567", "St.-Nr. 143/123/12345",
    // Quotes, "=", separators and characters that nobody sees.
    "\"197200078R\"", "'197200078R'", "“HRB 12345”", "«HRB 12345»", "UEN=197200078R", "UEN|197200078R", "UEN_197200078R", "1972\u200B00078R", "\uFEFFHRB 12345",
    "RCS Paris B 542 051 180", "Germany 12345678", "Berlin 12345", "Company 12345678", "12345 GmbH", "Tax Number Ltd 12345678", "AG 2000000",
  ],
};
/** Names with digits and no register number: they are used as they stand. */
const NAMES = [
  "3M Company", "1&1", "1&1 AG", "Forever 21", "7-Eleven", "99 Bikes", "20th Century Studios", "360 Holdings Ltd", "2020 Capital 2030",
  "1234567 Canada Inc.", "123456 B.C. Ltd.", "12345678 Ontario Ltd", "9123-4567 Québec inc.", "O2", "S7", "A1 Telekom Austria AG", "B12 Studio", "Studio 54", "Area 51 GmbH",
  "RO 2000", "VR Bank 2000 eG", "FN Herstal", "FN 2000 Digital GmbH", "UEN Technologies", "LEI Partners", "Nr. 5 Chanel", "N°5", "Nr. 1", "Number 10", "No 1 Traveller",
  "EIN 1", "Vat 69", "Boeing 747", "HOLDINGCOMPANYLTDX20", "Starbucks", "CHE Guevara Bar", "Siemens AG", "三井物産", "1С", "HRB TREUHAND GMBH", "MWST Beratung GmbH",
  "VAT IT Solutions 24", "ID Logistics", "Amtsgericht Köln", "Germany", "Tax Number", "Company 3", "House 12", "File 13", "Company number one", "Handelsregister B Verlag",
  // The number stands directly before the name, or inside it.
  "11880 Solutions AG", "11880 Internet Services AG", "90210 Holdings LLC", "100000 Watt Theater GmbH", "1 000 000 Idées SARL", "24/7 365 Services Ltd", "365 24 7 Cleaning Ltd",
  "2000 2001 Fund LP", "1234567 Ontario Inc. o/a Example Foods", "10000 Cake Holdings", "100,000 Strong Foundation", "12345 Holding GmbH", "Studio 54321 GmbH", "Fonds 12345 GmbH",
  "Windpark 2020 2021 GmbH", "Solarpark 100 200 GmbH & Co. KG", "SPV 20201 B.V.", "Vorratsgesellschaft 12345 mbH", "Blitz 21-345 GmbH", "Example 401(k) Plan 12345 LLC",
  // The year and series of a fund or trust.
  "Example Funding Trust 2006-12", "Example 2008-2009 Trust", "Mortgage Trust 2007-HE1", "Example Series 2019-10 LLC", "Beteiligungs GmbH 2019/2020", "Example Trust 2006/12",
  "1-800-FLOWERS", "23andMe", "Pier 1 Imports", "L'Oréal", "GSR 2000 Beteiligungs GmbH", "Kulturhauptstadt 2025",
];
/** A number and a company name with its legal form. */
const BESIDE: [string, string][] = [
  ["Novartis AG CHE-103.867.266", "Novartis AG"], ["CHE-123.456.789 Novartis AG", "Novartis AG"], ["Apple Inc EIN 94-2404110", "Apple Inc"], ["Example Foods Inc UEI ABCDEFGHJ2K3", "Example Foods Inc"], ["SAP SE, USt-ID DE143454214", "SAP SE"],
  ["HRB 719915 SAP SE USt-ID DE143454214", "SAP SE"], ["HRB 6684 Siemens AG", "Siemens AG"], ["Siemens AG HRB 6684", "Siemens AG"], ["HRB 12345 Müller GmbH", "Müller GmbH"],
  ["Acme GmbH (HRB 1234)", "Acme GmbH"], ["Siemens AG, HRB 6684, Amtsgericht München", "Siemens AG"], ["HRB 6684, Amtsgericht München, Siemens AG", "Siemens AG"],
  ["Firma Müller GmbH, HRB 12345", "Müller GmbH"], ["Example Trading Pte. Ltd. 197200078R", "Example Trading Pte. Ltd."], ["Banco Ejemplo, S.A., CIF A39000013", "Banco Ejemplo S.A."],
  ["Banco Ejemplo, S.A. - CIF A39000013", "Banco Ejemplo S.A."], ["Deutsche Beispiel AG HRB 6684", "Deutsche Beispiel AG"], ["Muster, AG, CHE-103.867.266", "Muster AG"], ["Example Foods, Inc. (CIK 320193)", "Example Foods Inc."], ["1&1 AG HRB 6684", "1&1 AG"], ["Siemens\u200B AG HRB 6684", "Siemens AG"], ["Example Ltd, Example Ltd 249885", "Example Ltd"],
  ["Example Ltd 249885", "Example Ltd"],
  ["HRB 12345 Muster Grundstücks GmbH & Co. Objekt KG", "Muster Grundstücks GmbH & Co. Objekt KG"],
  // Two numbers, and neither can start the name: a tax number, a number in groups, one with its label, a postcode.
  ["CIK 320193 12-3456789 Example Foods Inc", "Example Foods Inc"], ["ABN 51 824 753 556 Example Foods Pty Ltd", "Example Foods Pty Ltd"],
  ["CIK 320193, EIN 123456789 Example Foods Inc", "Example Foods Inc"], ["HRB 12345, 80333 München, Example GmbH", "Example GmbH"],
  // A number of the name stays, the register's number goes.
  ["11880 Solutions AG, HRB 79150 Köln", "11880 Solutions AG"], ["HRB 79150 | 11880 Solutions AG", "11880 Solutions AG"], ["11880 Solutions AG (HRB 79150)", "11880 Solutions AG"],
  ["11880 Solutions AG HRB 79150", "11880 Solutions AG"], ["11880 Solutions GmbH 55555", "11880 Solutions GmbH"], ["90210 Holdings, LLC, CIK 1234567", "90210 Holdings LLC"], ["1,000,000 Dreams Inc, CIK 1234567", "1.000.000 Dreams Inc"], ["Example 401(k) Plan 12345 LLC, CIK 1234567", "Example 401(k) Plan 12345 LLC"],
  ["Studio 54321 GmbH, HRB 1234", "Studio 54321 GmbH"], ["Example Funding Trust 2006-12, CIK 1234567", "Example Funding Trust 2006-12"], ["1234567 Canada Inc., BN 123456789", "1234567 Canada Inc."],
  ["CRO: 249885 Example Ltd", "Example Ltd"], ["249885 Example Ltd (CRO)", "Example Ltd"], ["249885 Example Ltd CRO", "Example Ltd"], ["Company number (CRO), 249885 Example Ltd", "Example Ltd"], ["80333 München, Example GmbH", "Example GmbH"],
  ["DE 143454214 SAP SE", "SAP SE"], ["CHE 103867266 Novartis AG", "Novartis AG"], ["ATU 12345678 Muster GmbH", "Muster GmbH"], ["ES A15075062 Banco Ejemplo SA", "Banco Ejemplo SA"], ["249885, Example Ltd", "Example Ltd"], ["12-3456789 / Example Foods Inc", "Example Foods Inc"], ["Example Foods Inc 2006123", "Example Foods Inc"],
];
/** A number, and words that may be a name: nothing is screened, and the caller is told to send the name alone. */
const UNCLEAR = [
  "11880 Solutions AG, Example GmbH, HRB 79150", "80333 München GmbH, Example GmbH", "11880 Solutions AG, 90210 Holdings LLC",
  "HRB 12345 Acme Holding", "HRB 12345 Max Mustermann", "HRA 1234 Schmidt", "AG Weser HRB 1234", "HRB 12345 GmbH", "Acme Foods 197200078R", "Banco Ejemplo, CIF A39000013",
  "HRB 12345 B Braun SE", "HRB 12345 Amtsgericht München Siemens AG", "Siemens AG München HRB 6684", "Beispiel AG, Muster GmbH, HRB 6684", "The 24681012 Company",
  "Canada Inc. 249885", "Tax Number Ltd 12345678", "Limited Company 249885", "a Delaware corporation 1234567", "Delaware LLC, file number 1234567", "New York Inc 249885", "Swiss AG CHE-103.867.266", "German GmbH, HRB 6684", "A AG HRB 6684",
  // Words for a type of company, with a number.
  "Domestic Limited Liability Company 1234567", "Exempt Private Company Limited by Shares 197200078R", "Designated Activity Company 249885", "Unlimited Company 249885", "Dissolved Company 249885", "Professional Corporation 1234567", "Gesellschaft mit beschränkter Haftung GmbH HRB 12345",
  "Foreign Profit Corporation 1234567",
  "Domestic Nonprofit Corporation 1234567", "Public Listed Company 197200078R", "Sociedad Limitada SL B12345674", "Sociedad Anónima S.A. A39000013", "Eingetragener Verein e.V. VR 12345",
  "Holding Company 12345678", "Our Company 249885", "Unknown Company 249885", "N/A Ltd 12345678", "TBD GmbH HRB 12345", "HRB 12345 Kapitalgesellschaft AG", "Rechtsform GmbH, HRB 12345", "Entity Type Corporation 1234567",
  // The number is marked as one, or belongs to nothing that is clearly a name.
  // Two numbers before the name: the second can be its first word, and without it the text names another company.
  "HRB 12345 11880 Solutions AG", "HRB 12345 11880 Internet Services AG", "11880 Solutions AG 90210 Holdings LLC", "CIK 1234567 90210 Holdings LLC", "1234567 90210 Holdings LLC", "CRO 249885 11880 Solutions Ltd",
  "UEN 197200078R 11880 Solutions Pte Ltd", "CHE-123.456.789 11880 Solutions AG", "BN 123456789 1234567 Canada Inc.", "HRB 12345 54321 Studio GmbH", "HRB 12345 11880 Solutions AG 54321",
  // The number stands inside the name: the part before it is another company.
  "Muster Grundstücks GmbH & Co. Objekt 12345 KG", "Muster Grundstücks GmbH & Co. Objekt 12345 KG, HRB 54321", "HRB 54321 Muster Grundstücks GmbH & Co. Objekt 12345 KG",
  "Company Registration 249885 Ltd", "Tax Number 12345678 Ltd", "UID 12345 GmbH", "197200078 R Example Pte Ltd", "Beispiel AG 12345 Muster GmbH", "249885 Irish Company", "Trust 2006-12", "2019/2020", "90210 Beverly Hills",
];
const COUNTRIES = ["german", "austrian", "irish", "spanish", "swiss", "us", "canadian", "singapore"];

describe.each(COUNTRIES)("the name in a text for the %s register", (country) => {
  const inText = (typed: string) => nameInText(`${country}-company-data`, typed);
  it.each(Object.values(NUMBERS).flat())("is none in %j", (typed) => expect(inText(typed)).toEqual({ name: null, cut: false }));
  it.each(UNCLEAR)("is not clear in %j", (typed) => expect(inText(typed)).toEqual({ name: null, cut: false }));
  it.each(NAMES)("is the text itself: %j", (typed) => expect(inText(typed)).toEqual({ name: typed, cut: false }));
  it.each(BESIDE)("stands beside a number: %j", (typed, name) => expect(inText(typed)).toEqual({ name, cut: true }));
});

describe("the name in a text", () => {
  it("reads a form that is an ordinary word elsewhere as a number only for its own country", () => {
    for (const [own, texts] of Object.entries({ german: ["VR 201", "VR 2000", "PR 1000", "VR 201 Köln", "PR 12 Stuttgart", "VR 201, Köln", "GnR 12 Köln"], austrian: ["FN 2000", "FN-Nr. 3363", "123 a", "1234a", "3M"] })) {
      for (const typed of texts) {
        for (const country of COUNTRIES) expect(nameInText(`${country}-company-data`, typed).name, `${typed}, ${country}`).toBe(country === own ? null : typed);
      }
    }
    // Ireland's own numbers start at three digits.
    expect(["12", "123", "1234"].map((typed) => nameInText("irish-company-data", typed).name)).toEqual(["12", null, null]);
    // Short numbers without letters: three registers use them.
    for (const typed of ["1007", "2488", "4711", "1 750"]) {
      for (const country of COUNTRIES) expect(nameInText(`${country}-company-data`, typed).name, `${typed}, ${country}`).toBe(["irish", "us", "canadian"].includes(country) ? null : typed);
    }
  });

  it("a word after a German number is the town of the court, unless a legal form makes it a name", () => {
    expect(nameInText("german-company-data", "VR 2000 Media GmbH")).toEqual({ name: "VR 2000 Media GmbH", cut: false });
    expect(nameInText("german-company-data", "PR 1000 Agency").name).toBeNull();
  });

  it("is none in a long text with a digit, and a long name without one stays", () => {
    const long = "Beispiel ".repeat(30).trim();
    expect(nameInText("german-company-data", `HRB 12345, ${long} GmbH`).name).toBeNull();
    expect(nameInText("german-company-data", long).name).toBe(long);
    expect(germanNumberIn(`HRB 12345, ${long}`)).toBeNull();
  });

  it("loses the characters that nobody sees", () => {
    expect(nameInText("us-company-data", " Example\u200B \u202ATrading\u202C\n")).toEqual({ name: "Example Trading", cut: false });
  });

  it("is none for dashes and full-width digits typed in another form", () => {
    expect(nameInText("swiss-company-data", "CHE–123.456.789").name).toBeNull();
    expect(nameInText("singapore-company-data", "１９７２０００７８Ｒ").name).toBeNull();
  });
});

/** Asks the Singapore tool itself: it looks an identifier up with `filters`, and searches for a name with `q`. */
async function singaporeLooksUp(text: string): Promise<boolean> {
  let lookedUp = false;
  vi.stubGlobal("fetch", async (url: string | URL) => {
    lookedUp ||= new URL(url).searchParams.has("filters");
    return Response.json({ success: true, result: { records: [] } });
  });
  await getExecutor("singapore-company-data")!({ company_name: text }).catch(() => undefined);
  return lookedUp;
}
afterEach(() => { vi.unstubAllGlobals(); });

/**
 * What each register tool itself takes as an identifier. A bundle that sends
 * such a text and gets no answer must never screen it as a name.
 */
const ACCEPTS: Record<string, (text: string) => boolean | Promise<boolean>> = {
  "german-company-data": (text) => DE_COMPANY_ID_RE.test(text) || DE_REGISTER_NUMBER_RE.test(text),
  "austrian-company-data": (text) => normaliseFnr(text) !== null,
  "irish-company-data": (text) => findCro(text) !== null,
  "spanish-company-data": (text) => normaliseEsIdentifier(text) !== null,
  "swiss-company-data": (text) => UID_RE.test(text) || EHRAID_RE.test(text),
  "us-company-data": (text) => findCik(text) !== null,
  "canadian-company-data": (text) => findRegistryNumber(text) !== null,
  // The tool takes any nine or ten letters and digits, so also "VR201KOLN"; every real UEN has at least six digits.
  "singapore-company-data": (text) => (text.match(/\d/g) ?? []).length >= 6 && singaporeLooksUp(text),
};
/**
 * The registers whose answer gives a later step its name, while the caller may
 * have sent a number in that name's place. What the caller sends counts, not
 * what the register's own input is called.
 */
const registersToCover = (bundles: { steps: { capabilitySlug: string; inputMap: unknown }[] }[]) =>
  new Set(bundles.flatMap(({ steps }) => steps.flatMap((step) => Object.values(step.inputMap as Record<string, unknown>).flatMap((ref) => {
    const from = /^\$steps\[(\d+)\]\.(?:company_name|legal_name|entity_name|name)$/.exec(String(ref))?.[1];
    const source = from === undefined ? undefined : steps[Number(from)];
    return source && Object.values(source.inputMap as object).some((value) => /^\$input\.company(?:_name)?$/.test(String(value))) ? [source.capabilitySlug] : [];
  }))));
describe("an identifier that a register tool accepts is never a name", () => {
  const digits = Array.from({ length: 14 }, (_, n) => "1234567890".repeat(2).slice(0, n + 1));
  const TEXTS = [...new Set([
    ...digits.flatMap((d) => [
      d, d.replace(/(\d{3})(?=\d)/g, "$1 "), d.replace(/(\d{3})(?=\d)/g, "$1."), d.replace(/^(\d{2})(?=\d)/, "$1-"), d.padStart(10, "0"), ` ${d} `,
      ...["a", "z", "Z", "M"].flatMap((letter) => [`${d}${letter}`, `${d} ${letter}`, `${d}-${letter}`, `FN ${d} ${letter}`, `fn${d}${letter}`]),
      ...["HRB", "HRA", "GnR", "PR", "VR", "GsR", "vr"].flatMap((kind) => [`${kind} ${d}`, `${kind}${d}`, `DE-${kind}-A1101-${d}`]),
      ...["A", "B", "ES", "ESB", "CHE", "CHE-", "CHE ", "T", "IE", "F"].flatMap((prefix) => [`${prefix}${d}`, `${prefix}${d}J`]),
    ]),
    ...Object.values(NUMBERS).flat(), "T09LL0001B", "S99FC1234K", "CHE-123.456.789", "a-15.075.062",
  ])];

  it("covers every register whose answer a bundle takes the name from while the caller may send a number in its place", () => {
    const registers = registersToCover([...SOLUTIONS, ...buildAllKybSolutions()]);
    // The Singapore bundles are sold from rows that are not in the repository yet.
    registers.add("singapore-company-data");
    expect([...registers].sort()).toEqual(Object.keys(ACCEPTS).sort());
  });

  it.each(["company_name", "company", "query", "name", "company_or_number"])("sees a register that takes the caller's name under %j", (input) => {
    const bundle = (ref: string) => [{ steps: [
      { capabilitySlug: "polish-company-data", inputMap: { [input]: ref } },
      { capabilitySlug: "sanctions-check", inputMap: { name: "$steps[0].company_name" } },
    ] }];
    expect([...registersToCover(bundle("$input.company_name"))]).toEqual(["polish-company-data"]);
    expect([...registersToCover(bundle("$input.krs_number"))]).toEqual([]);
  });

  it.each(Object.keys(ACCEPTS))("%s", async (register) => {
    const accepted: string[] = [];
    for (const text of TEXTS) if (await ACCEPTS[register]!(text)) accepted.push(text);
    expect(accepted.length).toBeGreaterThan(10);
    // "1234567 Canada" holds a number the tool finds; a text that is a name with a legal form is another matter ("1234567 Canada Inc.").
    expect(accepted.filter((text) => nameInText(register, text).name !== null)).toEqual([]);
  });
});

describe("the name beside a German register number, for the German register itself", () => {
  it.each([
    ["HRB 6684 Siemens AG", "Siemens AG"], ["HRB 12345 Acme Holding", "Acme Holding"], ["HRB 12345 Max Mustermann", "Max Mustermann"], ["HRA 1234 Schmidt", "Schmidt"],
    ["Siemens AG HRB 6684", "Siemens AG"], ["Acme GmbH (HRB 1234)", "Acme GmbH"], ["HRB 12345 (Acme Holding)", "Acme Holding"], ["HRB 12345 B, Braun SE", "Braun SE"],
    ["Siemens AG, HRB 6684, Amtsgericht München", "Siemens AG"],
  ])("%s", (typed, name) => expect(germanNumberIn(typed)?.name).toBe(name));

  it.each([
    "HRB 12345", "HRB 12345, Amtsgericht München", "HRB 12345 GmbH", "HRB 12345 B Braun SE", "HRB 12345 Amtsgericht München Siemens AG", "AG Hagen HRB 6684",
    "Siemens AG", "HRB TREUHAND GMBH", "GSR 2000 Beteiligungs GmbH",
  ])("is not cut out when it is not clear, or not there: %s", (typed) => expect(germanNumberIn(typed)).toBeNull());
});

describe("isPlaceholderName", () => {
  it.each([
    "N/A", "n/a", "N.A.", "NA", "TBD", "tba", "k.A.", "keine Angabe", "not provided", "Not specified", "Unknown", "null", "undefined", "none", "(none)", "not available", "-", "?", "...", "\u200B", "",
    "nil", "NaN", "unknown company", "Unknown Company", "company name", "Company_Name", "name", "your company name", "string", "test", "xxx", "pending", "empty", "true", "false", "not a number",
    "see attached", "to be confirmed", "s/n", "sin datos", "no disponible", "inconnu", "desconocido", "nicht bekannt", "nicht vorhanden", "keine", "leer", "unbekannte Firma",
    "unnamed", "no value", "{{company_name}}", "{{ company.name }}", "${company_name}", "%COMPANY%", "<company_name>", "<Company Name>", "[company name]", "[object Object]", "{name}",
  ])("%j is no name", (typed) => expect(isPlaceholderName(typed)).toBe(true));
  it.each(["NAB", "Unknown Pleasures Ltd", "None Such GmbH", "Null Kommunikation GmbH", "KA Bank", "TBD Media", "3M", "三井物産", "1&1",
    "Nil Holdings", "Unknown Company Ltd", "The Name Company", "Test GmbH", "Blank Rome LLP", "Pending Inc", "String Theory", "Name.com", "Company", "[Example Company GmbH]", "<Firma Example GmbH>", "No Name Foods"])("%j can be one", (typed) => expect(isPlaceholderName(typed)).toBe(false));
});
