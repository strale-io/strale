/**
 * Reads a UK Companies House number, and refuses digits that are not one.
 *
 * Shared by every tool that turns caller input into a Companies House number.
 */
import { inputRefusal } from "./capability-refusal.js";
import {
  choose, digitClusters, hasOwnLabel, isCompactDate, normaliseSeparators, numberAloneRefusal, otherLabel, quoteFound,
  readingOfLongText, REGISTRATION_NUMBER, textBefore, withoutClosingMark, type Candidate, type NotOurs, type NumberReading,
} from "./register-number.js";

/**
 * Two-letter prefixes, each followed by six digits. From Companies House's own
 * "Uniform Resource Identifiers (URI) Customer Guide", section "List of Company
 * Numbers and Prefixes":
 * https://assets.publishing.service.gov.uk/media/5d08c0f340f0b6094a379078/uniformResourceIdentifiersCustomerGuide.pdf
 *
 * The second line is newer than that guide. Those prefixes were read on the
 * register itself (find-and-update.company-information.service.gov.uk,
 * 2026-12-24): charitable incorporated organisations, overseas entities,
 * further education corporations, protected cell companies, registered societies.
 */
export const UK_NUMBER_PREFIXES = [
  "AC", "ZC", "FC", "GE", "LP", "OC", "SE", "SA", "SZ", "SF", "GS", "SL", "SO", "SC", "ES", "NA", "NZ", "NF", "GN",
  "NL", "NC", "R0", "NI", "EN", "IP", "SP", "IC", "SI", "NP", "NV", "RC", "SR", "NR", "NO",
  "CE", "CS", "OE", "FE", "PC", "RS",
] as const;

/** Prefixes that are also a legal form or a word: "Example SE 123456" and "Example FC 123456" do not say which is meant. */
const PREFIXES_THAT_ARE_WORDS = new Set(["FC", "SE", "SA", "LP", "NO", "NR", "NV"]);
/** Words in some language when they are not in capitals. */
const WORDS_IN_SMALL_LETTERS = new Set(["CE", "EN", "ES", "NA", "SI", "SO"]);
const isAlsoAWord = (prefix: string) =>
  PREFIXES_THAT_ARE_WORDS.has(prefix.toUpperCase()) ||
  (prefix !== prefix.toUpperCase() && WORDS_IN_SMALL_LETTERS.has(prefix.toUpperCase()));

const P = UK_NUMBER_PREFIXES.join("|");
/** Older registered societies end in a letter instead of a sixth digit, e.g. "IP12345R". */
const TAIL = "\\d{6}|\\d{5}[A-Z]";
const WHOLE_PREFIXED_RE = new RegExp(`^(${P})([ .:#/_-]{0,3})(\\d(?:[ .-]?\\d){4}[ .-]?[\\dA-Z])$`, "i");
/** What can stand between a prefix and its digits: "SC-123456", "SC: 123456", "SC no. 123456". */
const JOIN = "[ .:#/-]{1,3}(?:(?:no|nr|n°|number)[ .:#]{1,2})?";
const PREFIXED_IN_TEXT_RE = new RegExp(`(?<![\\p{L}\\d])(${P})(${JOIN})?(${TAIL})(?![\\p{L}\\d]|[ .\\-/]\\d)`, "giu");
const SPACED_PREFIX_BEFORE_RE = new RegExp(`(?<![\\p{L}\\d])(${P})${JOIN}$`, "iu");

/** The whole text is one or two letters and six to eight digits, apart from each other: "ZZ 123456". */
const LETTERS_AND_NUMBER_RE = /^(\p{L}{1,2})[^\p{L}\p{N}°]{1,3}\d(?:[ .-]?\d){5,7}\)?$/u;
/** Letters that say "this is a UK number" or "number" rather than open one. */
const LABEL_LETTERS = new Set(["GB", "UK", "NO", "NR"]);

/** Written against a number without being part of it: "GB00445790". */
const GLUED_LABEL_RE = /^(?:GB|UK|CRN|COH|NUMBER)$/i;
const OWN_CODES = ["GB", "UK"];
/** What Companies House numbers are called. The number after it is taken before all others. */
const OWN_NAMES = [
  "CRN", "Companies House", REGISTRATION_NUMBER,
  "registered in (?:England(?: (?:and|&) Wales)?|Scotland|Wales|Northern Ireland|(?:the )?UK)(?: (?:with|under))?(?: company| registration)?",
];
/** With six digits these are prefixes. With eight, or with seven and not in capitals, they are the word "number". */
const GLUED_WORD_RE: Record<number, RegExp> = { 8: /^(?:NO|NR)$/i, 7: /^[Nn][or]$/ };
/**
 * Ways of spacing out a number. Pairs count only when the first digit is 0
 * (SPACED_PAIRS_RE): Danish numbers and phone numbers are written in pairs, but
 * none of eight digits starts with 0.
 * Spaces only. Companies House writes its numbers without separators, and dots
 * or hyphens in these places belong to other numbers: 5050-1055 is a Swedish
 * bankgiro, 08-123456 a phone number, 49-091-850 a New Zealand tax number and
 * 12.345.678 an Argentine or Spanish identity number.
 */
