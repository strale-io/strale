import type { CapabilityResult } from "../index.js";
import { readBoundedInt } from "../../lib/capability-input.js";
import { euipoEnvironment, euipoGet, malformed } from "./euipo-client.js";

/**
 * Search of EUIPO's register through its official Trademark search API 1.1.0
 * (`GET /trademarks`). Written from the published API description, read
 * 2026-12-24; the sentences relied on are quoted where they are used.
 *
 * Failure rule (lib/upstream-result.ts): "nothing found" is returned only when
 * EUIPO's answer has the documented shape and counts 0. An answer of another
 * shape, one that contradicts itself, and one that does not fit the search all
 * throw, unbilled.
 */

export const STATUSES = [
  "RECEIVED", "UNDER_EXAMINATION", "APPLICATION_PUBLISHED", "REGISTRATION_PENDING", "REGISTERED", "WITHDRAWN", "REFUSED",
  "OPPOSITION_PENDING", "APPEALED", "CANCELLATION_PENDING", "CANCELLED", "SURRENDERED", "EXPIRED", "APPEALABLE",
  "START_OF_OPPOSITION_PERIOD", "ACCEPTANCE_PENDING", "ACCEPTED", "REMOVED_FROM_REGISTER",
] as const;

const MAX_NAME_CHARACTERS = 250;
const MAX_SHORT_CHARACTERS = 60;
const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;
/** "size" is at least 10 in the API description. */
const MIN_PAGE_SIZE = 10;

export const NOTICE =
  "These are facts from EUIPO's register. They are not a view on whether a name is free to use or registrable, or on whether it " +
  "conflicts with another mark, and an empty result does not mean that it is free. Marks registered only in one country are not " +
  "in this register.";
export const ATTRIBUTION = "Source: European Union Intellectual Property Office (EUIPO). EUIPO does not endorse Strale.";
export const SANDBOX_NOTE = "TEST DATA: this came from EUIPO's sandbox, not from the register. Do not use it as a fact.";

// ─── Input ───────────────────────────────────────────────────────────────────

export interface TrademarkSearch {
  name: string | null;
  match: "contains" | "exact" | null;
  number: string | null;
  owner: string | null;
  nice_class: number | null;
  status: string | null;
  limit: number;
}

/** Trimmed text, or null when the field was left out. The length is checked before any pattern runs. */
function text(raw: unknown, field: string, max: number): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string" && typeof raw !== "number") throw new Error(`'${field}' must be text.`);
  const value = String(raw).trim();
  if (value.length > max) throw new Error(`'${field}' must be at most ${max} characters.`);
  return value === "" ? null : value;
}

/**
 * A name as it is searched: characters nobody can see are taken out (a zero-width
 * space, a soft hyphen, a text-direction mark), letters and accents are written
 * as one character, other forms of a letter or number as the plain ones (Ⅻ as XII,
 * ² as 2), and quotes, dashes and dots as a keyboard types them (’ as '). EUIPO
 * accepts only "keyboard symbols" in a name, so with any of these left in the
 * register can find nothing. `searched` shows the result.
 */
