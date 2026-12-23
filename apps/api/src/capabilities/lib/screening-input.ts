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
 *    is screened as a company alone only when it can be nothing else
 *    (isClearlyCompany); otherwise, unless the caller says which it is, it is
 *    screened as both. Bundles pass no type: a register's company name can be
 *    a sole trader's own name.
 *
 * 2. Date of birth. A date not written YYYY-MM-DD was dropped without a word,
 *    so the caller believed the screen was narrowed when it was not. Now it is
 *    refused before any vendor call (no charge, DEC-14).
 */

export type ScreenAs = "person" | "company";

// The only endings that decide "company" on their own, in the case they are
// written in. None is a surname or can be read as initials.
export const COMPANY_FORMS: ReadonlySet<string> = new Set([
  "Ltd", "Limited", "Inc", "Incorporated", "Corporation",
  "GmbH", "S.r.l", "S.p.A", "A/S", "ApS", "Oyj", "d.o.o", "s.r.o",
]);

// Endings that are a legal form but can also end a person's name:
//  - a surname: SA, SE, SIA, AB, Corp;
//  - initials written after the name, as is usual in South Asia: "Perera JSC",
//    "Fernando L.L.C.", "Suresh Kumar K.K.". Any form of capitals only counts;
//  - a partnership or sole trader under the owner's own name: "Anna Berg & Co", EIRL.
// They never decide "company", however many words come before them
// (2026-12-23: they used to, and those people were then never screened as
// people). They only tell officer-pep-screen whom to take first.
export const AMBIGUOUS_FORMS: ReadonlySet<string> = new Set([
  "LTD", "INC", "Corp", "LLC", "L.L.C", "LLP", "PLC", "Plc", "plc", "SARL", "PJSC", "JSC", "OJSC", "CJSC", "OOO", "OYJ",
  "AB", "AS", "ASA", "HB", "KB", "ANS", "DA", "ehf", "hf", "Oy", "OY", "AG", "KG", "SE", "SA", "S.A", "SAS",
  "EIRL", "SRL", "Srl", "SpA", "BV", "B.V", "NV", "N.V", "OÜ", "SIA", "UAB", "a.s", "Tbk", "Bhd", "Pte", "Pty",
  "KK", "K.K", "Co",
]);

const bare = (form: string) => form.replace(/\./g, "").toUpperCase();
const FORMS_IN_CAPITALS = new Set([...COMPANY_FORMS, ...AMBIGUOUS_FORMS].map(bare));

/** A person or company under a trading name: "John Smith t/a Smith Plumbing Ltd". */
const TRADING_AS = /(?<![\p{L}\p{N}])(?:t\/as?|d\/b\/a|d\.b\.a|dba|(?:trading|doing business) as)(?![\p{L}\p{N}])/iu;

/** The last word, without a closing comma or full stop, or null when it is the whole name. */
function ending(name: string): string | null {
  const words = name.trim().split(/\s+/);
  return words.length < 2 ? null : words[words.length - 1].replace(/,$/, "").replace(/\.$/, "");
}

/**
 * True when the name can only be a company's: it ends in one of COMPANY_FORMS
 * in its written case, is not set all in capitals (where a surname and a legal
 * form look the same), and names no one trading under another name. Only the
 * last word counts: "Maria DA SILVA" ends in a surname.
 */
export function isClearlyCompany(name: string): boolean {
  const last = ending(name);
  return last !== null && COMPANY_FORMS.has(last) && !isAllCaps(name) && !TRADING_AS.test(name);
}

/** True when the name ends in any legal form, also in capitals, or is a trading name, but may still be a person's. */
export function mayBeCompany(name: string): boolean {
  const last = ending(name);
  if (last === null || isClearlyCompany(name)) return false;
  return TRADING_AS.test(name) || AMBIGUOUS_FORMS.has(last) || (isAllCaps(last) && FORMS_IN_CAPITALS.has(bare(last)));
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
 * one, a name that can only be a company's is screened as a company; anything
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
  if (isClearlyCompany(name)) return ["company"];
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
