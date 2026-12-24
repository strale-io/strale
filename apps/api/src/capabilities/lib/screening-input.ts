import { inputRefusal } from "../../lib/capability-refusal.js";

/**
 * Input handling shared by sanctions-check and pep-check (audit Phase 0.2,
 * 2026-12-20).
 *
 * Two defects fixed here:
 *
 * 1. Entity routing. sanctions-check sent a name to Dilisense's person or
 *    company endpoint by matching legal-form suffixes case-insensitively, so
 *    "Maria da Silva" (DA), "Lars Ab" (AB) or "Jean de la Co" (Co) were
 *    screened only as companies, and a sanctioned company without a suffix
 *    ("Rosneft") only as a person. A wrong route is a missed match. Now a name
 *    is screened as a company alone only when its last word is a legal form in
 *    its written case and it is not set in capitals; otherwise, unless the
 *    caller says which it is, it is screened as both. Bundles pass no type:
 *    a register's company name can be a sole trader's own name.
 *
 * 2. Date of birth. A date not written YYYY-MM-DD was dropped without a word,
 *    so the caller believed the screen was narrowed when it was not. Now it is
 *    refused before any vendor call (no charge, DEC-14).
 */

export type ScreenAs = "person" | "company";

// Legal forms, matched in the case they are written in. Lower-case words that
// collide with name particles (da, de, as, ab) are deliberately absent.
export const LEGAL_FORMS = new Set([
  "AB", "AS", "ASA", "A/S", "ApS", "HB", "KB", "ANS", "DA", "ehf", "hf", "Oy", "OY", "Oyj", "OYJ",
  "Ltd", "LTD", "Limited", "LLC", "L.L.C", "LLP", "Inc", "PLC", "Plc", "plc",
  "Corp", "Corporation", "Co",
  "GmbH", "AG", "KG", "SE", "SA", "S.A", "SAS", "SARL", "EIRL", "SRL", "Srl", "S.r.l", "SpA", "S.p.A",
  "BV", "B.V", "NV", "N.V",
  "OÜ", "SIA", "UAB", "d.o.o", "s.r.o", "a.s",
  "PJSC", "JSC", "OJSC", "CJSC", "OOO",
  "Tbk", "Bhd", "Pte", "Pty", "KK", "K.K",
]);

/**
 * True when the name ends in a legal form, in its written case. Only the last
 * word counts: a capitalised particle inside a name ("Maria DA SILVA",
 * "Ahmad AS-SAYED") is not a legal form. A short form that could also be a
 * surname (AB, AS, ASA, SE, AG, SIA, SAS ...) needs at least two words before
 * it, since "Lee AG" or "Hiroshi ASA" may be a person; "Volvo Cars AB"
 * counts, "Spotify AB" is screened both ways. Only short forms that are never
 * a name (Ltd, Inc, LLC, PLC, JSC ...) count after a single word. "Co" counts
 * only when written "Co." or after "&".
 */
// Short forms that are never a person's name, so one word before them is
// enough. Every other form of two or three letters needs two words before it.
export const NEVER_A_NAME = new Set(["Ltd", "LTD", "LLC", "LLP", "Inc", "PLC", "Plc", "plc", "ApS", "Oyj", "OYJ", "JSC", "OOO"]);

export function hasLegalForm(name: string): boolean {
  const words = name.trim().split(/\s+/);
  if (words.length < 2) return false;
  const raw = words[words.length - 1].replace(/,$/, "");
  const last = raw.replace(/\.$/, "");
  if (!LEGAL_FORMS.has(last)) return false;
  if (last === "Co") return raw === "Co." || words[words.length - 2] === "&";
  if (/^[A-Za-z]{2,3}$/.test(last) && !NEVER_A_NAME.has(last)) return words.length >= 3;
  return true;
}

/** True when the name has letters and none of them is lower case. */
function isAllCaps(name: string): boolean {
  return /\p{L}/u.test(name) && !/\p{Ll}/u.test(name);
}

const PERSON_TYPES = new Set(["person", "individual", "natural_person"]);
const COMPANY_TYPES = new Set(["company", "entity", "organisation", "organization", "business", "legal_entity"]);
const BOTH_TYPES = new Set(["both", "any"]);

/**
 * Which Dilisense endpoints to query. An explicit entity_type wins. Without
 * one, a name with a legal form in its written case is a company; anything
 * else is screened both ways, because a wrong guess misses a listed party.
 */
export function screenAs(name: string, entityType: unknown, field = "entity_type"): ScreenAs[] {
  if (entityType !== undefined && entityType !== null && entityType !== "") {
    const t = String(entityType).trim().toLowerCase();
    if (PERSON_TYPES.has(t)) return ["person"];
    if (COMPANY_TYPES.has(t)) return ["company"];
    if (BOTH_TYPES.has(t)) return ["person", "company"];
    throw inputRefusal(
      `'${field}' must be "person", "company" or "both".`,
      field,
      `Send '${field}' as "person", "company" or "both", or leave it out to screen the name both ways.`,
    );
  }
  if (!isAllCaps(name) && hasLegalForm(name)) return ["company"];
  return ["person", "company"];
}

/**
 * The entity type a caller forced, as "person" or "company", or undefined when
 * none was given or it is "both"/unrecognised (the caller then auto-detects).
 * Same vocabulary and case-insensitivity as screenAs, so one tool family
 * accepts one set of spellings.
 */
export function forcedEntityType(entityType: unknown): "person" | "company" | undefined {
  if (typeof entityType !== "string") return undefined;
  const t = entityType.trim().toLowerCase();
  if (PERSON_TYPES.has(t)) return "person";
  if (COMPANY_TYPES.has(t)) return "company";
  return undefined;
}

/**
 * A date of birth as Dilisense wants it (DD/MM/YYYY), or undefined when none
 * was given. A value in any other shape, or not a real calendar date, is
 * refused rather than silently dropped.
 */
export function parseBirthDate(raw: unknown, field: string): { iso: string; dilisense: string } | undefined {
  if (raw === undefined || raw === null) return undefined;
  const value = String(raw).trim();
  if (!value) return undefined;
  const m = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const fix = `Send '${field}' as YYYY-MM-DD, for example 1970-01-31, or leave it out.`;
  if (!m) {
    throw inputRefusal(`'${field}' must be a date written YYYY-MM-DD.`, field, fix);
  }
  const [, y, mo, d] = m;
  const year = Number(y);
  const month = Number(mo);
  const day = Number(d);
  const probe = new Date(Date.UTC(year, month - 1, day));
  const valid =
    probe.getUTCFullYear() === year && probe.getUTCMonth() === month - 1 && probe.getUTCDate() === day;
  if (!valid || year < 1900 || probe.getTime() > Date.now()) {
    throw inputRefusal(`'${field}' is not a real past date.`, field, fix);
  }
  return { iso: value, dilisense: `${d}/${mo}/${y}` };
}

/** How many matches a screening answer lists; match_count carries the total. */
export const MAX_LISTED_MATCHES = 10;