const written = (raw: string) => raw
  .replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "")
  .replace(/(\d)(?=[¼-¾⅐-⅞])/g, "$1 ") // 3½ is "3 1/2", not "31/2"
  .replace(/[\uff01-\uff5e]|(?![ªº])[\p{L}\p{N}]/gu, (c) => c.normalize("NFKC"))
  .normalize("NFC")
  .replace(/[‘’‚‛′‵´`ʹʻʼ]/g, "'")
  .replace(/[“”„‟″]/g, '"')
  .replace(/[\p{Pd}\u2212\u2043]/gu, "-")
  .replace(/\u2026/g, "...")
  .replace(/\u2044/g, "/")
  .replace(/\s+/g, " ").trim();

function phrase(raw: unknown, field: string): string | null {
  const given = text(raw, field, MAX_NAME_CHARACTERS);
  if (given === null) return null;
  const value = written(given);
  if (/[\p{Cc}\p{Cs}]/u.test(value)) throw new Error(`'${field}' must be text without control characters.`);
  if (/[\p{Co}\p{Cn}]/u.test(value)) throw new Error(`'${field}' must be text without characters that Unicode does not define: one of them has no meaning outside the font it was typed in.`);
  // Е and E look the same and are different letters to a register. μ is left alone: keyboards type it as the micro sign.
  if (value.split(/[^\p{L}\p{M}\p{N}]+/u).some((word) => /\p{Script=Latin}/u.test(word) && /(?!μ)[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(word))) {
    throw new Error(`'${field}' must be text in which each word uses one alphabet: a word here mixes Latin letters with Cyrillic or Greek ones, which can look the same. Type that word again.`);
  }
  // "An asterisk can be used as a wildcard with both the equal and not equal operators": it would widen the search unseen.
  if (value.includes("*")) throw new Error(`'${field}' must be text without an asterisk (*): EUIPO reads it as "any text". Leave it out; match "contains" already finds the text anywhere in the name.`);
  if (!/[\p{L}\p{N}]/u.test(value)) throw new Error(`'${field}' must be text with at least one letter or digit.`);
  return value;
}

/** EUIPO on the words of a mark: "Only European Union alphabets and keyboard symbols are accepted." It says nothing like it about owners. */
function markName(raw: unknown): string | null {
  const value = phrase(raw, "query");
  if (value === null) return null;
  if (/(?![\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{L}|(?![0-9])\p{N}/u.test(value)) {
    throw new Error("'query' must be text in Latin, Greek or Cyrillic letters and the digits 0 to 9: EUIPO accepts only European Union alphabets in the words of a trade mark.");
  }
  if (/(?!°)\p{So}/u.test(value)) {
    throw new Error("'query' must be text without signs such as ®, ™ or an emoji: EUIPO accepts only keyboard symbols in the words of a trade mark. Leave the sign out.");
  }
  return value;
}

function readNumber(raw: unknown): string | null {
  const value = text(raw, "number", MAX_SHORT_CHARACTERS)?.toUpperCase() ?? null;
  if (value === null || /^(?:\d{9}|W\d{8}[A-Z]?)$/.test(value)) return value;
  const zeros = /^\d{1,8}$/.test(value) ? ` Write this one with its leading zeros: "${value.padStart(9, "0")}" for an EU trade mark, "W${value.padStart(8, "0")}" for an international registration. They are different marks.` : "";
  throw new Error(`'number' must be an EU trade mark number of 9 digits (000984401), or W, 8 digits and sometimes a last letter (W00843427A) for an international registration that covers the EU.${zeros}`);
}

function readClass(raw: unknown): number | null {
  const value = text(raw, "nice_class", MAX_SHORT_CHARACTERS);
  if (value === null) return null;
  const n = /^\d{1,2}$/.test(value) ? Number(value) : 0;
  if (n < 1 || n > 45) throw new Error("'nice_class' must be one Nice class from 1 to 45.");
  return n;
}

function readStatus(raw: unknown): string | null {
  const value = text(raw, "status", MAX_SHORT_CHARACTERS);
  if (value === null) return null;
  const wanted = value.toUpperCase().replace(/[\s-]+/g, "_");
  if (!(STATUSES as readonly string[]).includes(wanted)) throw new Error(`'status' must be one of ${STATUSES.join(", ")}.`);
  return wanted;
}

export function readSearch(input: Record<string, unknown>): TrademarkSearch {
  const name = markName(input.query);
  const number = readNumber(input.number);
  const owner = phrase(input.owner, "owner");
  const nice_class = readClass(input.nice_class);
  const status = readStatus(input.status);
  const match = text(input.match, "match", MAX_SHORT_CHARACTERS)?.toLowerCase() ?? null;
  if (match !== null && match !== "contains" && match !== "exact") throw new Error("'match' must be contains or exact.");
  if (!name && !number) {
    throw new Error("Provide 'query' (the name of a trade mark) or 'number' (its EU trade mark number). 'owner', 'nice_class' and 'status' only narrow a search by name.");
  }
  if (number && (name || owner || nice_class !== null || status || match)) {
    throw new Error("'number' must be sent alone: it names one trade mark, so leave out 'query', 'match', 'owner', 'nice_class' and 'status'.");
  }
  return {
    name, number, owner, nice_class, status,
    match: name ? (match as "contains" | "exact" | null) ?? "contains" : null,
    limit: readBoundedInt(input.limit, "limit", { min: 1, max: MAX_LIMIT, fallback: DEFAULT_LIMIT }),
  };
}

// ─── Search expression ───────────────────────────────────────────────────────

/**
 * One value in RSQL. `unreserved = all-chars - reserved - " "` may stand bare, as
 * in EUIPO's example `wordMarkSpecification.verbalElement==*Dog*`. Any other is
 * `double-quoted`, where `escaped = "\", all-chars`.
 */
function value(raw: string): string {
  return /[\s"'();,=!~<>\\]/.test(raw) ? `"${raw.replace(/["\\]/g, "\\$&")}"` : raw;
}

export function rsql(s: TrademarkSearch): string {
  if (s.number) return `applicationNumber==${s.number}`;
  return [
    s.name && `wordMarkSpecification.verbalElement==${value(s.match === "exact" ? s.name : `*${s.name}*`)}`,
    s.owner && `applicants.name==${value(`*${s.owner}*`)}`,
    s.nice_class !== null && `niceClasses=all=(${s.nice_class})`,
    s.status && `status==${s.status}`,
  ].filter(Boolean).join(" and ");
}

// ─── Answer ──────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;
const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;

/** Optional text: absent is null, any other type is a malformed answer. */
function optional(row: Row, field: string): string | null {
  const v = row[field];
  if (v === undefined || v === null) return null;
  if (typeof v !== "string") throw malformed(`${field} was not text.`);
  return v.trim() || null;
}

function required(row: Row, field: string): string {
  const v = optional(row, field);
  if (v === null) throw malformed(`a record has no ${field}.`);
  return v;
}

function date(row: Row, field: string): string | null {
  const v = optional(row, field);
  if (v !== null && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw malformed(`${field} was not a date.`);
  return v;
}

export interface TrademarkRecord {
  name: string | null;
  number: string;
  status: string;
  basis: string | null;
  kind: string | null;
  type: string;
  nice_classes: number[];
  owners: { name: string | null; euipo_id: string | null }[];
  application_date: string | null;
  registration_date: string | null;
  designation_date: string | null;
  expiry_date: string | null;
}

function record(row: unknown): TrademarkRecord {
  if (!isRow(row)) throw malformed("a record was not an object.");
  const number = required(row, "applicationNumber");
  if (!/^(?:\d{9}|W\d{8}[A-Z]?)$/.test(number)) throw malformed("a record has no trade mark number in the documented form.");
  const classes = row.niceClasses;
  if (!Array.isArray(classes) || !classes.every((c) => Number.isInteger(c) && c >= 1 && c <= 45)) throw malformed("niceClasses was not a list of classes.");
  const words = row.wordMarkSpecification ?? {};
  const applicants = row.applicants ?? [];
  if (!isRow(words) || !Array.isArray(applicants) || !applicants.every(isRow)) throw malformed("a record has a field of another shape than documented.");
  return {
    name: optional(words, "verbalElement"),
    number,
    status: required(row, "status"),
    basis: optional(row, "markBasis"),
    kind: optional(row, "markKind"),
    type: required(row, "markFeature"),
    nice_classes: classes as number[],
    owners: applicants.map((a) => ({ name: optional(a, "name"), euipo_id: optional(a, "identifier") })),
    application_date: date(row, "applicationDate"),
    registration_date: date(row, "registrationDate"),
    designation_date: date(row, "designationDate"),
    expiry_date: date(row, "expiryDate"),
  };
}

/** Without case, accents and differences in spacing, quotes and dashes: EUIPO does not say how it compares them. */
const plain = (s: string) => written(s).normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/\s+/g, " ").trim();
/** The same without punctuation. */
const bare = (s: string) => plain(s).replace(/[^\p{L}\p{N}]/gu, "");

/** Whether the record's name, as published, is or holds the one asked for. */
function hasName(r: TrademarkRecord, s: TrademarkSearch): boolean {
  const [name, wanted] = [plain(r.name ?? ""), plain(s.name ?? "")];
  return s.match === "exact" ? name === wanted : name.includes(wanted);
}

/** Whether one owner's name, as published, holds every word asked for. */
export function hasOwner(r: TrademarkRecord, owner: string): boolean {
  const words = owner.split(" ").map(bare);
  return r.owners.some((o) => o.name !== null && words.every((w) => bare(o.name!).includes(w)));
}

/**
 * True when every owner of every record is named and none of them has the words
 * asked for: then the owner was not applied. One record that leaves a name out
 * proves nothing, because EUIPO may match on more than it shows.
 */
const ownerIgnored = (records: TrademarkRecord[], owner: string) =>
  records.length > 0 && records.every((r) => r.owners.length > 0 && r.owners.every((o) => o.name !== null) && !hasOwner(r, owner));

export function readAnswer(body: unknown, s: TrademarkSearch, size: number): { total: number; records: TrademarkRecord[] } {
  if (!isRow(body) || !Array.isArray(body.trademarks) || !isCount(body.totalElements) || !isCount(body.totalPages)) {
    throw malformed("it was not a list of trade marks with a count.");
  }
  if (body.page !== 0 || body.size !== size) throw malformed("it was another page than the one asked for.");
  const total = body.totalElements;
  if (body.trademarks.length !== Math.min(total, size)) throw malformed(`it counts ${total} trade marks and holds ${body.trademarks.length}.`);
  // All five fields are required in the API description. No empty answer is published, so 0 and 1 pages both fit "none".
  if (total === 0 && body.totalPages > 1) throw malformed(`it counts no trade mark on ${body.totalPages} pages.`);
  const records = body.trademarks.map(record);
  // Records that do not fit the search mean that it was not applied as sent.
  const fits = records.every((r) =>
    (!s.number || r.number === s.number) && (!s.status || r.status === s.status) && (s.nice_class === null || r.nice_classes.includes(s.nice_class)));
  if (!fits || (records.length > 0 && !records.some((r) => hasName(r, s))) || (s.owner !== null && ownerIgnored(records, s.owner))) {
    throw malformed("it holds trade marks that do not fit the search.");
  }
  return { total, records };
}

// ─── Search ──────────────────────────────────────────────────────────────────

function described(s: TrademarkSearch): string {
  if (s.number) return `the trade mark number ${s.number}`;
  return [
    `names ${s.match === "exact" ? "that are exactly" : "that contain"} "${s.name}"`,
    s.owner && `an owner whose name contains "${s.owner}"`,
    s.nice_class !== null && `Nice class ${s.nice_class}`,
    s.status && `status ${s.status}`,
  ].filter(Boolean).join(", with ");
}

/** Says so when EUIPO counts records whose published name or owner is not what was asked for. */
function unlike(s: TrademarkSearch, shown: TrademarkRecord[]): string {
  const others = shown.filter((r) => !hasName(r, s) || (s.owner !== null && !hasOwner(r, s.owner))).length;
  return others === 0 ? "" : ` In ${others} of the ${shown.length} shown, the ${s.owner ? "name or the owner's name" : "name"} as published does not hold the text searched; EUIPO counts them as matches.`;
}

/** What an answer cannot show, said where it can turn a real trade mark into "none". */
function blindSpots(s: TrademarkSearch, total: number): string {
  // EUIPO does not say whether é finds e. The sandbox trial compares them; its table says what to do with this sentence then.
  const accents = total === 0 && s.name ? " The search may treat accented and plain letters (é and e) as different: try both spellings." : "";
  // "the applicant information of a trade mark will be available once the basic application fee is paid"; and for a login
  // like ours, without a user, "the API may choose to hide specific parts of the trade mark information".
  if (s.owner) return accents + " EUIPO gives an owner only once the basic application fee is paid, and can leave parts of a record out, so trade marks of this owner can be absent here, new applications above all.";
  if (total === 0 && /^W\d{8}$/.test(s.number ?? "")) return " Some international registrations have a letter after the 8 digits (W00843427A); this number was searched without one.";
  return accents;
}

/**
 * The whole search, in whichever EUIPO system EUIPO_ENVIRONMENT names. The tool
 * itself refuses the sandbox; .github/scripts/euipo-sandbox-trial.mjs does not.
 */
export async function searchEuTrademarks(input: Record<string, unknown>): Promise<CapabilityResult> {
  const s = readSearch(input);
  const environment = euipoEnvironment();
  const query = rsql(s);
  const size = Math.max(MIN_PAGE_SIZE, s.limit);
  const body = await euipoGet("/trademarks", { query, page: 0, size, sort: "applicationDate:desc" });
  const { total, records } = readAnswer(body, s, size);
  const trademarks = records.slice(0, s.limit);
  const truncated = total > trademarks.length;
  const count = total === 0
    ? "EUIPO's answer: no trade mark matches."
    : `EUIPO counts ${total} matching trade mark${total === 1 ? "" : "s"}; ${truncated ? `${trademarks.length} of them ${trademarks.length === 1 ? "is" : "are"} shown` : "all are shown"}.`;
  return {
    output: {
      searched: { ...s, register_query: query, order: "newest application date first, as asked of EUIPO" },
      result: total === 0 ? "none" : "found",
      summary: `Searched for ${described(s)}. ${count}${truncated ? " Narrow the search with match exact, owner, nice_class or status to see the rest." : ""}${unlike(s, trademarks)}${blindSpots(s, total)}`,
      total_results: total,
      returned: trademarks.length,
      truncated,
      trademarks,
      notice: NOTICE,
      attribution: ATTRIBUTION,
      ...(environment === "sandbox" ? { test_data: SANDBOX_NOTE } : {}),
    },
    provenance: {
      source: environment === "sandbox" ? "EUIPO Trademark search API 1.1.0 (sandbox, test data)" : "EUIPO Trademark search API 1.1.0",
      source_url: "https://dev.euipo.europa.eu/product/trademark-search_110",
      fetched_at: new Date().toISOString(),
      acquisition_method: "direct_api",
      attribution: ATTRIBUTION,
    },
  };
}
