/**
 * Bank names from an IBAN or a BIC, corrected on 2026-12-24.
 *
 * - iban-to-bank named the wrong bank for Swedish code 500 (SEB, not Nordea)
 *   and German code 70010080, and held a Swedish code that does not exist.
 * - bank-bic-lookup matched the bank's four letters in any country, so
 *   Shinhan Bank in Korea came back as Handelsbanken.
 * - iban-validate and iban-to-bank cut bank codes to four characters for every
 *   country they did not list.
 * - A valid code with an unknown bank was charged for a null name.
 *
 * Account numbers here are zeros or published examples, never a real account.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as yaml from "js-yaml";

import { getExecutor } from "./index.js";
import { CapabilityRefusalError, isCapabilityRefusal, refusalDetails } from "../lib/capability-refusal.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { outcomeFromError, outcomeFromOutput } from "../lib/execution-outcome.js";
import { IBAN_LENGTHS, ibanBankCode } from "../lib/iban-registry.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import "./bank-bic-lookup.js";
import "./iban-to-bank.js";
import "./iban-validate.js";

const ibanToBank = getExecutor("iban-to-bank")!;
const ibanValidate = getExecutor("iban-validate")!;
const bicLookup = getExecutor("bank-bic-lookup")!;

/** A valid IBAN for a bank code: the rest of the account part is zeros. */
function ibanFor(country: string, bbanStart: string): string {
  const bban = bbanStart.padEnd(IBAN_LENGTHS[country] - 4, "0");
  const digits = (bban + country + "00").replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  return country + String(98n - (BigInt(digits) % 97n)).padStart(2, "0") + bban;
}

const failure = async (run: Promise<unknown>): Promise<Error> => {
  try {
    await run;
  } catch (error) {
    return error as Error;
  }
  throw new Error("expected the call to fail");
};

describe("iban-to-bank names the right bank", () => {
  it.each([
    ["SE", "300", "Nordea", "NDEASESSXXX"],
    ["SE", "500", "SEB", "ESSESESSXXX"],
    ["SE", "600", "Handelsbanken", "HANDSESSXXX"],
    ["SE", "800", "Swedbank and savings banks", "SWEDSESSXXX"],
    ["DE", "37040044", "Commerzbank", "COBADEFFXXX"],
    ["DE", "50040000", "Commerzbank", "COBADEFFXXX"],
    ["DE", "50044444", "Commerzbank", "COBADEFFXXX"],
    ["DE", "37010050", "Postbank", "PBNKDEFFXXX"],
    ["DE", "37020500", "SozialBank", "BFSWDE33XXX"],
    ["DE", "50010517", "ING", "INGDDEFFXXX"],
    ["GB", "NWBK", "NatWest", "NWBKGB2L"],
    ["GB", "LOYD", "Lloyds Bank", "LOYDGB2L"],
    ["GB", "BARC", "Barclays", "BARCGB22"],
    ["GB", "MIDL", "HSBC Bank", "MIDLGB22"],
    ["GB", "HBUK", "HSBC UK", "HBUKGB4B"],
    ["NL", "INGB", "ING", "INGBNL2A"],
    ["NL", "ABNA", "ABN AMRO", "ABNANL2A"],
    ["NL", "RABO", "Rabobank", "RABONL2U"],
  ])("%s %s is %s", async (country, code, name, bic) => {
    const { output } = await ibanToBank({ iban: ibanFor(country, code) });
    expect(output).toMatchObject({ valid_iban: true, bank_code: code, bank_name: name, bic });
    // Both tools name the same bank for the same BIC.
    const named = (await bicLookup({ bic })).output.bank_name as string;
    expect(name.startsWith(named)).toBe(true);
  });

  it.each([
    ["SE", "900"], // no such bank code
    ["DE", "70010080"], // was "Deutsche Bundesbank"
    ["DE", "10020500"], // outdated name, not confirmed
    ["DE", "10010010"], // not confirmed
  ])("no longer names a bank for %s %s", async (country, code) => {
    await expect(ibanToBank({ iban: ibanFor(country, code) })).rejects.toThrow("Bank not found in our list");
  });

  // Stored test suites in production use these two inputs (the defaults of
  // lib/test-input-generator.ts), so their answers must not change.
  it.each([
    ["DE", "DE89370400440532013000", { country_code: "DE", country_name: "Germany", bank_code: "37040044", bank_name: "Commerzbank", bic: "COBADEFFXXX" }],
    ["GB", "GB29NWBK60161331926819", { country_code: "GB", country_name: "United Kingdom", bank_code: "NWBK", bank_name: "NatWest", bic: "NWBKGB2L" }],
  ])("still answers the test generators' default %s input", async (_country, iban, expected) => {
    expect((await ibanToBank({ iban })).output).toEqual({ valid_iban: true, iban, branch: null, ...expected });
  });

  it("answers the known-answer case in its manifest", async () => {
    await expectKnownAnswer("iban-to-bank");
  });
});

