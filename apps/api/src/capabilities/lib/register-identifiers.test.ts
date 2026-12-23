/**
 * Which texts in a "company name or number" field are numbers. A wrong yes
 * leaves a company unscreened; a wrong no screens a number as if it were a name.
 */
import { describe, expect, it } from "vitest";
import { isRegisterOrTaxNumber } from "./register-identifiers.js";

const NUMBERS: Record<string, string[]> = {
  german: ["HRB 12345", "hrb12345", "HRB 12345 B", "HRB 12345, Amtsgericht Charlottenburg", "Amtsgericht München HRB 12345", "DE-HRB-F1103-267645", "VR 12345", "DE123456789", "DE 123 456 789", "123456789"],
  austrian: ["FN 93363 z", "FN 93363z", "93363z", "093363Z", "FN 93363", "fn 123 a", "ATU12345678", "U12345678"],
  irish: ["249885", "CRO 249885", "Company number: 249885", "IE1234567T", "1234567T", "1234567WA"],
  spanish: ["A15075062", "ES-A15075062", "a-15.075.062", "ESA15075062", "B1234567J", "CIF A15075062"],
  swiss: ["CHE-123.456.789", "CHE123456789", "CHE-123.456.789 MWST", "CHE-123.456.789 TVA", "CH-020.3.020.910-7", "1024873"],
  us: ["12-3456789", "123456789", "0000320193", "320193", "CIK 0000320193", "EIN 12-3456789"],
  canadian: ["1234567", "123456-7", "123456789", "123456789 RC0001", "123456789RT0001", "BN 123456789"],
  singapore: ["197200078R", "197200078r", "1972 00078 R", "UEN 197200078R", "UEN: 197200078R", "52812345A", "T09LL0001B", "S12345678A", "M12345678A"],
};
/** Names with digits, names that are digits, and text that is a number only in part. */
const NAMES = [
  "3M", "3M Company", "1&1", "1&1 AG", "Forever 21", "4711", "7-Eleven", "99 Bikes", "20th Century Studios", "360 Holdings Ltd",
  "1234567 Canada Inc.", "123456 B.C. Ltd.", "2020 Capital 2030", "O2", "S7", "A1 Telekom Austria AG", "B12 Studio", "Studio 54",
  "VR 46", "RO 2000", "VR Bank 2000 eG", "HRB 12345 GmbH", "FN Herstal", "FN 2000 Digital GmbH", "UEN Technologies", "BN Bank", "LEI Partners", "EIN Architects",
  "Starbucks", "Singapore Airlines", "Acme Foods 197200078R", "197200078RX", "CHE Guevara Bar", "Siemens AG", "三井物産", "1С", "", " ",
];

describe("isRegisterOrTaxNumber", () => {
  describe.each(Object.keys(NUMBERS))("%s register", (country) => {
    const register = `${country}-company-data`;
    it.each(NUMBERS[country]!)("reads %j as a number", (text) => expect(isRegisterOrTaxNumber(register, text)).toBe(true));
    it.each(NAMES)("reads %j as a name", (text) => expect(isRegisterOrTaxNumber(register, text)).toBe(false));
  });

  it("knows a Legal Entity Identifier, another country's tax number and plain digits for any register", () => {
    for (const text of ["5493001KJTIIGC8Y1R12", "SE556012579001", "GB123456789", "12345678", "12 345 678"]) {
      expect(isRegisterOrTaxNumber("norwegian-company-data", text), text).toBe(true);
    }
    for (const text of ["4711", "3M", "Equinor ASA"]) expect(isRegisterOrTaxNumber("norwegian-company-data", text), text).toBe(false);
  });

  it("reads dashes and full-width digits typed in another form", () => {
    expect(isRegisterOrTaxNumber("swiss-company-data", "CHE–123.456.789")).toBe(true);
    expect(isRegisterOrTaxNumber("singapore-company-data", "１９７２０００７８Ｒ")).toBe(true);
  });
});
