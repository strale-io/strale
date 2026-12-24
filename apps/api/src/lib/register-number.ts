/**
 * Reads a company register number out of what a caller sent, without ever
 * cutting it out of a longer number.
 *
 * Several register tools used to take "the first N digits" they could find.
 * That turns another country's number, a VAT number or a number with a digit
 * too many into a different, real company's number. Here a number counts only
 * when it is the whole value, or stands on its own in a sentence.
 *
 * A text can hold more numbers: a phone number, a date, an order. The number
 * after the register's own name ("CVR 99999993") is taken before all others.
 * Without that name, two different numbers that could both be meant are refused.
 */
import { inputRefusal } from "./capability-refusal.js";

export type NumberReading =
  | { kind: "number"; value: string }
  /**
   * Digits were sent, but not as a number of this register. `mistyped`: the right length, but not a number the
   * register gives out. `fits`: the digits could be one, but the words with them say otherwise or are too many.
   */
  | ({ kind: "not_ours" } & NotOurs)
  /** Different numbers were sent that could each be the one. */
  | { kind: "several"; found: string[] }
  /** No register number was sent: a company name, or free text. */
  | { kind: "none" };

export interface NotOurs {
  found: string;
  mistyped?: boolean;
  fits?: boolean;
}

export interface DigitCluster {
  index: number;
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
    .replace(/[\t\u00a0\u2000-\u200a\u202f]/g, " ")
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
  return new RegExp(`\\d(?:[ .\\-/]?\\d){${digits - 1}}`).test(text) ? { kind: "not_ours", found: text, fits: true } : { kind: "none" };
}

/** "0044 5790." at the end of a sentence is the number without the full stop. */
export function withoutClosingMark(text: string): string {
  return text.replace(/(?<=\d)[.,;:]$/, "");
}

/** How much of the text before a number can say what the number is. */
const BEFORE_LENGTH = 40;