describe("bank codes have the official length", () => {
  it.each([
    ["PL", "10901014", "10901014"],
    ["PT", "0002", "0002"],
    ["BE", "539", "539"],
    ["IE", "AIBK", "AIBK"],
    ["LU", "001", "001"],
    ["LT", "10000", "10000"],
    ["HR", "1001005", "1001005"],
    ["IT", "X05428", "05428"], // the check letter is not part of the code
    ["AT", "19043", "19043"],
    ["DE", "50010517", "50010517"],
  ])("%s", async (country, bbanStart, code) => {
    const { output } = await ibanValidate({ iban: ibanFor(country, bbanStart) });
    expect(output.valid).toBe(true);
    expect(output.bank_code).toBe(code);
  });

  it.each(["SI", "XK"])("%s returns null, because the length is not confirmed", async (country) => {
    const { output } = await ibanValidate({ iban: ibanFor(country, "12345") });
    expect(output.valid).toBe(true);
    expect(output.bank_code).toBeNull();
  });

  it("covers every registry country except Slovenia and Kosovo, and nothing else", () => {
    const without = Object.keys(IBAN_LENGTHS).filter((c) => ibanBankCode(c, "1".repeat(IBAN_LENGTHS[c] - 4)) === null);
    expect(without.sort()).toEqual(["SI", "XK"]);
    expect(ibanBankCode("US", "1".repeat(20))).toBeNull();
    expect(ibanBankCode("constructor", "1".repeat(20))).toBeNull();
  });

  it("is the same code in both IBAN tools", async () => {
    const error = await failure(ibanToBank({ iban: ibanFor("PL", "10901014") }));
    expect(error.message).toContain("bank code 10901014");
  });

  it("keeps the branch codes it returned before", async () => {
    const branch = async (country: string, bban: string) => (await ibanValidate({ iban: ibanFor(country, bban) })).output.branch_code;
    expect(await branch("GB", "NWBK601613")).toBe("601613");
    expect(await branch("FR", "2004101005")).toBe("01005");
    expect(await branch("ES", "21000418")).toBe("0418");
    expect(await branch("IT", "X0542811101")).toBe("11101");
    expect(await branch("DE", "50010517")).toBeNull();
  });
});

describe("bank-bic-lookup matches the bank in its own country", () => {
  it.each([
    ["SHBKKRSE", "Shinhan Bank"], // was "Handelsbanken"
    ["POLUPLPR", "Bank Polskiej Spółdzielczości"], // was "PKO BP"
    ["HELSFIHH", "Aktia Bank"], // was "Helsingfors Sparbank"
    ["SPKRDE33", "Sparkasse Krefeld"], // was "Sparkasse"
    ["ESSESESS", "SEB"],
    ["ESSESESSXXX", "SEB"],
    ["NDEASESS", "Nordea"],
    ["DABADKKK", "Danske Bank"],
    ["COBADEFFXXX", "Commerzbank"],
    ["DEUTDEFF500", "Deutsche Bank"],
  ])("%s is %s", async (bic, name) => {
    const { output } = await bicLookup({ bic });
    expect(output).toMatchObject({ valid: true, bank_name: name });
  });

  it.each([
    "ABNAINBB", // NatWest Markets, was "ABN AMRO"
    "ABNASGF1", // UBS Futures, was "ABN AMRO"
    "RABOTRIS", // Hepsibank, was "Rabobank"
    "MIDLPAPA", // Banistmo, was "HSBC UK"
    "DABAGB2B", // Northern Bank, was "Danske Bank"
    "ICRAITRR", // shared by many cooperative banks, was "Intesa Sanpaolo"
    "DEUTDE5D", // DWS Investment, was "Deutsche Bank"
  ])("no longer names the wrong bank for %s", async (bic) => {
    await expect(bicLookup({ bic })).rejects.toThrow("Bank not found in our list");
  });

  it("knows every ISO country, not only the larger ones", async () => {
    // Cayman Islands: was answered as an invalid country code.
    const error = await failure(bicLookup({ bic: "ZZZZKYK1" }));
    expect(error.message).toContain("country Cayman Islands");
    expect((await bicLookup({ bic: "ABCDZZ22" })).output.valid).toBe(false);
  });

  it("answers the known-answer case in its manifest", async () => {
    await expectKnownAnswer("bank-bic-lookup");
  });
});

