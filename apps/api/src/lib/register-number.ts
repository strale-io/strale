/**
 * Reads a company register number out of what a caller sent, without ever
 * cutting it out of a longer number.
 *
 * Several register tools used to take "the first N digits" they could find.
 * That turns another country's number, a VAT number or a number with a digit
 * too many into a different, real company's number. Here a number counts only
 * when it is the whole value, or stands on its own in a sentence.
 */
import { inputRefusal } from "./capability-refusal.js";

export type NumberReading =
  | { kind: "number"; value: string }
  /** Digits were sent, but not as a number of this register. `mistyped`: the right length, but not a number the register gives out. */
  | { kind: "not_ours"; found: string; mistyped?: boolean }
  /** No register number was sent: a company name, or free text. */
  | { kind: "none" };

export interface DigitCluster {
  /** The digits and the separators between them, e.g. "556703-7485". */
  text: string;
  digits: string;
  /** Lengths of the digit runs, e.g. "6-4". */
  shape: string;
  longestRun: number;
  /** The last characters before the cluster, with runs of spaces, dots and the like as one. */
  before: string;
  /** Letters written directly against the first and the last digit. */
  gluedBefore: string;
  gluedAfter: string;
  /** An amount or a percentage: never a register number. */
  isAmount: boolean;
}

/** One kind of dash and one kind of space, so "0112038–9" reads as "0112038-9". "nº" becomes "n°": º and ª count as letters. */
export function normaliseSeparators(value: string): string {
  return value
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u00a0\u2000-\u200a\u202f]/g, " ")
    .replace(/[ºª]/g, "°")
    .trim();
}

/** Longest text a number is read out of. A name, an address and a number fit well within it. */
export const MAX_NUMBER_TEXT = 500;

/**
 * The reading of a text over MAX_NUMBER_TEXT, or null for a shorter one. Such a
 * text is never cut and searched: with `digits` or more digits together it is
 * refused, otherwise it is read as a name.
 */
export function readingOfLongText(text: string, digits: number): NumberReading | null {
  if (text.length <= MAX_NUMBER_TEXT) return null;
  return new RegExp(`\\d(?:[ .\\-/]?\\d){${digits - 1}}`).test(text) ? { kind: "not_ours", found: text } : { kind: "none" };
}

/** "0044 5790." at the end of a sentence is the number without the full stop. */
export function withoutClosingMark(text: string): string {
  return text.replace(/(?<=\d)[.,;:]$/, "");
}

/** How much of the text before a number can say what the number is. */
const BEFORE_LENGTH = 40;

