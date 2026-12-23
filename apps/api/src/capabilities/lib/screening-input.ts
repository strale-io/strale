import { inputRefusal } from "../../lib/capability-refusal.js";

/**
 * Input handling shared by the screening tools: sanctions-check, pep-check,
 * officer-pep-screen and adverse-media-check (audit Phase 0.2, 2026-12-20).
 *
 * Two defects fixed here:
 *
 * 1. Entity routing. sanctions-check sent a name to Dilisense's person or
 *    company endpoint by matching legal-form suffixes case-insensitively, so
 *    "Maria da Silva" (DA), "Lars Ab" (AB) or "Jean de la Co" (Co) were
 *    screened only as companies, and a sanctioned company without a suffix
 *    ("Rosneft") only as a person. A wrong route is a missed match. Now a name
 *    is screened as a company alone only when its last word is an unmistakable
 *    legal form in its written case and it is not set in capitals; otherwise, unless the
 *    caller says which it is, it is screened as both. Bundles pass no type:
 *    a register's company name can be a sole trader's own name.
 *
 * 2. Date of birth. A date not written YYYY-MM-DD was dropped without a word,
 *    so the caller believed the screen was narrowed when it was not. Now it is
 *    refused before any vendor call (no charge, DEC-14).
 */

export type ScreenAs = "person" | "company";

// Legal forms that nobody carries as a surname or as initials, in the case they
// are written in. Only these decide "company" on their own.
const UNMISTAKABLE_FORMS = new Set([
  "Ltd", "LTD", "Limited", "LLC", "L.L.C", "LLP", "Inc", "PLC", "Plc", "plc", "Corp", "Corporation",
  "GmbH", "SARL", "S.r.l", "S.p.A", "A/S", "ApS", "Oyj", "OYJ", "d.o.o", "s.r.o",
  "PJSC", "JSC", "OJSC", "CJSC", "OOO",
]);

// Legal forms that can also end a person's name: a surname (SA, SE, SIA, AB),
// initials after the name ("Suresh Kumar K.K.", "Rao NV"), or, for EIRL, a sole
// trader's own name. They never decide "company", however many words precede
// them (2026-12-23: with two words before them they used to, and a person was
// then never screened as one).
const AMBIGUOUS_FORMS = new Set([
  "AB", "AS", "ASA", "HB", "KB", "ANS", "DA", "ehf", "hf", "Oy", "OY", "AG", "KG", "SE", "SA", "S.A", "SAS",
  "EIRL", "SRL", "Srl", "SpA", "BV", "B.V", "NV", "N.V", "OÜ", "SIA", "UAB", "a.s", "Tbk", "Bhd", "Pte", "Pty",
  "KK", "K.K", "Co",
]);

function lastWord(name: string): { last: string; before: string[] } {
  const words = name.trim().split(/\s+/);
  return { last: words[words.length - 1].replace(/,$/, "").replace(/\.$/, ""), before: words.slice(0, -1) };
}

/**
 * True when the name ends in an unmistakable legal form, in its written case.
 * Only the last word counts: a capitalised particle inside a name ("Maria DA
 * SILVA") is not a legal form. "Co" counts only after "&": "Anna Co." may be
 * a person.
 */
export function hasLegalForm(name: string): boolean {
  const { last, before } = lastWord(name);
  if (before.length === 0) return false;
  return UNMISTAKABLE_FORMS.has(last) || (last === "Co" && before[before.length - 1] === "&");
}

/** True when the name ends in a word that is a legal form but may also be part of a person's name. */
export function mayEndInLegalForm(name: string): boolean {
  const { last, before } = lastWord(name);
  return before.length > 0 && !hasLegalForm(name) && AMBIGUOUS_FORMS.has(last);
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
 * one, a name with an unmistakable legal form in its written case is a company; anything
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