describe("charging", () => {
  const unknown = {
    "iban-to-bank": () => ibanToBank({ iban: ibanFor("FR", "2004101005") }),
    "bank-bic-lookup": () => bicLookup({ bic: "ZZZZDEFF" }),
  };

  it.each(Object.entries(unknown))("%s does not charge for a valid code with an unknown bank", async (_slug, run) => {
    const error = await failure(run());
    expect(error).toBeInstanceOf(CapabilityRefusalError);
    expect(error.message).toMatch(/^Bank not found in our list/);
    expect(error.message).toMatch(/itself is valid/);
    expect(outcomeFromError(error)).toMatchObject({ success: false, billable: false, fault: "caller", counts_against_capability: false });
    expect(refusalDetails(error)).toMatchObject({ retryable: false, next_step: expect.any(String) });
    // The paths that keep only the text must reach the same verdict.
    expect(isUserInputError(error.message)).toBe(true);
    expect(classifyTransactionFailure(error.message)).toBe("caller_input");
    expect(isCapabilityRefusal(error)).toBe(true);
  });

  it("does not repeat the caller's IBAN in the error", async () => {
    const iban = ibanFor("FR", "2004101005");
    expect((await failure(ibanToBank({ iban }))).message).not.toContain(iban);
  });

  // Unchanged: "this code is not valid" is the answer that was asked for.
  it.each([
    ["iban-to-bank", () => ibanToBank({ iban: "SE12" }), { valid_iban: false, country_name: "Sweden", bank_code: null }],
    ["iban-to-bank", () => ibanToBank({ iban: "ZZ001234" }), { valid_iban: false, country_name: null, bank_code: null }],
    ["iban-to-bank", () => ibanToBank({ iban: "SE0050000000000000000000" }), { valid_iban: false, bank_code: "500", bank_name: "SEB" }],
    ["iban-to-bank", () => ibanToBank({ iban: "FR0020041010050000000000000" }), { valid_iban: false, bank_name: null, bic: null }],
    ["bank-bic-lookup", () => bicLookup({ bic: "123" }), { valid: false, bank_name: null, country: null, is_head_office: null }],
    ["bank-bic-lookup", () => bicLookup({ bic: "ABCDZZ22" }), { valid: false, bank_name: null, country: null, is_head_office: null }],
  ])("%s still answers and charges for an invalid code (%#)", async (slug, run, expected) => {
    const { output } = await run();
    expect(output).toMatchObject({ ...expected, error: expect.any(String) });
    expect(outcomeFromOutput(slug, output)).toMatchObject({ success: true, billable: true });
  });
});

/** Runs a manifest's known answer. It must name the bank, not only find that a name exists. */
async function expectKnownAnswer(slug: string): Promise<void> {
  const manifest = yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as {
    test_fixtures: { known_answer: { input: Record<string, unknown>; expected_fields: { field: string; operator: string; value?: unknown }[] }; health_check_input: Record<string, unknown> };
  };
  const { known_answer: known, health_check_input: health } = manifest.test_fixtures;
  const { output } = await getExecutor(slug)!(known.input);
  const bankName = known.expected_fields.find((f) => f.field === "bank_name");
  expect(bankName?.operator).toBe("equals");
  for (const field of known.expected_fields) expect(output[field.field]).toBe(field.value);
  expect((await getExecutor(slug)!(health)).output.bank_name).toEqual(expect.any(String));
}