/** Digit runs, with runs joined by one space, dot, hyphen or slash kept together. */
export function digitClusters(text: string): DigitCluster[] {
  return [...text.matchAll(/\d+(?:[ .\-/]\d+)*/g)].map((m) => {
    const before = text.slice(0, m.index).replace(/\s+/g, " ").replace(/([.:#-])\1+/g, "$1").slice(-BEFORE_LENGTH);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + BEFORE_LENGTH);
    const runs = m[0].split(/\D/);
    return {
      text: m[0],
      digits: runs.join(""),
      shape: runs.map((r) => r.length).join("-"),
      longestRun: Math.max(...runs.map((r) => r.length)),
      before,
      gluedBefore: before.match(/[\p{L}_+]+$/u)?.[0] ?? "",
      gluedAfter: after.match(/^[\p{L}_]+/u)?.[0] ?? "",
      isAmount: /[£$€]\s?$/.test(before) || /^\s?%/.test(after),
    };
  });
}

/**
 * Groupings that belong to another kind of number although the digit count can
 * match: dates (4-2-2, 2-2-4), Finnish (7-1) and Swedish (6-4) company numbers,
 * US EIN (2-7), D-U-N-S (2-3-4), Latvian personal codes (6-5), local phone
 * numbers (3-4), US postcodes (5-4), Belgian (4-3-3) and Korean (3-2-5) company
 * numbers, Polish NIP (3-3-2-2). A register that groups its own numbers in one
 * of these ways names it in `groups`.
 */
const OTHER_NUMBER_SHAPES = new Set([
  "4-2-2", "2-2-4", "7-1", "6-4", "2-7", "2-3-4", "6-5", "3-4", "5-4", "4-3-3", "3-2-5", "3-3-2-2",
]);

/** True for digits grouped like a date or another country's number. */
export function hasOtherNumberShape(value: string): boolean {
  return OTHER_NUMBER_SHAPES.has(normaliseSeparators(value).split(/\D+/).map((r) => r.length).join("-"));
}

/** "org nr", "org.nr" and "orgnr", as people in the Nordic countries write it for any of their registers. */
export const ORG_NR = "org\\.? ?nr";

/** Words that say the number after them belongs to another register, or is no register number. */
const OTHER_NUMBER_LABELS = [
  "HRB", "HRA", "GnR", "CVR", "KVK", "SIREN", "SIRET", "CRO", "CHE", "FN", "IČO", "ICO", "IČ", "KRS", "NIP", "REGON",
  "CIN", "UEN", "ACN", "ABN", "EIN", "CIK", "CNPJ", "OIB", "CUI", "PIB", "VAT", "DUNS", "EORI",
  "registrikood", "Y-tunnus", ORG_NR, "organisasjonsnummer", "organisationsnummer",
  "tel", "telephone", "phone", "mobile", "fax",
];
/**
 * Country codes, as in "DK 24256790", and the Luxembourg "B 123456". Capitals
 * only. Without SE, NO, IN, IT and US, which are also a legal form or a word.
 */
const OTHER_COUNTRY_CODES = [
  "AT", "ATU", "BE", "BG", "CH", "CY", "CZ", "DE", "DK", "EE", "EL", "ES", "FI", "FR", "GB", "GR", "HR", "HU", "IE",
  "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SI", "SK", "UK", "XI", "B",
];

/** `own`: the labels and codes that this register's numbers do carry. */
export function hasOtherLabel(before: string, own: readonly string[] = []): boolean {
  const others = (list: readonly string[]) => list.filter((l) => !own.some((o) => o.toLowerCase() === l.toLowerCase())).join("|");
  const end = "[ .:#-]*(?:(?:no|nr|n°|number|nummer)[ .:#-]*)?$";
  return (
    new RegExp(`(?<![\\p{L}\\d])(?:${others(OTHER_NUMBER_LABELS)})${end}`, "iu").test(before) ||
    new RegExp(`(?<![\\p{L}\\d])(?:${others(OTHER_COUNTRY_CODES)})[ .:#-]*$`, "u").test(before)
  );
}

export interface RegisterNumberSpec {
  /** Digit counts a number of this register can have. */
  lengths: readonly number[];
  /** Digit counts accepted when the number is the whole value. Default: `lengths`. */
  wholeLengths?: readonly number[];
  /** What this register's numbers may carry in front, e.g. ["DK", "CVR"]. Read as patterns. */
  labels?: readonly string[];
  /** How this register groups its digits, e.g. "3-3-3". Read inside a sentence too. */
  groups?: readonly string[];
  /** Another number that holds this register's number as its first group, e.g. a French VAT number. */
  holder?: RegExp;
  /** The register's check digit, or another rule that all its numbers follow. */
  valid?: (digits: string) => boolean;
}

export function readRegisterNumber(value: string, spec: RegisterNumberSpec): NumberReading {
  const shortest = Math.min(...spec.lengths);
  const normalised = normaliseSeparators(value);
  const long = readingOfLongText(normalised, shortest);
  if (long) return long;
  const text = withoutClosingMark(normalised);
  const labels = spec.labels ?? [];
  const valid = spec.valid ?? (() => true);
  const held = spec.holder && text.match(spec.holder)?.[1].replace(/\D/g, "");
  if (held && valid(held)) return { kind: "number", value: held };
  // "CVRnr24256790", and "nr24256790" in "Reģ.nr24256790". Not "NO": that is Norway.
  const ownGlued = new RegExp(`^(?:(?:${labels.join("|") || "nr"})(?:no|nr|number|nummer)?|nr|number|nummer)?$`, "i");

  const unlabelled = labels.length
    ? text.replace(new RegExp(`^(?:${labels.join("|")})[\\s.:#-]*(?=\\d)`, "i"), "")
    : text;
  // "+47 …" is a phone number.
  if (/^\+[\d\s.\-/()]{6,}$/.test(text)) return { kind: "not_ours", found: text };
  if (/^\d+(?:[\s.\-/]+\d+)*$/.test(unlabelled)) {
    const digits = unlabelled.replace(/\D/g, "");
    const shape = unlabelled.split(/\D+/).map((r) => r.length).join("-");
    const grouped = !unlabelled.includes("/") && (spec.groups?.includes(shape) || !OTHER_NUMBER_SHAPES.has(shape));
    if (grouped && (spec.wholeLengths ?? spec.lengths).includes(digits.length)) {
      return valid(digits) ? { kind: "number", value: digits } : { kind: "not_ours", found: text, mistyped: true };
    }
    // A few digits alone can be a company name ("3663"); six or more are a number.
    return digits.length >= Math.min(shortest, 6) ? { kind: "not_ours", found: text } : { kind: "none" };
  }

  let notOurs: { found: string; mistyped?: boolean } | null = null;
  for (const c of digitClusters(text)) {
    if (c.isAmount) continue;
    const standsAlone =
      !c.gluedAfter &&
      ownGlued.test(c.gluedBefore) &&
      !hasOtherLabel(c.before, labels);
    if (standsAlone && (!c.shape.includes("-") || spec.groups?.includes(c.shape)) && spec.lengths.includes(c.digits.length)) {
      if (valid(c.digits)) return { kind: "number", value: c.digits };
      notOurs ??= { found: c.text, mistyped: true };
    }
    if (c.longestRun >= shortest) notOurs ??= { found: `${c.gluedBefore}${c.text}${c.gluedAfter}` };
  }
  return notOurs ? { kind: "not_ours", ...notOurs } : { kind: "none" };
}

/** What was sent, short enough to repeat in a refusal. */
export function quoteFound(found: string): string {
  return found.length > 40 ? `${found.slice(0, 40)}…` : found;
}

/**
 * The register number in `value`, or null when it holds none and is to be read
 * as a company name. Refuses, before any call, digits that are another number.
 *
 * `register` completes "must be ...", e.g. "a Danish CVR number (8 digits)".
 */
export function registerNumberFrom(
  value: string,
  spec: RegisterNumberSpec,
  field: string,
  register: string,
  takesNames = true,
): string | null {
  const reading = readRegisterNumber(value, spec);
  if (reading.kind === "number") return reading.value;
  if (reading.kind === "none") return null;
  throw inputRefusal(
    `'${field}' must be ${register}, and "${quoteFound(reading.found)}" is not one${reading.mistyped ? ": the digits do not follow the register's rule" : ""}.`,
    field,
    `Send '${field}' as ${register}${takesNames ? ", or 'company_name' as a company name" : ""}.`,
  );
}

const weighted = (digits: string, weights: readonly number[]) =>
  weights.reduce((sum, weight, i) => sum + weight * Number(digits[i]), 0);

/** Two rounds of modulus 11: Estonian and Lithuanian codes. */
function twoRoundCheck(digits: string): boolean {
  const n = digits.length - 1;
  const round = (start: number) => weighted(digits, Array.from({ length: n }, (_, i) => ((start - 1 + i) % 9) + 1)) % 11;
  const first = round(1);
  return (first < 10 ? first : round(3) % 10) === Number(digits[n]);
}

/**
 * Check digits, each compared on 2026-12-24 with numbers that the register or
 * GLEIF (https://api.gleif.org) publishes. The handoff note has the counts.
 */
export const REGISTER_CHECKS = {
  estonian: twoRoundCheck,
  finnish: (d: string) => weighted(d, [7, 9, 10, 5, 8, 4, 2, 1]) % 11 === 0,
  /** Luhn over the nine SIREN digits, which open a SIRET too. */
  french: (d: string) =>
    [...d.slice(0, 9)].reduce((sum, char, i) => {
      const value = Number(char) * (i % 2 === 1 ? 2 : 1);
      return sum + (value > 9 ? value - 9 : value);
    }, 0) % 10 === 0,
  latvian: (d: string) => ((((3 - weighted(d, [9, 1, 4, 8, 3, 10, 2, 5, 7, 6])) % 11) + 11) % 11) === Number(d[10]),
  /** Older codes of seven or eight digits have no rule we could confirm. */
  lithuanian: (d: string) => d.length !== 9 || twoRoundCheck(d),
  /** No check digit, but KRS numbers are a running number, filled up with zeros. */
  polish: (d: string) => d.startsWith("000"),
  /** One active company's number does not follow the rule, so the full form of a main entity (000 last) passes without it. */
  slovenian: (d: string) => {
    if (d.length === 10 && d.endsWith("000")) return true;
    const rest = (11 - (weighted(d, [7, 6, 5, 4, 3, 2]) % 11)) % 11;
    return rest !== 0 && rest % 10 === Number(d[6]);
  },
  /** ABN: modulus 89 with 1 taken from the first digit. ACN: modulus 10. https://abr.business.gov.au/Help/AbnFormat */
  australian: (d: string) =>
    d.length === 11
      ? (weighted(d, [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19]) - 10) % 89 === 0
      : (10 - (weighted(d, [8, 7, 6, 5, 4, 3, 2, 1]) % 10)) % 10 === Number(d[8]),
} as const;
