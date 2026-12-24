/**
 * Which texts in a "company name or number" field are numbers. A wrong yes
 * leaves a company unscreened; a wrong no screens a number as if it were a
 * name, and the answer then says that the name is unconfirmed.
 */
import { describe, expect, it } from "vitest";
import { germanNumberIn, isPlaceholderName, isRegisterOrTaxNumber, nameWithoutNumbers } from "./register-identifiers.js";

/** Numbers for every register, grouped by the country that issues them. */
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
  ],
  austrian: [
    "FN 93363 z", "FN 93363z", "FN: 93363 z", "FN-93363z", "93363z", "093363Z", "fn 123 a", "Firmenbuchnummer 93363 z", "Firmenbuch FN 93363 z",
    "FN 93363 z, Handelsgericht Wien", "FN 93363 z HG Wien", "ATU12345678", "UID: ATU12345678",
    "UID-Nr. ATU12345678", "FN-Nr. 93363z", "FN-Nr. 3363z", "FN 93363 z Landesgericht Linz", "ATU12345678 Handelsgericht Wien",
  ],
  irish: ["249885", "CRO 249885", "C.R.O. 249885", "Company number: 249885", "Reg. No. 249885", "Registered number 249885", "#249885", "IE249885", "IE 249885", "IE1234567T"],
  spanish: ["A15075062", "ES-A15075062", "a-15.075.062", "ESA15075062", "B1234567J", "CIF A15075062", "C.I.F. A15075062"],
  swiss: ["CHE-123.456.789", "CHE123456789", "CHE-123.456.789 MWST", "CHE-123.456.789/MWST", "CHE-123.456.789 HR", "CHE-123.456.789 TVA", "CH-020.3.020.910-7", "1024873",
    "MWST-Nr. CHE-123.456.789", "UID-Nr. CHE-123.456.789", "TVA CHE-123.456.789", "CHE-123.456.789 (MWST)", "Numéro TVA: CHE-123.456.789", "UID CHE-123.456.789 Schweiz"],
  us: ["12-3456789", "0000320193", "320193", "CIK 0000320193", "CIK0000320193", "EIN 12-3456789", "EIN #12-3456789", "Tax ID: 12-3456789",
    "Employer Identification Number 12-3456789", "EIN 12-3456789 (United States)"],
  canadian: ["1234567", "123456-7", "123456789 RC0001", "123456789RT0001", "BN 123456789", "Corp. No. 1234567", "Business Number 123456789RC0001 Canada"],
  singapore: [
    "197200078R", "197200078r", "1972 00078 R", "UEN 197200078R", "UEN: 197200078R", "UEN197200078R", "(197200078R)", "Co. Reg. No. 197200078R",
    "GST Reg No. M90367177A", "52812345A", "T09LL0001B", "S12345678A",
    "197200078R (Singapore)", "ACRA UEN 197200078R",
  ],
  other: [
    "SC123456", "SE556012579001", "GB123456789", "KRS 0000019193", "Org.nr 556703-7485", "NL803441526B01", "ABN 51 824 753 556",
    "5493001KJTIIGC8Y1R12", "HWUPKR0MPOU8FGXBT394", "12345678", "12 345 678",
    "SC123456 (Scotland)", "VAT registration no. GB 123 4567 89", "NIF: A15075062 España", "Company No. 249885 Ireland",
    // A label that names the register, or says "company number", leaves no doubt, however short the number is.
    "Company No. 5", "Company no. 123", "CRO 3049", "CIK 1750", "UEN 123", "File number 1234", "State file number 1234567", "IRS EIN 1234", "Incorporation number 1234567",
    "HRB-Nr. 12345", "Handelsregister B 12345", "Handelsregister B 77", "Handelsregister Abteilung B 12345", "Companies House 123", "Companies House 01234567",
    "Registered in Ireland 3049", "Registered in Ireland No. 3049", "Registered in England and Wales 1234", "N° 1234567", "St.-Nr. 143/123/12345",
    // Quotes, "=", separators and characters that nobody sees.
    "\"197200078R\"", "'197200078R'", "“HRB 12345”", "«HRB 12345»", "UEN=197200078R", "UEN|197200078R", "UEN_197200078R", "1972\u200B00078R", "\uFEFFHRB 12345",
  ],
};
/** Names with digits, names that are digits, and text that is a number only in part. */
const NAMES = [
  "3M", "3M Company", "1&1", "1&1 AG", "Forever 21", "4711", "7-Eleven", "99 Bikes", "20th Century Studios", "360 Holdings Ltd", "24/7/365", "24 7 365",
  "1234567 Canada Inc.", "123456 B.C. Ltd.", "12345678 Ontario Ltd", "2020 Capital 2030", "O2", "S7", "A1 Telekom Austria AG", "B12 Studio", "Studio 54", "Area 51 GmbH",
  "VR 46", "VR 2000/3000", "RO 2000", "VR Bank 2000 eG", "FN Herstal", "FN 2000 Digital GmbH", "UEN Technologies", "BN Bank", "LEI Partners", "EIN Architects",
  "Nr. 5 Chanel", "N°5", "N° 5", "Nr. 1", "Number 10", "No 1 Traveller", "EIN 1", "LEI 2020", "Vat 69", "Tax No Limits", "Boeing 747", "HOLDINGCOMPANYLTDX20",
  "Starbucks", "Singapore Airlines", "Acme Foods 197200078R", "197200078RX", "CHE Guevara Bar", "Siemens AG", "三井物産", "1С", "", " ",
  // A word beside a German number is a court only when it is written as one.
  "HRB 6684 Siemens AG", "HRB 12345 Deutsche Bank AG", "HRB 12345 Acme Holding", "HRB 12345 Max Mustermann", "HRA 1234 Schmidt", "AG Weser HRB 1234",
  "Siemens AG HRB 6684", "HRB 12345 Müller GmbH", "Acme GmbH HRB 1234", "HRB 12345 GmbH", "Hagen HRB 12345", "HRB 12345, AG Weser",
  "HRB 12345 Amtsgericht München Siemens AG", "HRB TREUHAND GMBH",
  // A label, a country or a court beside something else is part of a name.
  "MWST Beratung GmbH", "UID Systems AG", "TVA Group 2000000", "VAT IT Solutions 24", "VAT Services 123456789 Ltd", "ID Logistics", "Tax Id Solutions", "Reg Vardy",
  "EIN Stein 123456 GmbH", "Umsatzsteuer Beratung DE123456789", "DE 123456789 Beratung", "CHE-123.456.789 Novartis AG", "Singapore Airlines 197200078R",
  "UID 12345678 Solutions", "Register 4711 GmbH", "Handelsregister 24", "Steuer 2000", "Georgia 12345 Foods", "Amtsgericht Köln", "Germany", "MWST", "Tax Number",
  // Digits with a country or a company word, and no word that says a number follows.
  "1234567 Canada", "Germany 12345678", "Monaco 12345678", "Berlin 12345", "The 24681012 Company", "Company 12345678",
  "Company 3", "Company 12345", "Registered 12345 Ltd", "House 12", "File 13", "Co 3", "Registered in Canada 5 Ltd", "Registered in House 12", "Handelsregister B Verlag", "Company number one",
  "1-800-FLOWERS", "23andMe", "9123-4567 Québec inc.", "360 Capital", "Pier 1 Imports", "L'Oréal", "Marks 'n' Spencer",
  // The form of a Legal Entity Identifier, with check digits that do not fit.
  "Kulturhauptstadt 2025", "5493001KJTIIGC8Y1R13",
  // "GSR 2000" could be a register number; with more behind it, it is a name.
  "GSR 2000 Beteiligungs GmbH",
];
const COUNTRIES = ["german", "austrian", "irish", "spanish", "swiss", "us", "canadian", "singapore"];

