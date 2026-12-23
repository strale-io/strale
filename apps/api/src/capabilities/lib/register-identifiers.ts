import { TAX_FORMATS } from "../../lib/tax-id-formats.js";

/**
 * Is a text a register or tax number instead of a company name?
 *
 * Several register tools take "company name or number" in one field. When such
 * a register gives no name, a bundle must not screen the number as if it were
 * a name (lib/solution-executor.ts). Each register's own number format comes
 * first; a format its tool also uses is defined here and imported there.
 *
 * Only a text that is a number as a whole counts. "3M", "1&1", "4711" and
 * "1234567 Canada Inc." are names.
 */

/** German register numbers: the id openregister.de gives a company, and the plain number. */
export const DE_COMPANY_ID_RE = /^DE-(HRB|HRA|GnR|PR|VR|GsR)-[A-Z0-9]+-\d+$/i;
export const DE_REGISTER_NUMBER_RE = /^(HRB|HRA|GnR|PR|VR|GsR)\s*\d+$/i;
/** The same number with its letter and court: "HRB 12345 B, Amtsgericht Charlottenburg". */
const DE_NUMBER_AND_COURT_RE = /^(?:HRB|HRA|GnR|GsR)\s*\d{3,}(?:\s?[A-Z])?(?:[\s,(]+[\p{L}][\p{L}\s().-]*)?$/iu;
const DE_COURT_FIRST_RE = /^(?:Amtsgericht|AG)\s+[\p{L}][\p{L}\s().-]*?,?\s+(?:HRB|HRA|GnR|PR|VR|GsR)\s*\d+(?:\s?[A-Z])?$/iu;
const DE_LEGAL_FORM_RE = /\b(?:GmbH|mbH|UG|KG|OHG|KGaA|SE|eG|e\.\s?V)\b/i;

// CIF/NIF canonical: 1 letter + 7 digits + 1 check char (letter or digit).
const ES_NIF_RE = /^[A-Z]\d{7}[A-Z0-9]$/;

export function normaliseEsIdentifier(raw: string): string | null {
  const cleaned = raw.replace(/[\s.-]/g, "").toUpperCase();
  const stripped = cleaned.startsWith("ES") ? cleaned.slice(2) : cleaned;
  return ES_NIF_RE.test(stripped) ? stripped : null;
}

/** Austrian Firmenbuchnummer: up to 6 digits plus a check letter. */
export function normaliseFnr(raw: string): { fnr: string; formatted: string } | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^fn\s*/, "")
    .replace(/[\s.-]/g, "");
  const m = cleaned.match(/^(\d{1,6})([a-z])$/);
  if (!m) return null;
  const digits = m[1];
  // The registry accepts both padded and unpadded; send zero-padded (the
  // form the search endpoint itself returns, e.g. "093363z").
  return {
    fnr: `${digits.padStart(6, "0")}${m[2]}`,
    formatted: `FN ${String(Number(digits))} ${m[2]}`,
  };
}

const digitsIn = (text: string) => text.replace(/\D/g, "").length;
const compact = (text: string) => text.replace(/[\s.\-/]/g, "").toUpperCase();

interface Register {
  country: string;
  /** Its numbers that have letters in them. Numbers of digits only are recognised for every register. */
  isNumber?: (text: string) => boolean;
}

const REGISTERS: Record<string, Register> = {
  "german-company-data": {
    country: "DE",
    isNumber: (text) =>
      DE_COMPANY_ID_RE.test(text) || DE_COURT_FIRST_RE.test(text) ||
      // "VR 46" can be a name, so the kinds that are ordinary letters need four digits.
      (DE_REGISTER_NUMBER_RE.test(text) && (!/^[VP]R/i.test(text) || digitsIn(text) >= 4)) ||
      (DE_NUMBER_AND_COURT_RE.test(text) && !DE_LEGAL_FORM_RE.test(text)),
  },
  "austrian-company-data": {
    country: "AT",
    // "3M" fits the format too, so a short one counts only when it says FN.
    isNumber: (text) =>
      /^fn\s*\d{1,6}$/i.test(text) || (normaliseFnr(text) !== null && (/^fn/i.test(text) || digitsIn(text) >= 5)),
  },
  "irish-company-data": { country: "IE" },
  "spanish-company-data": { country: "ES", isNumber: (text) => normaliseEsIdentifier(text) !== null },
  "swiss-company-data": {
    country: "CH",
    // The UID, with or without the VAT ending, and the older CH number.
    isNumber: (text) => /^CH(?:E\d{9}(?:MWST|TVA|IVA)?|\d{11})$/.test(compact(text)),
  },
  "us-company-data": { country: "US" },
  "canadian-company-data": { country: "CA", isNumber: (text) => /^\d{9}R[A-Z]\d{4}$/.test(compact(text)) },
  "singapore-company-data": {
    country: "SG",
    // The formats ACRA issues. Nine or ten letters alone ("Starbucks") are a name.
    isNumber: (text) => /^(?:\d{8,9}|[A-Z]\d{2}[A-Z]{2}\d{4}|[A-Z]\d{8})[A-Z]$/.test(compact(text)),
  },
};

const LABEL =
  /^(?:(?:company|corporation|registration|register|business|tax|vat|gst)\s+(?:number|no\b\.?|nr\b\.?|id\b)|(?:UEN|CRO|CIK|EIN|BN|UID|EHRAID|CIF|NIF|LEI|VAT|GST|UST-?ID(?:-?NR)?)\b\.?(?:\s+(?:number|no\b\.?|nr\b\.?))?)\s*[:#]?\s*/i;

/**
 * @param register slug of the tool the text was sent to
 */
export function isRegisterOrTaxNumber(register: string, typed: string): boolean {
  const { country = "", isNumber } = REGISTERS[register] ?? {};
  const text = typed.normalize("NFKC").replace(/[\u2010-\u2015\u2212]/g, "-").trim();
  return [text, text.replace(LABEL, "")].some((candidate) => {
    if (isNumber?.(candidate)) return true;
    // Digits alone: a CRO, CIK, EHRAID, corporation or tax number. With fewer
    // than five it can as well be a name ("4711"), so that counts as one.
    if (/^[\d\s.\-/]+$/.test(candidate)) return digitsIn(candidate) >= 5;
    // A Legal Entity Identifier.
    if (/^[A-Z0-9]{18}\d{2}$/i.test(candidate)) return true;
    // A tax number of any country, or of the register's own without its prefix.
    const packed = compact(candidate);
    return digitsIn(packed) >= 7 && (Object.values(TAX_FORMATS).some(({ pattern }) => pattern.test(packed)) ||
      (TAX_FORMATS[country]?.pattern.test(country + packed) ?? false));
  });
}
