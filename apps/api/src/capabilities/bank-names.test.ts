/**
 * Bank names from an IBAN or a BIC (iban-to-bank, bank-bic-lookup), the bank
 * code in an IBAN (iban-validate), and what is charged when the bank is not in
 * our list.
 *
 * Account numbers here are zeros or published examples, never a real account.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as yaml from "js-yaml";

import { getExecutor } from "./index.js";
import { SOLUTIONS } from "../db/solution-catalogue.js";
import { buildAllKybSolutions } from "../db/kyb-solution-builders.js";
import { NBB_BANKS_AS_OF, OENB_BANKS_AS_OF, bankByCode } from "../lib/bank-lists.js";
import LISTS from "../lib/bank-lists.data.json" with { type: "json" };
import { CapabilityRefusalError, isCapabilityRefusal, isRefusalMessage, refusalDetails } from "../lib/capability-refusal.js";
import { isUserInputError } from "../lib/circuit-breaker.js";
import { outcomeFromError, outcomeFromOutput } from "../lib/execution-outcome.js";
import { IBAN_BBAN_FORMATS, IBAN_LENGTHS, ibanBankCode } from "../lib/iban-registry.js";
import { categorizeError } from "../lib/quality-capture.js";
import { classifyTransactionFailure } from "../lib/transaction-failure-taxonomy.js";
import "./bank-bic-lookup.js";
import "./iban-to-bank.js";
import "./iban-validate.js";

const ibanToBank = getExecutor("iban-to-bank")!;
const ibanValidate = getExecutor("iban-validate")!;
const bicLookup = getExecutor("bank-bic-lookup")!;

/** The kind of each character in a country's BBAN: n, a or c. */
const kindsOf = (country: string) => IBAN_BBAN_FORMATS[country].replace(/(\d+)([nac])/g, (_, count, kind) => kind.repeat(Number(count)));

/** A valid IBAN for a bank code: the rest of the account part is zeros, or X where the country has letters. */
function ibanFor(country: string, bbanStart: string): string {
  return withCheckDigits(country, bbanStart + kindsOf(country).slice(bbanStart.length).replace(/[nc]/g, "0").replace(/a/g, "X"));
}

/** Correct check digits for any BBAN, also one in a wrong format. */
function withCheckDigits(country: string, bban: string): string {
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
    ["DE", "70010080"], // not confirmed
    ["DE", "10020500"], // not confirmed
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

  it.each([
    ["British, wrong check digits", "GB20BARC00000000000000", "BARC"],
    ["Swedish, 500 typed as 300", ibanFor("SE", "500").replace(/^(SE\d\d)500/, "$1300"), "300"],
  ])("names no bank when the check digits are wrong: %s", async (_case, iban, code) => {
    const { output, provenance } = await ibanToBank({ iban });
    expect(output).toMatchObject({ valid_iban: false, bank_code: code, bank_name: null, bic: null, error: expect.any(String) });
    expect(provenance).not.toHaveProperty("attribution");
  });

  it("answers the known-answer case in its manifest", async () => {
    await expectKnownAnswer("iban-to-bank");
  });
});