describe("isRegisterOrTaxNumber", () => {
  describe.each(COUNTRIES)("%s register", (country) => {
    const register = `${country}-company-data`;
    it.each(Object.values(NUMBERS).flat())("reads %j as a number", (text) => expect(isRegisterOrTaxNumber(register, text)).toBe(true));
    it.each(NAMES)("reads %j as a name", (text) => expect(isRegisterOrTaxNumber(register, text)).toBe(false));
  });

  it("reads a form that is an ordinary word elsewhere only for its own country", () => {
    for (const [own, texts] of Object.entries({ german: ["VR 12345", "PR 1000", "VR 2000"], austrian: ["FN 2000", "FN 93363", "FN-Nr. 93363"], irish: ["1234567WA"] })) {
      for (const text of texts) {
        for (const country of COUNTRIES) expect(isRegisterOrTaxNumber(`${country}-company-data`, text), `${text}, ${country}`).toBe(country === own);
      }
    }
  });

  it("reads a long text as a name, also when it starts with a number", () => {
    const text = `HRB 12345, ${"Beispiel ".repeat(30)}`;
    expect(isRegisterOrTaxNumber("german-company-data", text)).toBe(false);
    expect(germanNumberIn(text)).toBeNull();
    expect(isRegisterOrTaxNumber("us-company-data", "1".repeat(201))).toBe(false);
    expect(isRegisterOrTaxNumber("german-company-data", `HRB 12345 ${"Germany ".repeat(20)}`)).toBe(false);
  });

  it("reads dashes and full-width digits typed in another form", () => {
    expect(isRegisterOrTaxNumber("swiss-company-data", "CHE–123.456.789")).toBe(true);
    expect(isRegisterOrTaxNumber("singapore-company-data", "１９７２０００７８Ｒ")).toBe(true);
  });
});

