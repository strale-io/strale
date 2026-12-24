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
  /** Digits were sent, but not as a number of this register. */
  | { kind: "not_ours"; found: string }
  /** No register number was sent: a company name, or free text. */
  | { kind: "none" };

export interface DigitCluster {
  /** The digits and the separators between them, e.g. "556703-7485". */
  text: string;
  digits: string;
  /** Lengths of the digit runs, e.g. "6-4". */
  shape: string;
  longestRun: number;
  /** Text before the cluster. */
  before: string;
  /** Letters written directly against the first and the last digit. */
  gluedBefore: string;
  gluedAfter: string;
  /** An amount or a percentage: never a register number. */
  isAmount: boolean;
}

/** One kind of dash and one kind of space, so "0112038–9" reads as "0112038-9". */
export function normaliseSeparators(value: string): string {
  return value
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/[\u00a0\u2000-\u200a\u202f]/g, " ")
    .trim();
}

/** Digit runs, with runs joined by one space, dot, hyphen or slash kept together. */
export function digitClusters(text: string): DigitCluster[] {
  return [...text.matchAll(/\d+(?:[ .\-/]\d+)*/g)].map((m) => {
    const before = text.slice(0, m.index);
    const after = text.slice(m.index + m[0].length);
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
 * numbers (3-4).
 */
const OTHER_NUMBER_SHAPES = new Set(["4-2-2", "2-2-4", "7-1", "6-4", "2-7", "2-3-4", "6-5", "3-4"]);

/** True for digits grouped like a date or another country's number. */
export function hasOtherNumberShape(value: string): boolean {
  return OTHER_NUMBER_SHAPES.has(normaliseSeparators(value).split(/\D+/).map((r) => r.length).join("-"));
}

/** Words that say the number after them belongs to another register, or is no register number. */
const OTHER_NUMBER_LABELS = [
  "HRB", "HRA", "GnR", "CVR", "KVK", "SIREN", "SIRET", "CRO", "CHE", "FN", "IČO", "ICO", "KRS", "NIP", "REGON",
  "CIN", "UEN", "ACN", "ABN", "EIN", "CIK", "CNPJ", "OIB", "CUI", "VAT", "DUNS", "EORI",
  "tel", "telephone", "phone", "mobile", "fax",
];

export function hasOtherLabel(before: string, own: readonly string[] = []): boolean {
  const labels = OTHER_NUMBER_LABELS.filter((l) => !own.some((o) => o.toLowerCase() === l.toLowerCase()));
  return new RegExp(`(?<![\\p{L}\\d])(?:${labels.join("|")})[ .:#-]*(?:(?:no|nr|number)[ .:#-]*)?$`, "iu").test(before);
}

export interface RegisterNumberSpec {
  /** Digit counts a number of this register can have. */
  lengths: readonly number[];
  /** Digit counts accepted when the number is the whole value. Default: `lengths`. */
  wholeLengths?: readonly number[];
  /** Letters this register's numbers may carry in front, e.g. ["DK", "CVR"]. */
  labels?: readonly string[];
  /** This register's own grouping, where it is also in OTHER_NUMBER_SHAPES. */
  ownShape?: string;
}

export function readRegisterNumber(value: string, spec: RegisterNumberSpec): NumberReading {
  const text = normaliseSeparators(value);
  const labels = spec.labels ?? [];
  const shortest = Math.min(...spec.lengths);

  const unlabelled = labels.length
    ? text.replace(new RegExp(`^(?:${labels.join("|")})[\\s.:#-]*(?=\\d)`, "i"), "")
    : text;
  if (/^\d+(?:[\s.\-/]+\d+)*$/.test(unlabelled)) {
    const digits = unlabelled.replace(/\D/g, "");
    const shape = unlabelled.split(/\D+/).map((r) => r.length).join("-");
    const grouped = !unlabelled.includes("/") && (shape === spec.ownShape || !OTHER_NUMBER_SHAPES.has(shape));
    if (grouped && (spec.wholeLengths ?? spec.lengths).includes(digits.length)) return { kind: "number", value: digits };
    // A few digits alone can be a company name ("3663"); six or more are a number.
    return digits.length >= Math.min(shortest, 6) ? { kind: "not_ours", found: text } : { kind: "none" };
  }

  let notOurs: string | null = null;
  for (const c of digitClusters(text)) {
    if (c.isAmount) continue;
    const standsAlone =
      !c.gluedAfter &&
      (c.gluedBefore === "" || labels.some((l) => l.toLowerCase() === c.gluedBefore.toLowerCase())) &&
      !hasOtherLabel(c.before, labels);
    if (standsAlone && (!c.shape.includes("-") || c.shape === spec.ownShape) && spec.lengths.includes(c.digits.length)) {
      return { kind: "number", value: c.digits };
    }
    if (c.longestRun >= shortest) notOurs ??= `${c.gluedBefore}${c.text}${c.gluedAfter}`;
  }
  return notOurs ? { kind: "not_ours", found: notOurs } : { kind: "none" };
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
    `'${field}' must be ${register}, and "${quoteFound(reading.found)}" is not one.`,
    field,
    `Send '${field}' as ${register}${takesNames ? ", or 'company_name' as a company name" : ""}.`,
  );
}
