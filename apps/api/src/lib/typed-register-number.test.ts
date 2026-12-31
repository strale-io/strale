/**
 * The register tools' own reading of a text that a caller typed as a company
 * name: a register number, or a name. The numbers are made up.
 */
import { describe, expect, it } from "vitest";
import "../capabilities/austrian-company-data.js";
import "../capabilities/canadian-company-data.js";
import "../capabilities/german-company-data.js";
import "../capabilities/irish-company-data.js";
import "../capabilities/providers/swiss-company-data.js";
import "../capabilities/singapore-company-data.js";
import "../capabilities/spanish-company-data.js";
import "../capabilities/swedish-company-data.js";
import "../capabilities/uk-company-data.js";
import "../capabilities/us-company-data.js";
import { isRegisterNumber } from "./typed-register-number.js";

const NUMBERS: Array<[string, string[]]> = [
  ["austrian", ["FN 12345 z", "012345z", " fn 12345z "]],
  ["canadian", ["1234567", "123456-7", "999999999", "corporation number 1234567"]],
  ["german", ["HRB 12345", "hra12345", "DE-HRB-F1103-12345", " HRB 12345 "]],
  ["irish", ["12345", "123456", "CRO 123456", "IE 123456"]],
  ["singapore", ["199912345Z", "UEN: 199912345Z", "53123456A", "T08LL1234A"]],
  ["spanish", ["A12345678", "ESA12345678", "a-1234567-8"]],
  ["swedish", ["556000-0001", "5560000001", "SE556000000101"]],
  ["swiss", ["CHE-123.456.789", "CHE123456789", "123456"]],
  ["uk", ["01234567", "SC123456", "company number 01234567"]],
  ["us", ["12345", "0000012345", "12-3456789"]],
];
/** Digits stand in all of these, and none is the number of a company. */
const NAMES = ["3M Company", "1&1 AG", "Studio 54", "7-Eleven", "4U Services", "Level 3 Communications", "21st Century 2000 Ltd", "Example 2024 GmbH", "Route 66 Trading Limited"];

describe("isRegisterNumber", () => {
  it.each(NUMBERS)("reads what the %s register tool looks up by number as a number", (country, texts) => {
    for (const text of texts) expect(isRegisterNumber(`${country}-company-data`, text), text).toBe(true);
  });

  it.each(NUMBERS)("reads a name with digits in it as a name for the %s register", (country) => {
    for (const name of [...NAMES, "Example"]) expect(isRegisterNumber(`${country}-company-data`, name), name).toBe(false);
  });

  it("reads a Canadian numbered company as a name", () => {
    for (const name of ["1234567 Ontario Inc.", "9999-9999 Québec Inc.", "1234567 Alberta Ltd."]) {
      expect(isRegisterNumber("canadian-company-data", name), name).toBe(false);
    }
  });

  it("reads digits that the tool refuses as another register's number as a number", () => {
    expect(isRegisterNumber("irish-company-data", "12345678")).toBe(true);
    expect(isRegisterNumber("uk-company-data", "GB123456789")).toBe(true);
  });

  it("knows no number for a register without a rule, nor in a value that is no text", () => {
    expect(isRegisterNumber("norwegian-company-data", "123456789")).toBe(false);
    for (const value of [null, undefined, 12345, ["12345"], ""]) expect(isRegisterNumber("irish-company-data", value)).toBe(false);
  });
});