describe("Austria and Belgium, from their central banks' lists", () => {
  const rows = Object.entries(LISTS).flatMap(([country, banks]) =>
    Object.entries(banks as unknown as Record<string, [string, string | null]>).map(([code, [name, bic]]) => ({ country, code, name, bic })));

  it.each([
    ["AT", "12000", "UniCredit Bank Austria AG", "BKAUATWWXXX"],
    ["AT", "34770", "Raiffeisenbank Wels Süd eGen", "RZOOAT2L770"],
    ["AT", "00100", "Oesterreichische Nationalbank", "NABAATWWXXX"], // 100 in the file, five digits in an IBAN
    ["AT", "18170", "KA Finanz AG i.A.", null], // listed without a BIC
    ["BE", "001", "BNP Paribas Fortis", "GEBABEBB"],
    ["BE", "300", "ING België", "BBRUBEBB"],
    ["BE", "510", "VAN DE PUT & CO Private Bankers", "VAPEBE22"], // has an English name
    ["BE", "967", "Wise Europe SA", "TRWIBEB1"],
  ])("%s %s is %s", async (country, code, bank_name, bic) => {
    const { output } = await ibanToBank({ iban: ibanFor(country, code) });
    expect(output).toMatchObject({ valid_iban: true, country_code: country, bank_code: code, bank_name, bic });
  });

  it("holds the rows that were checked against the two files", () => {
    // Only a refresh changes this: step 4 in scripts/build-bank-lists.py says how.
    const file = readFileSync(resolve(import.meta.dirname, "../lib/bank-lists.data.json"), "utf8").replaceAll("\r\n", "\n");
    expect(createHash("sha256").update(file).digest("hex")).toBe("9fb019200f0398ff8d45bb7e86d0aa2d778448369d57572b77e02d889c5ae419");
  });

  it("answers every listed code with the listed bank", async () => {
    expect(rows.filter((r) => r.country === "AT")).toHaveLength(875);
    expect(rows.filter((r) => r.country === "BE")).toHaveLength(781);
    for (const { country, code, name, bic } of rows) {
      const { output } = await ibanToBank({ iban: ibanFor(country, code) });
      expect(output, `${country} ${code}`).toMatchObject({ bank_code: code, bank_name: name, bic });
    }
  });

  it.each([
    ["BE", "112"], // "VRIJ": free
    ["BE", "154"], // "VRIJ", with N/A as its BIC
    ["BE", "539"], // "Onbeschikbaar": not available. The best-known Belgian example IBAN has it.
    ["BE", "102"], // the clearing centre, which holds no accounts
    ["BE", "139"],
    ["AT", "99999"],
  ])("names no bank for %s %s, which no bank holds", async (country, code) => {
    await expect(ibanToBank({ iban: ibanFor(country, code) })).rejects.toThrow("Bank not found in our list");
  });

  it("names no bank when the check digits are wrong", async () => {
    const iban = ibanFor("BE", "001").replace(/^(BE\d\d)001/, "$1300");
    const { output, provenance } = await ibanToBank({ iban });
    expect(output).toMatchObject({ valid_iban: false, bank_code: "300", bank_name: null, bic: null });
    expect(provenance).not.toHaveProperty("attribution");
  });

  it.each([
    ["RZOOAT2L770", "Raiffeisenbank Wels Süd eGen"],
    ["RZOOAT2LXXX", "Raiffeisenlandesbank Oberösterreich Aktiengesellschaft"],
    ["RZOOAT2L", "Raiffeisenlandesbank Oberösterreich Aktiengesellschaft"], // 8 characters mean the head office
    ["GEBABEBB36A", "BNP Paribas Fortis"], // an unlisted branch of a BIC with one bank
    ["CMCIBEB1BTB", "Banque Transatlantique Belgium"],
    ["NBBEBEBB", "Nationale Bank van België"], // two rows, one institution
    ["NBBEBEBBHCC", "Nationale Bank van België (Hoofdkas)"],
    ["TEAMDE71TAT", "TeamBank Österreich - Niederlassung der TeamBank AG Nürnberg"],
    ["GIBAATWWXXX", "Erste Bank"], // the short name we had before
  ])("bank-bic-lookup: %s is %s", async (bic, bank_name) => {
    expect((await bicLookup({ bic })).output).toMatchObject({ valid: true, bank_name });
  });

  it.each([
    "RZOOAT2L999", // 64 banks share the first 8 characters, and none has this branch
    "CMCIBEB1", // two banks, neither of them the head office
    "DEGRBEBB", // one BIC, two banks
    "TEAMDE71", // the German head office: only its Austrian branch is in a list
    "TEAMDE71XXX",
    "TEAMDE71999",
  ])("bank-bic-lookup names no bank for %s", async (bic) => {
    await expect(bicLookup({ bic })).rejects.toThrow("Bank not found in our list");
  });

  it("never names two different banks for one BIC", async () => {
    const short: Record<string, string> = { "UniCredit Bank Austria AG": "UniCredit Bank Austria", "Erste Bank der oesterreichischen Sparkassen AG": "Erste Bank", "Wise Europe SA": "Wise" };
    const refused: string[] = [];
    let foreign = 0;
    for (const { country, name, bic } of rows) {
      if (!bic) continue;
      const answer = await bicLookup({ bic }).catch(() => null);
      if (answer) expect([name, short[name]], bic).toContain(answer.output.bank_name);
      else refused.push(bic);
      // A BIC of another country names its own row only: the list does not know the head office behind it.
      if (bic.slice(4, 6) === country) continue;
      foreign++;
      expect(bic).toHaveLength(11);
      for (const other of [bic.slice(0, 8), `${bic.slice(0, 8)}XXX`]) await expect(bicLookup({ bic: other }), other).rejects.toThrow("Bank not found in our list");
    }
    expect([...new Set(refused)]).toEqual(["DEGRBEBB"]);
    expect(foreign).toBe(1);
  });

  it("credits the list, and says the Belgian one is free", async () => {
    const austria = { upstream_vendor: "oenb", attribution: expect.stringMatching(new RegExp(`Oesterreichische Nationalbank.*${OENB_BANKS_AS_OF}.*CC BY 4\\.0`)), license_url: "https://creativecommons.org/licenses/by/4.0/" };
    const belgium = { upstream_vendor: "nbb", attribution: expect.stringMatching(new RegExp(`National Bank of Belgium.*${NBB_BANKS_AS_OF}.*also available free of charge on the NBB's website`)) };
    expect((await ibanToBank({ iban: ibanFor("AT", "12000") })).provenance).toMatchObject(austria);
    expect((await bicLookup({ bic: "RZOOAT2L770" })).provenance).toMatchObject(austria);
    // A German BIC, but the Austrian list is what names it.
    expect((await bicLookup({ bic: "TEAMDE71TAT" })).provenance).toMatchObject(austria);
    expect((await ibanToBank({ iban: ibanFor("BE", "001") })).provenance).toMatchObject(belgium);
    expect((await bicLookup({ bic: "GEBABEBB" })).provenance).toMatchObject(belgium);
  });

  // The Belgian terms: a buyer is told before paying that the list is free.
  it.each(["iban-to-bank", "bank-bic-lookup"])("%s says so in the text a buyer sees first", (slug) => {
    const { description } = yaml.load(readFileSync(resolve(import.meta.dirname, `../../../../manifests/${slug}.yaml`), "utf8")) as { description: string };
    expect(description).toMatch(/Belgian list also free at nbb\.be/);
  });

  it("every bundle that runs one of them says so within the part the x402 402 shows", () => {
    const bundles = [...SOLUTIONS, ...buildAllKybSolutions()].filter((s) => s.steps.some((step) => ["iban-to-bank", "bank-bic-lookup"].includes(step.capabilitySlug)));
    expect(bundles.length).toBeGreaterThan(17);
    for (const { slug, description } of bundles) {
      expect(description.slice(0, 255), slug).toMatch(/Belgian bank names come from the National Bank of Belgium's list, which is also free of charge at www\.nbb\.be\./);
    }
  });

  it("does not read a code off the prototype", () => {
    expect(bankByCode("constructor", "001")).toBeNull();
    expect(bankByCode("BE", "constructor")).toBeNull();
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

  // Every country whose bank code is not simply the first four characters and
  // had no rule of its own before. San Marino has a check letter first.
  const CODE_OF_123456789: [code: string | null, countries: string][] = [
    ["12", "EE IS MD SA SD TN"],
    ["AB", "FK GE"],
    ["123", "AE AL BA BE CY GR HU IL KZ LU LY ME MK OM RS TL VA"],
    ["12345", "BI DJ LI LT MC MR TR SM"],
    ["123456", "UA"],
    ["ABCD56", "MU SC"],
    ["1234567", "HR"],
    ["12345678", "BR PL"],
    ["123456789", "RU"],
    [null, "SI XK"],
  ];
  const changed = CODE_OF_123456789.flatMap(([code, countries]) => countries.split(" ").map((country) => [country, code] as const));

  it("lists 42 countries", () => {
    expect(new Set(changed.map(([country]) => country)).size).toBe(42);
  });

  // 1 to 9, with letters instead where the country's format has them.
  it.each(changed)("%s reads %s from an account that starts 123456789", async (country, code) => {
    const start = [..."123456789"].map((digit, i) => (kindsOf(country)[i] === "a" ? "ABCDEFGHI"[i] : digit)).join("");
    const iban = ibanFor(country, country === "SM" ? "X123456789" : start);
    const { output } = await ibanValidate({ iban });
    expect(output).toMatchObject({ valid: true, bank_code: code });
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

describe("an IBAN in a format no bank issues is invalid in both tools", () => {
  // All pass the length and mod-97 checks.
  const lettersInCheckDigits = "SEF050000000058398257466";
  const cases: [string, string, RegExp][] = [
    ["a letter in the check digits", lettersInCheckDigits, /Must start with 2-letter country code \+ 2 check digits/],
    ["a letter in a German bank code", withCheckDigits("DE", "3704004A0000000000"), /Invalid account format/],
    ["a letter in a listed bank's German account number", withCheckDigits("DE", "37040044000000000A"), /Invalid account format/],
    ["a letter in a Swedish account number", withCheckDigits("SE", "5000000000000000000A"), /Invalid account format/],
    ["digits in a British bank code", withCheckDigits("GB", "123400000000000000"), /Invalid account format/],
  ];

  it.each(cases)("%s", async (_case, iban, reason) => {
    expect(iban).toHaveLength(IBAN_LENGTHS[iban.slice(0, 2)]);
    const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
    expect(BigInt(digits) % 97n).toBe(1n);

    const named = await ibanToBank({ iban });
    expect(named.output).toMatchObject({ valid_iban: false, bank_name: null, bic: null, error: expect.stringMatching(reason) });
    expect(outcomeFromOutput("iban-to-bank", named.output)).toMatchObject({ success: true, billable: true });
    expect((await ibanValidate({ iban })).output).toMatchObject({ valid: false, error: expect.stringMatching(reason) });
  });

  it("has a format of the right length for every registry country", () => {
    expect(Object.keys(IBAN_BBAN_FORMATS).sort()).toEqual(Object.keys(IBAN_LENGTHS).sort());
    for (const [country, length] of Object.entries(IBAN_LENGTHS)) {
      expect(kindsOf(country), country).toMatch(/^[nac]+$/);
      expect(kindsOf(country), country).toHaveLength(length - 4);
    }
  });

  it.each(Object.keys(IBAN_LENGTHS))("still accepts a well-formed IBAN for %s", async (country) => {
    expect((await ibanValidate({ iban: ibanFor(country, "") })).output.valid).toBe(true);
  });

  it("accepts letters where the format allows them, as in French and Maltese account numbers", async () => {
    for (const iban of ["FR1420041010050500013M02606", "MT84MALT011000012345MTLCAST001S", "BR1800360305000010009795493C1"]) {
      expect((await ibanValidate({ iban })).output.valid).toBe(true);
    }
  });
});

describe("bank-bic-lookup matches the bank in its own country", () => {
  it.each([
    ["SHBKKRSE", "Shinhan Bank"],
    ["POLUPLPR", "Bank Polskiej Spółdzielczości"],
    ["HELSFIHH", "Aktia Bank"],
    ["SPKRDE33", "Sparkasse Krefeld"],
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
    "ABNAINBB", // NatWest Markets
    "ABNASGF1", // UBS Futures
    "RABOTRIS", // Hepsibank
    "MIDLPAPA", // Banistmo
    "DABAGB2B", // Northern Bank
    "ICRAITRR", // shared by many cooperative banks
    "DEUTDE5D", // DWS Investment
  ])("no longer names the wrong bank for %s", async (bic) => {
    await expect(bicLookup({ bic })).rejects.toThrow("Bank not found in our list");
  });

  it("carries the notice the GLEIF file asks for", async () => {
    const notice = { upstream_vendor: "gleif", attribution: expect.stringMatching(/^SWIFT © and database rights [A-Z][a-z]+ 20\d\d\. All rights reserved\./) };
    expect((await bicLookup({ bic: "COBADEFF" })).provenance).toMatchObject(notice);
    expect((await ibanToBank({ iban: ibanFor("NL", "INGB") })).provenance).toMatchObject(notice);
    // Answers that do not rest on the file do not name it as their source.
    for (const run of [bicLookup({ bic: "PBNKDEFF" }), bicLookup({ bic: "123" }), ibanToBank({ iban: ibanFor("SE", "500") }), ibanToBank({ iban: "SE12" })]) {
      const { provenance } = await run;
      expect(provenance).toMatchObject({ acquisition_method: "computed", data_access_lane: "not_applicable" });
      expect(provenance).not.toHaveProperty("attribution");
      expect(provenance).not.toHaveProperty("upstream_vendor");
    }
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

  // The message repeats the caller's code, which can look like a source's error.
  it.each([
    ["a BIC with branch 429", () => bicLookup({ bic: "ZZZZDEFF429" }), "429"],
    ["a BIC that starts with QUOTA", () => bicLookup({ bic: "QUOTADAD" }), "QUOTA"],
    ["an IBAN with bank code 429", () => ibanToBank({ iban: ibanFor("HU", "429") }), "bank code 429"],
  ])("%s is still the caller's refusal, not a source's error", async (_case, run, repeated) => {
    const { message } = await failure(run());
    expect(message).toContain(repeated);
    expect(isRefusalMessage(message)).toBe(true);
    expect(isUserInputError(message)).toBe(true);
    expect(categorizeError(message)).toBe("capability_refusal");
    expect(classifyTransactionFailure(message)).toBe("caller_input");
    // A bundle puts the step's slug in front.
    expect(classifyTransactionFailure(`bank-bic-lookup: ${message}`)).toBe("caller_input");
    expect(classifyTransactionFailure(`iban-to-bank: ${message}`)).toBe("caller_input");
  });

  it("reads another step's 429 as a rate limit, as before", () => {
    expect(classifyTransactionFailure("vat-validate: Bank not found in our list, HTTP 429")).toBe("upstream");
    expect(classifyTransactionFailure("bank-bic-lookup: HTTP 429 Too Many Requests")).toBe("upstream");
  });

  it("does not repeat the caller's IBAN in the error", async () => {
    const iban = ibanFor("FR", "2004101005");
    expect((await failure(ibanToBank({ iban }))).message).not.toContain(iban);
  });

  // Unchanged: "this code is not valid" is the answer that was asked for.
  it.each([
    ["iban-to-bank", () => ibanToBank({ iban: "SE12" }), { valid_iban: false, country_name: "Sweden", bank_code: null }],
    ["iban-to-bank", () => ibanToBank({ iban: "ZZ001234" }), { valid_iban: false, country_name: null, bank_code: null }],
    ["iban-to-bank", () => ibanToBank({ iban: "SE0050000000000000000000" }), { valid_iban: false, bank_code: "500", bank_name: null, bic: null }],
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
