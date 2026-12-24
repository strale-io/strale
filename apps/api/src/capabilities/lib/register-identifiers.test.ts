/**
 * Which texts in a "company name or number" field are numbers. A wrong yes
 * leaves a company unscreened; a wrong no screens a number as if it were a
 * name, and the answer then says that the name is unconfirmed.
 */
import { describe, expect, it } from "vitest";
import { germanNumberIn, isRegisterOrTaxNumber } from "./register-identifiers.js";

/** Numbers for every register, grouped by the country that issues them. */
const NUMBERS: Record<string, string[]> = {
  german: [
    "HRB 12345", "hrb12345", "HRB 12345 B", "HRB12345B", "HRB 12345, Amtsgericht Charlottenburg", "Amtsgericht München HRB 12345",
    "HRB 12345 (Amtsgericht München)", "HRB 12345 / Amtsgericht München", "Registergericht München HRB 12345", "HRB 12345 Amtsgericht Weiden i.d. OPf.",
    "HRB 2001 Amtsgericht Landsberg a. Lech", "HRB 12345, AG München", "AG München HRB 12345", "München HRB 12345", "HRB 12345 Berlin (Charlottenburg)",
    "HRB-12345", "HRB: 12345", "HRB Nr. 12345", "HRB Nr 12345 B", "HR B 12345", "HRB 12.345", "HRB 12 345", "Handelsregister HRB 12345",
    "Handelsregisternummer: HRB 12345", "Reg. No. HRB 12345", "DEK1101R.HRB12345", "DE-HRB-F1103-267645", "DE123456789", "DE 123 456 789",
    "USt-IdNr.: DE123456789", "123456789", "143/123/12345",
  ],
  austrian: [
    "FN 93363 z", "FN 93363z", "FN: 93363 z", "FN-93363z", "93363z", "093363Z", "fn 123 a", "Firmenbuchnummer 93363 z", "Firmenbuch FN 93363 z",
    "FN 93363 z, Handelsgericht Wien", "FN 93363 z HG Wien", "ATU12345678", "UID: ATU12345678",
  ],
  irish: ["249885", "CRO 249885", "C.R.O. 249885", "Company number: 249885", "Reg. No. 249885", "Registered number 249885", "#249885", "IE249885", "IE 249885", "IE1234567T"],
  spanish: ["A15075062", "ES-A15075062", "a-15.075.062", "ESA15075062", "B1234567J", "CIF A15075062", "C.I.F. A15075062"],
  swiss: ["CHE-123.456.789", "CHE123456789", "CHE-123.456.789 MWST", "CHE-123.456.789/MWST", "CHE-123.456.789 HR", "CHE-123.456.789 TVA", "CH-020.3.020.910-7", "1024873"],
  us: ["12-3456789", "0000320193", "320193", "CIK 0000320193", "CIK0000320193", "EIN 12-3456789", "EIN #12-3456789", "Tax ID: 12-3456789"],
  canadian: ["1234567", "123456-7", "123456789 RC0001", "123456789RT0001", "BN 123456789", "Corp. No. 1234567"],
  singapore: [
    "197200078R", "197200078r", "1972 00078 R", "UEN 197200078R", "UEN: 197200078R", "UEN197200078R", "(197200078R)", "Co. Reg. No. 197200078R",
    "GST Reg No. M90367177A", "52812345A", "T09LL0001B", "S12345678A",
  ],
  other: [
    "SC123456", "SE556012579001", "GB123456789", "KRS 0000019193", "Org.nr 556703-7485", "NL803441526B01", "ABN 51 824 753 556",
    "5493001KJTIIGC8Y1R12", "HWUPKR0MPOU8FGXBT394", "12345678", "12 345 678",
  ],
};
/** Names with digits, names that are digits, and text that is a number only in part. */
const NAMES = [
  "3M", "3M Company", "1&1", "1&1 AG", "Forever 21", "4711", "7-Eleven", "99 Bikes", "20th Century Studios", "360 Holdings Ltd", "24/7/365", "24 7 365",
  "1234567 Canada Inc.", "123456 B.C. Ltd.", "12345678 Ontario Ltd", "2020 Capital 2030", "O2", "S7", "A1 Telekom Austria AG", "B12 Studio", "Studio 54", "Area 51 GmbH",
  "VR 46", "VR 2000/3000", "RO 2000", "VR Bank 2000 eG", "FN Herstal", "FN 2000 Digital GmbH", "UEN Technologies", "BN Bank", "LEI Partners", "EIN Architects",
  "Company No. 5", "Nr. 5 Chanel", "Vat 69", "Tax No Limits", "Boeing 747", "HOLDINGCOMPANYLTDX20",
  "Starbucks", "Singapore Airlines", "Acme Foods 197200078R", "197200078RX", "CHE Guevara Bar", "Siemens AG", "三井物産", "1С", "", " ",
  // A word beside a German number is a court only when it is written as one.
  "HRB 6684 Siemens AG", "HRB 12345 Deutsche Bank AG", "HRB 12345 Acme Holding", "HRB 12345 Max Mustermann", "HRA 1234 Schmidt", "AG Weser HRB 1234",
  "Siemens AG HRB 6684", "HRB 12345 Müller GmbH", "Acme GmbH HRB 1234", "HRB 12345 GmbH", "Hagen HRB 12345", "HRB 12345, AG Weser",
  "HRB 12345 Amtsgericht München Siemens AG", "HRB TREUHAND GMBH",
];
const COUNTRIES = ["german", "austrian", "irish", "spanish", "swiss", "us", "canadian", "singapore"];

describe("isRegisterOrTaxNumber", () => {
  describe.each(COUNTRIES)("%s register", (country) => {
    const register = `${country}-company-data`;
    it.each(Object.values(NUMBERS).flat())("reads %j as a number", (text) => expect(isRegisterOrTaxNumber(register, text)).toBe(true));
    it.each(NAMES)("reads %j as a name", (text) => expect(isRegisterOrTaxNumber(register, text)).toBe(false));
  });

  it("reads a form that is an ordinary word elsewhere only for its own country", () => {
    for (const [own, texts] of Object.entries({ german: ["VR 12345", "PR 1000", "VR 2000"], austrian: ["FN 2000", "FN 93363"], irish: ["1234567WA"] })) {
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
    "Siemens AG HRB 6684 Beispiel", "HRB 12 Beispiel", "Siemens AG", "HRB TREUHAND GMBH",
  ])("is not cut out when it is not clear, or not there: %s", (typed) => expect(germanNumberIn(typed)?.name ?? null).toBeNull());
});
