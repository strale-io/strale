import { BANK_LIST_CREDIT, bankByCode, isListCountry } from "../lib/bank-lists.js";
import { BANK_NOT_LISTED_PREFIX, CapabilityRefusalError } from "../lib/capability-refusal.js";
import { GLEIF_BIC_LEI_CREDIT, NOT_FROM_A_LIST } from "../lib/gleif-bic-lei.js";
import { BBAN_FORMAT_ERROR, bbanMatchesFormat, IBAN_LENGTHS, ibanBankCode } from "../lib/iban-registry.js";
import { registerCapability, type CapabilityInput } from "./index.js";

// IBAN lengths and bank-code positions: lib/iban-registry.ts (SWIFT IBAN Registry).

const COUNTRY_NAMES: Record<string, string> = {
  AT: "Austria", BE: "Belgium", BG: "Bulgaria", CH: "Switzerland",
  CY: "Cyprus", CZ: "Czech Republic", DE: "Germany", DK: "Denmark",
  EE: "Estonia", ES: "Spain", FI: "Finland", FR: "France",
  GB: "United Kingdom", GR: "Greece", HR: "Croatia", HU: "Hungary",
  IE: "Ireland", IS: "Iceland", IT: "Italy", LI: "Liechtenstein",
  LT: "Lithuania", LU: "Luxembourg", LV: "Latvia", MC: "Monaco",
  MT: "Malta", NL: "Netherlands", NO: "Norway", PL: "Poland",
  PT: "Portugal", RO: "Romania", SE: "Sweden", SI: "Slovenia",
  SK: "Slovakia", SM: "San Marino",
};

// Bank code to bank, for a small number of banks in four countries. Austria and
// Belgium come from their central banks' lists, in lib/bank-lists.ts.
//
// A row is here only because the bank's own website, a list we may use, or
// (one row) account holders' own published bank details confirm it. Checked on
// the date below:
// - DE Commerzbank: two of its own accounts, on commerzbank.de (prepaid card
//   page and Kulturstiftung Dresden page). Commerzbank's own pages do not show
//   37040044, the code in the best-known German example IBAN. Four account
//   holders' own published pages do, each naming Commerzbank with an IBAN that
//   has this code. ING: ing.de/impressum. Postbank:
//   the Postbank Köln account in the Deutsche Bank Immobilien imprint on
//   postbank.de. SozialBank: sozialbank.de, "Zentrale Köln".
// - SE Nordea: example IBAN on nordea.com, "Cross-border payments". SEB:
//   example IBAN on sebgroup.com, "IBAN". Handelsbanken: test accounts on
//   developer.handelsbanken.com. Swedbank: example IBAN on swedbank.se, "IBAN,
//   BIC & SWIFT", which says the savings banks share it.
// - GB and NL: the code is the first four letters of the bank's BIC. The BIC
//   and its owner are in the GLEIF BIC-to-LEI file of 27 November 2026.
//
// Do not add rows from the Bundesbank, BSAB, Vocalink, BPFI or
// Betaalvereniging lists: their terms do not allow it.
export const BANK_CODES_AS_OF = "2026-12-24";

export const BANK_CODES: Readonly<Record<string, Readonly<Record<string, { name: string; bic: string }>>>> = {
  DE: {
    "37040044": { name: "Commerzbank", bic: "COBADEFFXXX" },
    "50040000": { name: "Commerzbank", bic: "COBADEFFXXX" },
    "50044444": { name: "Commerzbank", bic: "COBADEFFXXX" },
    "37010050": { name: "Postbank", bic: "PBNKDEFFXXX" },
    "37020500": { name: "SozialBank", bic: "BFSWDE33XXX" },
    "50010517": { name: "ING", bic: "INGDDEFFXXX" },
  },
  SE: {
    "300": { name: "Nordea", bic: "NDEASESSXXX" },
    "500": { name: "SEB", bic: "ESSESESSXXX" },
    "600": { name: "Handelsbanken", bic: "HANDSESSXXX" },
    "800": { name: "Swedbank and savings banks", bic: "SWEDSESSXXX" },
  },
  GB: {
    NWBK: { name: "NatWest", bic: "NWBKGB2L" },
    LOYD: { name: "Lloyds Bank", bic: "LOYDGB2L" },
    BARC: { name: "Barclays", bic: "BARCGB22" },
    MIDL: { name: "HSBC Bank", bic: "MIDLGB22" },
    HBUK: { name: "HSBC UK", bic: "HBUKGB4B" },
  },
  NL: {
    INGB: { name: "ING", bic: "INGBNL2A" },
    ABNA: { name: "ABN AMRO", bic: "ABNANL2A" },
    RABO: { name: "Rabobank", bic: "RABONL2U" },
  },
};