describe("the name beside a German register number", () => {
  it.each([
    ["HRB 6684 Siemens AG", "Siemens AG"], ["HRB 12345 Deutsche Bank AG", "Deutsche Bank AG"], ["HRB 12345 Acme Holding", "Acme Holding"],
    ["HRB 12345 Max Mustermann", "Max Mustermann"], ["HRA 1234 Schmidt", "Schmidt"], ["AG Weser HRB 1234", "AG Weser"], ["Siemens AG HRB 6684", "Siemens AG"],
    ["HRB 12345 Müller GmbH", "Müller GmbH"], ["Acme GmbH HRB 1234", "Acme GmbH"], ["Acme GmbH (HRB 1234)", "Acme GmbH"], ["HRB 12345 (Acme Holding)", "Acme Holding"],
    ["HRB 12345 B, Braun SE", "Braun SE"], ["Siemens AG, HRB 6684, Amtsgericht München", "Siemens AG"], ["HRB 12345 3M Deutschland", "3M Deutschland"],
  ])("%s", (typed, name) => expect(germanNumberIn(typed)?.name).toBe(name));

  it.each([
    "HRB 12345", "HRB 12345, Amtsgericht München", "HRB 12345 GmbH", "HRB 12345 B Braun SE", "HRB 12345 Amtsgericht München Siemens AG",
    "Siemens AG HRB 6684 Beispiel", "HRB 12 Beispiel", "Siemens AG", "HRB TREUHAND GMBH", "GSR 2000 Beteiligungs GmbH", "GnR 1200 Wohnen eG",
  ])("is not cut out when it is not clear, or not there: %s", (typed) => expect(germanNumberIn(typed)?.name ?? null).toBeNull());
});

describe("the text a name check may use", () => {
  it.each([
    "HRB 12345, USt-IdNr. DE129273398", "DE129273398 HRB 12345", "HRB 12345 / HRA 54321", "HRB 12345, HRA 54321", "HRB 12345 und DE129273398", "HRB 12345",
  ])("is none when there are only numbers: %s", (typed) => expect(nameWithoutNumbers("german-company-data", typed)).toBeNull());
  it.each([
    ["HRB 6684 Siemens AG", "Siemens AG"], ["GsR 123, Example & Partner", "Example & Partner"], ["GSR 2000 Beteiligungs GmbH", "GSR 2000 Beteiligungs GmbH"],
    ["Siemens AG", "Siemens AG"], ["3M", "3M"], ["HRB 12345 B Braun SE", "HRB 12345 B Braun SE"],
  ])("is the name without the number: %s", (typed, name) => expect(nameWithoutNumbers("german-company-data", typed)).toBe(name));
});

describe("isPlaceholderName", () => {
  it.each(["N/A", "n/a", "N.A.", "Unknown", "UNKNOWN", "null", "undefined", "none", "not available", "-", "?", "...", "\u200B", ""])("%j is no name", (typed) => expect(isPlaceholderName(typed)).toBe(true));
  it.each(["NA", "Unknown Pleasures Ltd", "None Such GmbH", "Null Kommunikation GmbH", "3M", "三井物産", "1&1"])("%j can be one", (typed) => expect(isPlaceholderName(typed)).toBe(false));
});