const SPACED_SHAPES = new Set(["4-4", "2-3-3", "2-6", "3-3", "1-3-3"]);
const SPACED_PAIRS_RE = /^0\d(?: +\d\d){3}$/;
const isUkForm = (text: string) =>
  /^\d{6,8}$/.test(text) ||
  (/^[\d ]+$/.test(text) && (SPACED_SHAPES.has(text.split(/ +/).map((r) => r.length).join("-")) || SPACED_PAIRS_RE.test(text)));

export function readUkCompanyNumber(value: string): NumberReading {
  const normalised = normaliseSeparators(value);
  const long = readingOfLongText(normalised, 6);
  if (long) return long;
  // "S.C. 123456" and "S C 123456", and "R 0000553" for R0000553.
  const text = withoutClosingMark(normalised).replace(/^([A-Z])[. ]{1,2}([A-Z])\.?(?= ?\d)/i, "$1$2").replace(/^r (?=0\d{6}$)|(?<![\p{L}\d])R (?=0\d{6}(?!\d))/u, "R");

  const whole = text.match(WHOLE_PREFIXED_RE);
  // "No. 445790" and "No 445790" say "number"; "NO445790" carries the prefix.
  const isTheWordNo = whole?.[1].toUpperCase() === "NO" && whole[2] !== "" && (whole[1] !== "NO" || /[.:#]/.test(whole[2]));
  if (whole && !isTheWordNo) return { kind: "number", value: `${whole[1]}${whole[3].replace(/[ .-]/g, "")}`.toUpperCase() };

  // "ZZ 123456": no prefix the register has. The digits alone would be another company's number.
  const opening = text.match(LETTERS_AND_NUMBER_RE)?.[1].toUpperCase();
  // With eight digits the letters of a prefix are none: "SC 09999999". With six they are, and "SC (123456)" ends here.
  const isPrefix = opening && (UK_NUMBER_PREFIXES as readonly string[]).includes(opening) && text.replace(/\D/g, "").length > 6;
  const known = opening && (LABEL_LETTERS.has(opening) || isPrefix || otherLabel(opening, OWN_CODES));
  if (opening && !known) return { kind: "not_ours", found: normalised };

  if (/^\d+(?:[\s.\-/]+\d+)*$/.test(text)) {
    const digits = text.replace(/\D/g, "");
    if (isUkForm(text)) return { kind: "number", value: digits.padStart(8, "0") };
    // A few digits alone can be a company name ("3663"); six or more are a number.
    return digits.length >= 6 ? { kind: "not_ours", found: text } : { kind: "none" };
  }
  // "+44 …" is a phone number.
  if (/^\+[\d\s.\-/()]{6,}$/.test(text)) return { kind: "not_ours", found: text };
  // A UK VAT number: GB or XI and nine digits or more, however it is spaced.
  if (/^(?:GB|XI)[ -]?\d/i.test(text) && /^\D{2}[\d -]+$/.test(text) && text.replace(/\D/g, "").length >= 9) {
    return { kind: "not_ours", found: text };
  }

  const candidates: Candidate[] = [];
  let notOurs: NotOurs | null = null;
  /** Digits after "company number" that are no UK number: no other number may take their place. */
  let named: NotOurs | null = null;

  const taken: Array<[number, number]> = [];
  for (const m of text.matchAll(PREFIXED_IN_TEXT_RE)) {
    const [found, prefix, join, digits] = m;
    const before = textBefore(text, m.index);
    const other = otherLabel(before, OWN_CODES);
    const hasName = other === null && hasOwnLabel(before, OWN_NAMES);
    if (join && isAlsoAWord(prefix) && (!hasName || /^n[or]$/i.test(prefix))) continue;
    taken.push([m.index, m.index + found.length]);
    if (other === null) candidates.push({ value: `${prefix}${digits}`.toUpperCase(), hasName });
    else notOurs ??= { found: `${other}${found}`, fits: true };
  }

  for (const c of digitClusters(text)) {
    if (c.isAmount || isCompactDate(c.before, c.digits) || taken.some(([start, end]) => c.index >= start && c.index < end)) continue;
    const word = c.before.match(SPACED_PREFIX_BEFORE_RE)?.[1];
    // "COMPANY NO 445790" and "Firma Nr. 445790" say "number".
    const prefix = word && (/^no$/i.test(word) || /^[Nn]r$/.test(word)) ? undefined : word;
    const other = otherLabel(c.before, OWN_CODES);
    const hasName = other === null && hasOwnLabel(c.before, OWN_NAMES);
    const isWhole = !c.gluedAfter && (c.gluedBefore === "" || GLUED_LABEL_RE.test(c.gluedBefore) || GLUED_WORD_RE[c.digits.length]?.test(c.gluedBefore));
    const hasForm = isWhole && (hasName ? isUkForm(c.text) : /^\d{6,8}$/.test(c.text));
    // Six digits follow a prefix, so with eight the letters are no prefix: "Example FC 09999999".
    const afterPrefix = prefix !== undefined && c.digits.length !== 8;
    if (hasForm && other === null && !(afterPrefix && c.digits.length === 7)) {
      candidates.push({ value: c.digits.padStart(8, "0"), hasName });
      // "Example FC 123456" can mean FC123456 or 00123456.
      if (afterPrefix) candidates.push({ value: `${prefix}${c.digits}`.toUpperCase(), hasName: false });
      continue;
    }
    // "CRN 09999999 10115 Berlin": the name says where the number starts, and eight digits where it ends.
    const start = c.text.match(/^\d{8}(?= )/)?.[0];
    if (hasName && isWhole && start) {
      candidates.push({ value: start, hasName });
      continue;
    }
    const found: NotOurs = hasForm && other !== null
      ? { found: `${other}${c.text}`, fits: true }
      : { found: `${prefix ? `${prefix} ` : ""}${c.gluedBefore}${c.text}${c.gluedAfter}` };
    if (hasName && c.digits.length >= 3) named ??= found;
    if (c.longestRun >= 6) notOurs ??= found;
  }
  if (named && candidates.length > 0 && !candidates.some((c) => c.hasName)) return { kind: "not_ours", ...named };
  return choose(candidates) ?? (notOurs ? { kind: "not_ours", ...notOurs } : { kind: "none" });
}

const UK_NAMES = new Set([
  "GB", "GBR", "UK", "EN", "ENG", "UNITED KINGDOM", "GREAT BRITAIN", "BRITAIN", "ENGLAND", "WALES", "SCOTLAND", "NORTHERN IRELAND",
  "ENGLAND-WALES", "ENGLAND AND WALES",
]);

/** Whether a country field says the UK, or says nothing. */
export const isUkOrEmpty = (value: unknown): boolean =>
  value === undefined || value === null || (typeof value === "string" && (!value.trim() || UK_NAMES.has(value.trim().toUpperCase()) || /^GB-/i.test(value.trim())));

/** The country sent with a number or a name, when it names another country than the UK. */
export function otherCountry(input: Record<string, unknown>): string | null {
  for (const field of ["country_code", "country", "jurisdiction"]) {
    const raw = input[field];
    if (typeof raw !== "string" || isUkOrEmpty(raw)) continue;
    const name = raw.trim().toUpperCase();
    if (/^[A-Z]{2,3}(?:-[A-Z0-9]{1,3})?$/.test(name) || countryNames().has(name)) return raw.trim();
  }
  return null;
}

let namesCache: Set<string> | null = null;
function countryNames(): Set<string> {
  if (namesCache) return namesCache;
  const display = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  namesCache = new Set(letters.flatMap((a) => letters.map((b) => display.of(a + b)?.toUpperCase() ?? "")).filter(Boolean));
  return namesCache;
}

const FIX =
  "Send 'company_number' as a UK Companies House number (8 digits, or a two-letter prefix and 6 digits), or 'company_name' as a UK company name.";

/**
 * The Companies House number in `raw`, or null when `raw` holds none and is to
 * be read as a company name. Refuses, before any call, digits that are not a UK
 * number.
 *
 * Eight digits alone do not say which register they come from: Danish, Estonian
 * and Dutch numbers look the same. Only a country sent alongside can tell, so a
 * plain number sent with another country is refused. A prefixed number is not:
 * overseas companies are on the UK register too, under FC and OE.
 */
export function ukCompanyNumberFrom(raw: string, input: Record<string, unknown>): string | null {
  const reading = readUkCompanyNumber(raw);
  const alone = numberAloneRefusal(reading, "company_number", "a UK company number", ", or 'company_name' as a UK company name");
  if (alone || reading.kind === "several") throw alone;
  if (reading.kind === "not_ours") {
    throw inputRefusal(
      `'company_number' must be a UK company number, and "${quoteFound(reading.found)}" is not one. Only UK company numbers work here: 8 digits, or a two-letter prefix and 6 digits.`,
      "company_number", FIX,
    );
  }
  if (reading.kind === "none") return null;
  const country = /^\d/.test(reading.value) ? otherCountry(input) : null;
  if (country) {
    throw inputRefusal(
      `'company_number' must be a UK company number, but it was sent with the country "${quoteFound(country)}". Only UK company numbers work here.`,
      "company_number", FIX,
    );
  }
  return reading.value;
}