/** The last characters before `index`, with runs of spaces, dots and the like as one. */
export function textBefore(text: string, index: number): string {
  return text.slice(0, index).replace(/\s+/g, " ").replace(/([.:#-])\1+/g, "$1").slice(-BEFORE_LENGTH);
}

const CURRENCY = "[£$€]|(?<!\\p{L})(?:GBP|EUR|USD|DKK|SEK|NOK|PLN|CAD|AUD|CHF|kr)(?!\\p{L})\\.?";
const AMOUNT_BEFORE_RE = new RegExp(`(?:${CURRENCY})\\s?$`, "u");
const AMOUNT_AFTER_RE = new RegExp(`^\\s?(?:%|(?:${CURRENCY})(?!\\s?\\d))`, "u");

/** Digit runs, with runs joined by one space, dot, hyphen or slash kept together. */
export function digitClusters(text: string): DigitCluster[] {
  return [...text.matchAll(/\d+(?:[ .\-/]\d+)*/g)].map((m) => {
    const before = textBefore(text, m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + BEFORE_LENGTH);
    const runs = m[0].split(/\D/);
    return {
      index: m.index,
      text: m[0],
      digits: runs.join(""),
      shape: runs.map((r) => r.length).join("-"),
      longestRun: Math.max(...runs.map((r) => r.length)),
      before,
      gluedBefore: before.match(/[\p{L}_+]+$/u)?.[0] ?? "",
      gluedAfter: after.match(/^[\p{L}_]+/u)?.[0] ?? "",
      isAmount: AMOUNT_BEFORE_RE.test(before) || AMOUNT_AFTER_RE.test(after),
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

/** True for digits grouped like a date or another country's number. A US postcode has a hyphen: "84787 1746" is none. */
export function hasOtherNumberShape(value: string): boolean {
  const text = normaliseSeparators(value);
  const shape = text.split(/\D+/).map((r) => r.length).join("-");
  return OTHER_NUMBER_SHAPES.has(shape) && !(shape === "5-4" && text.includes(" "));
}

/** "org nr", "org.nr" and "orgnr", as people in the Nordic countries write it for any of their registers. */
export const ORG_NR = "org\\.? ?nr";

/** Words that say the number after them belongs to another register, or is no register number. */
const OTHER_NUMBER_LABELS = [
  "HRB", "HRA", "GnR", "CVR", "KVK", "SIREN", "SIRET", "CRO", "CHE", "FN", "IČO", "ICO", "IČ", "KRS", "NIP", "REGON",
  "CIN", "UEN", "ACN", "ABN", "EIN", "CIK", "CNPJ", "OIB", "CUI", "PIB", "VAT", "DUNS", "EORI",
  "registrikood", "Y-tunnus", ORG_NR, "organisasjonsnummer", "organisationsnummer",
  "charity", "FCA", "FRN", "reference", "ref", "account", "acct", "konto", "IBAN", "P\\.? ?O\\.? ?Box", "Postboks",
  "order", "ordre", "invoice", "faktura", "facture",
  "tel", "tél", "telephone", "téléphone", "telefon", "telefonas", "tlf", "phone", "mobile", "mobil", "mobiil", "mobitel", "mob",
  "gsm", "portable", "puh", "puhelin", "tālr", "tālrunis", "kom", "ring", "call", "fax",
];
/**
 * Country codes, as in "DK 24256790", and the Luxembourg "B 123456". Capitals
 * only. Without SE, NO, IN, IT and US, which are also a legal form or a word.
 */
const OTHER_COUNTRY_CODES = [
  "AT", "ATU", "BE", "BG", "CH", "CY", "CZ", "DE", "DK", "EE", "EL", "ES", "FI", "FR", "GB", "GR", "HR", "HU", "IE",
  "LT", "LU", "LV", "MT", "NL", "PL", "PT", "RO", "SI", "SK", "UK", "XI", "B",
];

/** What can stand between a label and its number: "VAT reg. no. ". */
const LABEL_END = "[ .:#-]*(?:(?:registration|reg|reference|ref)[ .:#-]*)?(?:(?:no|nr|n°|number|nummer)[ .:#-]*)?$";

/**
 * The label right before a number that says it is another number, e.g. "DK ".
 * `own`: the labels and codes that this register's numbers do carry.
 */
export function otherLabel(before: string, own: readonly string[] = []): string | null {
  const others = (list: readonly string[]) => list.filter((l) => !own.some((o) => o.toLowerCase() === l.toLowerCase())).join("|");
  const label =
    before.match(new RegExp(`(?<![\\p{L}\\d])(?:${others(OTHER_NUMBER_LABELS)})${LABEL_END}`, "iu")) ??
    before.match(new RegExp(`(?<![\\p{L}\\d])(?:${others(OTHER_COUNTRY_CODES)})[ .:#-]*$`, "u"));
  return label && label[0];
}

/** "company number", "Company Reg. No.", "registration number", "registered no.", "registry code", "business ID". */
export const REGISTRATION_NUMBER =
  "(?:(?:company|business) (?:registration|registered|reg\\.?) ?|(?:company|business|registration|registered|registry|register|reg\\.?) ?)(?:number|no|nr|n°|code|id)|company registration";

/** True when one of `names` stands right before a number: "CVR-nr. ", "company number is ". */
export function hasOwnLabel(before: string, names: readonly string[]): boolean {
  return names.length > 0 && new RegExp(`(?<![\\p{L}\\d])(?:${names.join("|")})[ .:#()-]*(?:(?:no|nr|n°|number|nummer|is)[ .:#()-]*)?$`, "iu").test(before);
}

/** A day written as eight digits after a word such as "incorporated" or "since". */
export function isCompactDate(before: string, digits: string): boolean {
  return (
    /(?<!\p{L})(?:incorporated|founded|established|registered|since|dated?|on)[ :]*(?:on )?$/iu.test(before) &&
    /^(?:(?:1[89]|20)\d\d(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|[12]\d|3[01])(?:0[1-9]|1[0-2])(?:1[89]|20)\d\d)$/.test(digits)
  );
}

/** A number in a text that can be the one meant. */
export interface Candidate {
  value: string;
  /** It stands right after the register's own name for it. */
  hasName: boolean;
}

/** The number meant, or all that could be. `same`: what two ways of writing one company's number have in common. */
export function choose(candidates: readonly Candidate[], same: (value: string) => string = (v) => v): NumberReading | null {
  const named = candidates.filter((c) => c.hasName);
  const values = new Map<string, string>();
  for (const c of named.length > 0 ? named : candidates) if (!values.has(same(c.value))) values.set(same(c.value), c.value);
  if (values.size === 0) return null;
  const [first] = values.values();
  return values.size === 1 ? { kind: "number", value: first } : { kind: "several", found: [...values.values()] };
}

export interface RegisterNumberSpec {
  /** Digit counts a number of this register can have. */
  lengths: readonly number[];
  /** Digit counts accepted when the number is the whole value. Default: `lengths`. */
  wholeLengths?: readonly number[];
  /** The register's own name for its numbers, e.g. ["CVR"]. Such a number is taken before all others. Read as patterns. */
  names?: readonly string[];
  /** What else its numbers may carry in front, e.g. ["DK", "VAT"]. Read as patterns. */
  labels?: readonly string[];
  /** How this register groups its digits, e.g. "3-3-3". Read inside a sentence too. */
  groups?: readonly string[];
  /** Another number that holds this register's number as its first group, e.g. a French VAT number. */
  holder?: RegExp;
  /** The register's check digit, or another rule that all its numbers follow. */
  valid?: (digits: string) => boolean;
  /**
   * A stricter rule for a register whose check digit is not used to refuse. It tells phone numbers apart inside a
   * sentence: digits in groups without the register's name, and plain digits beside a number that carries a label.
   */
  usualRule?: (digits: string) => boolean;
  /** What two ways of writing one company's number have in common. */
  same?: (digits: string) => string;
}

export function readRegisterNumber(value: string, spec: RegisterNumberSpec): NumberReading {
  const shortest = Math.min(...spec.lengths);
  const normalised = normaliseSeparators(value);
  const long = readingOfLongText(normalised, shortest);
  if (long) return long;
  const text = withoutClosingMark(normalised);
  const names = [...(spec.names ?? []), REGISTRATION_NUMBER];
  const labels = [...(spec.names ?? []), ...(spec.labels ?? [])];
  const valid = spec.valid ?? (() => true);
  const candidates: Candidate[] = [];
  for (const [, held] of spec.holder ? text.matchAll(new RegExp(spec.holder, `${spec.holder.flags}g`)) : []) {
    const digits = held.replace(/\D/g, "");
    if (valid(digits)) candidates.push({ value: digits, hasName: false });
  }
  // "CVRnr24256790", and "nr24256790" in "Reģ.nr24256790". Not "NO": that is Norway.
  const ownGlued = new RegExp(`^(?:(?:${labels.join("|") || "nr"})(?:no|nr|number|nummer)?|nr|number|nummer)?$`, "i");

  const unlabelled = text.replace(new RegExp(`^(?:${[...labels, REGISTRATION_NUMBER].join("|")})[\\s.:#-]*(?=\\d)`, "i"), "");
  // "+47 …" is a phone number.
  if (/^\+[\d\s.\-/()]{6,}$/.test(text)) return { kind: "not_ours", found: text };
  if (candidates.length === 0 && /^\d+(?:[\s.\-/]+\d+)*$/.test(unlabelled)) {
    const digits = unlabelled.replace(/\D/g, "");
    const shape = unlabelled.split(/\D+/).map((r) => r.length).join("-");
    const grouped = !unlabelled.includes("/") && (spec.groups?.includes(shape) || !hasOtherNumberShape(unlabelled));
    // "corporation number 9999 2025": with several lengths and no check digit, only groups of up to three are one number.
    const runsOn = spec.wholeLengths && unlabelled !== text && / /.test(unlabelled) && /\d{4}/.test(unlabelled);
    if (grouped && !runsOn && (spec.wholeLengths ?? spec.lengths).includes(digits.length)) {
      return valid(digits) ? { kind: "number", value: digits } : { kind: "not_ours", found: text, mistyped: true };
    }
    // A few digits alone can be a company name ("3663"); six or more are a number.
    // "CVR 99999993 8000" goes on: the name says where the number starts.
    if (unlabelled === text || !unlabelled.includes(" ")) return digits.length >= Math.min(shortest, 6) ? { kind: "not_ours", found: text } : { kind: "none" };
  }

  let notOurs: NotOurs | null = null;
  const unusual: Candidate[] = [];
  let hasLabelled = false;
  /** Digits after the register's own name that are no number of it: no other number may take their place. */
  let named: NotOurs | null = null;
  for (const c of digitClusters(text)) {
    if (c.isAmount || isCompactDate(c.before, c.digits)) continue;
    const other = otherLabel(c.before, labels);
    const hasName = other === null && hasOwnLabel(c.before, names);
    const whole = !c.gluedAfter && ownGlued.test(c.gluedBefore);
    const hasForm = whole && (!c.shape.includes("-") || spec.groups?.includes(c.shape)) && spec.lengths.includes(c.digits.length);
    const rule = c.shape.includes("-") && !hasName ? (spec.usualRule ?? valid) : valid;
    const isNumber = hasForm && rule(c.digits);
    if (isNumber && other === null) {
      const hasLabel = hasName || hasOwnLabel(c.before, labels);
      hasLabelled ||= hasLabel;
      (hasLabel || !spec.usualRule || spec.usualRule(c.digits) ? candidates : unusual).push({ value: c.digits, hasName });
      continue;
    }
    // "CVR 99999993 8000 Aarhus": the name says where the number starts, and its full length where it ends.
    const start = c.text.split(" ")[0];
    const startDigits = start.replace(/\D/g, "");
    if (
      hasName && whole && start !== c.text && startDigits.length >= 7 && spec.lengths.includes(startDigits.length) &&
      (start === startDigits || spec.groups?.includes(start.split(/\D/).map((r) => r.length).join("-"))) &&
      (spec.valid ? valid(startDigits) : startDigits.length === Math.max(...spec.lengths))
    ) {
      candidates.push({ value: startDigits, hasName });
      continue;
    }
    const found: NotOurs = isNumber
      ? { found: `${other}${c.text}`, fits: true }
      : hasForm && other === null ? { found: c.text, mistyped: true } : { found: `${c.gluedBefore}${c.text}${c.gluedAfter}` };
    if (hasName && c.digits.length >= shortest / 2) named ??= found;
    if (hasForm || c.longestRun >= shortest) notOurs ??= found;
  }
  if (named && !candidates.some((c) => c.hasName)) return { kind: "not_ours", ...named };
  return choose(hasLabelled ? candidates : [...candidates, ...unusual], spec.same) ?? (notOurs ? { kind: "not_ours", ...notOurs } : { kind: "none" });
}

/** What was sent, short enough to repeat in a refusal. */
export function quoteFound(found: string): string {
  return found.length > 40 ? `${found.slice(0, 40)}…` : found;
}

/** The refusal for digits that fit, or for more numbers than one: the number alone settles it. */
export function numberAloneRefusal(reading: NumberReading, field: string, register: string, otherwise = ""): Error | null {
  if (reading.kind === "several") {
    return inputRefusal(
      `'${field}' must be one number, and ${reading.found.slice(0, 3).map((n) => `"${n}"`).join(" and ")} could each be ${register}.`,
      field, `Send '${field}' as the number alone, without other words${otherwise}.`,
    );
  }
  if (reading.kind !== "not_ours" || !reading.fits) return null;
  return inputRefusal(
    `'${field}' must be ${register} alone, and "${quoteFound(reading.found)}" holds more than that.`,
    field, `Send '${field}' as the number alone, without other words, if it is ${register}${otherwise}.`,
  );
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
  const otherwise = takesNames ? ", or 'company_name' as a company name" : "";
  const alone = numberAloneRefusal(reading, field, register, otherwise);
  if (alone || reading.kind === "several") throw alone;
  throw inputRefusal(
    `'${field}' must be ${register}, and "${quoteFound(reading.found)}" is not one${reading.mistyped ? ": the digits do not follow the register's rule" : ""}.`,
    field,
    `Send '${field}' as ${register}${otherwise}.`,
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
  /** Modulus 11. No official source says that every new number follows it, so it only tells phone numbers apart. */
  danish: (d: string) => weighted(d, [2, 7, 6, 5, 4, 3, 2, 1]) % 11 === 0,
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