function mod97(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  const numeric = rearranged.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let remainder = 0;
  for (let i = 0; i < numeric.length; i++) {
    remainder = (remainder * 10 + parseInt(numeric[i])) % 97;
  }
  return remainder === 1;
}

registerCapability("iban-to-bank", async (input: CapabilityInput) => {
  const raw = ((input.iban as string) ?? (input.task as string) ?? "").trim();
  if (!raw) throw new Error("'iban' is required.");

  const iban = raw.replace(/[\s-]/g, "").toUpperCase();
  const countryCode = iban.slice(0, 2);
  const expectedLength = IBAN_LENGTHS[countryCode];

  if (!expectedLength) {
    return {
      output: { valid_iban: false, iban: raw, country_code: countryCode, country_name: null, bank_code: null, error: "Unknown country code" },
      provenance: { source: "strale-iban-bank-lookup", fetched_at: new Date().toISOString(), ...NOT_FROM_A_LIST },
    };
  }

  if (iban.length !== expectedLength) {
    return {
      output: { valid_iban: false, iban: raw, country_code: countryCode, country_name: COUNTRY_NAMES[countryCode] ?? countryCode, bank_code: null, error: `Expected ${expectedLength} chars, got ${iban.length}` },
      provenance: { source: "strale-iban-bank-lookup", fetched_at: new Date().toISOString(), ...NOT_FROM_A_LIST },
    };
  }

  // The same three checks as iban-validate, so the two tools agree on what is valid.
  const error = !/^[A-Z]{2}\d{2}/.test(iban)
    ? "Invalid IBAN format. Must start with 2-letter country code + 2 check digits."
    : !mod97(iban)
      ? "IBAN check digits are invalid (mod-97 check failed)."
      : bbanMatchesFormat(countryCode, iban.slice(4)) ? null : BBAN_FORMAT_ERROR;
  const validIban = error === null;

  const countryName = COUNTRY_NAMES[countryCode] ?? countryCode;
  const bankCode = ibanBankCode(countryCode, iban.slice(4));
  const countryBanks = BANK_CODES[countryCode] ?? {};
  // In an invalid IBAN the bank code itself may be mistyped, so it names no bank.
  const bankInfo = !validIban || !bankCode ? null
    : Object.hasOwn(countryBanks, bankCode) ? countryBanks[bankCode] : bankByCode(countryCode, bankCode);

  // A valid IBAN whose bank we do not know is not an answer to "which bank?".
  // Thrown, so it is not charged; "not found" keeps it out of the tool's own
  // failure count on the paths that keep only the message.
  if (validIban && !bankInfo) {
    throw new CapabilityRefusalError(
      `${BANK_NOT_LISTED_PREFIX} for this IBAN. The IBAN itself is valid: country ${countryName}, ${bankCode ? `bank code ${bankCode}` : "bank code not read for this country"}, and its length, format and check digits are correct.`,
      {
        field: "iban",
        fix: "Do not retry the same IBAN. Our list holds the assigned bank codes of Austria and Belgium, and a small number of banks in Germany, Sweden, the United Kingdom and the Netherlands.",
        next_step: "Look up the bank code with the country's central bank or payments association, or ask the account holder for the bank's name and BIC.",
      },
    );
  }

  return {
    output: {
      valid_iban: validIban,
      iban: iban,
      country_code: countryCode,
      country_name: countryName,
      bank_code: bankCode,
      bank_name: bankInfo?.name ?? null,
      bic: bankInfo?.bic ?? null,
      branch: null,
      ...(validIban ? {} : { error }),
    },
    provenance: {
      source: "strale-iban-bank-lookup",
      fetched_at: new Date().toISOString(),
      // The sources of these four countries ask for a credit.
      ...(!bankInfo ? NOT_FROM_A_LIST
        : isListCountry(countryCode) ? BANK_LIST_CREDIT[countryCode]
        : countryCode === "GB" || countryCode === "NL" ? GLEIF_BIC_LEI_CREDIT : NOT_FROM_A_LIST),
    },
  };
});
