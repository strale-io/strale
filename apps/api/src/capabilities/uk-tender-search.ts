import { registerCapability, type CapabilityInput } from "./index.js";
import { ResultCache } from "./lib/result-cache.js";
import { createCooldown, rateLimited } from "./lib/upstream-cooldown.js";
import { currentCallerKey } from "../lib/caller-scope.js";
import { InputShapeError, readBoundedInt } from "../lib/capability-input.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { discardBody } from "../lib/safe-fetch.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";

/**
 * uk-tender-search — notices open now on Contracts Finder, by keyword or CPV
 * code, through its keyless search API. At most one request per call, and no
 * stored copy beyond a few minutes in memory.
 *
 * One rule decides every match: the caller's words must be found here, in the
 * notice's title, description, reference or buyer. Contracts Finder only
 * narrows the list. It has word rules of its own (cleaner gives cleaning, LED
 * gives lead), so a notice it returns without the words is counted in left_out
 * and named in the summary, never returned as a match.
 *
 * Coverage: Contracts Finder only. Find a Tender, where notices under the
 * Procurement Act 2023 are published, has no search in its API, only a feed by
 * update date. On 2026-12-23 its `stages=tender` filter returned 4 of the 74
 * tender releases in the sample read, none under the 2023 Act, so a live
 * scan would leave most out without saying so. Every answer says this.
 *
 * What is left out on purpose (terms read 2026-12-23, lib/vendor-terms.data.json):
 *   - people: the description is never returned, because buyers write contact
 *     names, phone numbers and emails into it. Neither are postcodes or
 *     suppliers. An email or phone number in a title, buyer or reference is
 *     blanked, and none can be searched for. A person's name in a description
 *     can still be matched: the answer then shows which notices mention it,
 *     not the text.
 *   - links: the terms ask for permission before users are charged to follow a
 *     link to a Contracts Finder page. The answer carries the references.
 *
 * Failure rule (lib/upstream-result.ts): a source that does not answer, or
 * answers in another shape, throws and is not billed. It never reads as "no
 * tenders".
 */

const SEARCH_URL = "https://www.contractsfinder.service.gov.uk/api/rest/2/search_notices/json";
const LABEL = "Contracts Finder";
const TIMEOUT_MS = 20_000;

/** The source's own cap. On 2026-12-23 it held 636 open notices in all. */
export const MAX_HITS = 1000;

/** Contracts Finder refuses with a 403 when asked too often, and asks for five minutes without requests. */
const RATE_LIMIT_WAIT_S = 300;

export const ATTRIBUTION =
  "Contains public sector information licensed under the Open Government Licence v3.0. Source: Contracts Finder. " +
  "Strale is not affiliated with or endorsed by the UK government.";

export const COVERAGE_NOTE =
  "Covers notices open on Contracts Finder only. Find a Tender is not searched, and most UK notices under the Procurement " +
  "Act 2023 are published there, so nothing found here does not mean there is no tender. Read the full notice on " +
  "Contracts Finder, by its reference or title, before you act on it.";

const cooldown = createCooldown(LABEL);

/** Tests only: forget a rate-limit pause. */
export const resetCooldownForTests = cooldown.reset;

/** The same question within this time is answered from memory, with the time it was read. */
const CACHE_MS = 5 * 60_000;
/** One reply is at most every open notice, about 2.5 MB on 2026-12-23, so this keeps the cache under about 30 MB. */
const CACHE_ENTRIES = 12;

/**
 * Contracts Finder does not publish its limit, and one refusal stops every
 * caller for five minutes. So requests start this far apart, a call waits for
 * one turn at most, and one caller cannot use up the turns of the others.
 */
const GAP_MS = 3_000;
const MAX_WAIT_MS = 3_000;
const CALLER_WINDOW_MS = 60_000;
const CALLER_MAX = 8;

// ─── Input ───────────────────────────────────────────────────────────────────

const NOTICE_TYPES = {
  tender: "Contract",
  early_engagement: "PreProcurement",
  future_opportunity: "Pipeline",
} as const;
type NoticeType = keyof typeof NOTICE_TYPES;

const MATCHES = ["all_words", "any_word", "exact_phrase"] as const;
type Match = (typeof MATCHES)[number];

/** The regions Contracts Finder uses. It ignores one it does not know, so an unknown name is refused here. */
export const REGIONS = [
  "North East",
  "North West",
  "Yorkshire and The Humber",
  "East Midlands",
  "West Midlands",
  "East of England",
  "London",
  "South East",
  "South West",
  "Scotland",
  "Wales",
  "Northern Ireland",
] as const;

/** Words too common to search for. Contracts Finder skips them too. The answer lists each one it left out. */
const STOP_WORDS: ReadonlySet<string> = new Set("a an and are as at be but by for from if in into is no not of on or that the their then there these they this to was will with".split(" "));

/**
 * Information technology. Contracts Finder drops "IT" as the pronoun, so
 * "IT systems" gave every notice about systems. A caller's "it", in any case,
 * is read as this, never sent, and matched here against IT in capitals.
 */
const IT = "IT";

/** One thing to look for: a word, or parts that must stand side by side (R&D, e-learning, a whole phrase). */
export interface Term {
  /** As typed, in lower case except IT and short words typed in capitals. */
  text: string;
  parts: string[];
  /** Typed in capitals and short, such as LED: the same letters in lower case can be another word. */
  capitals: boolean;
}

export interface TenderQuery {
  terms: Term[];
  ignoredWords: string[];
  match: Match;
  cpvCode: string | null;
  noticeType: NoticeType | "any";
  region: string | null;
  minValue: number | null;
  maxValue: number | null;
  publishedFrom: string | null;
  deadlineFrom: string | null;
  deadlineTo: string | null;
  limit: number;
}

function readText(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new InputShapeError(`'${field}' must be a string.`);
  return value.trim() || null;
}

function readChoice<T extends string>(value: unknown, field: string, choices: readonly T[], fallback: T): T {
  const text = readText(value, field);
  if (!text) return fallback;
  const hit = choices.find((c) => c === text.toLowerCase());
  if (!hit) throw new InputShapeError(`'${field}' must be one of: ${choices.join(", ")}.`);
  return hit;
}

function readDate(value: unknown, field: string): string | null {
  const text = readText(value, field);
  if (!text) return null;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== text) {
    throw new InputShapeError(`'${field}' must be a date written YYYY-MM-DD.`);
  }
  return text;
}

function readPounds(value: unknown, field: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
    throw new InputShapeError(`'${field}' must be an amount in pounds, 0 or more.`);
  }
  return n;
}

/** Composed accents, I.T. as IT, and no possessive: "women's" would otherwise search for the letter s. */
function tidy(text: string): string {
  return text
    .normalize("NFC")
    .replace(/(?<![\p{L}\p{N}.])i\.\s?t(?![\p{L}\p{N}])/giu, IT)
    .replace(/(\p{L})['’]s(?![\p{L}\p{N}])/gu, "$1");
}

const rawWords = (text: string): string[] => tidy(text).match(/[\p{L}\p{N}]+/gu) ?? [];

/** Letters and digits only. IT in capitals (or I.T. in any case) stays apart from the word "it". */
const lower = (w: string) => (w === IT ? IT : w.toLowerCase());
export const wordsIn = (text: string): string[] => rawWords(text).map(lower);

const isAcronym = (w: string) => /^[A-Z]{2,5}s?$/.test(w);

/**
 * The caller's words. Parts written together (R&D, e-learning, 24/7) stay
 * together, because a single letter means nothing alone: "R&D" sent as "r d"
 * gave 473 of 635 notices. A slash between longer words separates them.
 */
export function readTerms(text: string): Term[] {
  const chunks = tidy(flatten(text))
    .replace(/(?<![\p{L}\p{N}])(\p{L})\s*&\s*(\p{L})(?![\p{L}\p{N}])/gu, "$1&$2")
    .match(/[\p{L}\p{N}]+(?:[&.+_'’/-][\p{L}\p{N}]+)*/gu);
  return (chunks ?? [])
    .flatMap((chunk) => (chunk.split("/").every((side) => side.length > 1) ? chunk.split("/") : [chunk]))
    .map((chunk) => {
      const parts = wordsIn(chunk).map((w) => (w === "it" ? IT : w));
      const capitals = parts.length === 1 && isAcronym(chunk);
      return { text: capitals ? chunk : parts.length === 1 ? parts[0] : chunk.toLowerCase(), parts, capitals };
    });
}

export function readQuery(input: CapabilityInput): TenderQuery {
  const keywords = readText(input.keywords, "keywords");
  const match = readChoice(input.match, "match", MATCHES, "all_words");
  if (keywords && keywords.length > 200) throw new InputShapeError("'keywords' must be at most 200 characters.");
  if (keywords && withoutContacts(keywords) !== keywords) {
    throw new InputShapeError("'keywords' must be about the work or the buyer, not an email address or phone number.");
  }
  if (keywords && /(?<![\p{L}\p{N}])\p{L}(?:\+\+|#)/u.test(flatten(keywords))) {
    throw new InputShapeError("'keywords' must be without names such as C++ or C#: Contracts Finder drops the signs and would search for the letter C.");
  }
  const typed = keywords ? readTerms(keywords) : [];
  const isCommon = (t: Term) => t.parts.length === 1 && STOP_WORDS.has(t.parts[0]);
  if (keywords && typed.every(isCommon)) {
    throw new InputShapeError("'keywords' must be more than common words such as 'the' or 'for'.");
  }
  // A phrase keeps its common words: they are part of it.
  const asPhrase = match === "exact_phrase" && typed.length > 0;
  const terms = asPhrase
    ? [{ text: typed.map((t) => (t.parts[0] === IT ? IT : t.text.toLowerCase())).join(" "), parts: typed.flatMap((t) => t.parts), capitals: false }]
    : [...new Map(typed.filter((t) => !isCommon(t)).map((t) => [t.text.toLowerCase(), t])).values()];
  const ignoredWords = asPhrase ? [] : [...new Set(typed.filter(isCommon).map((t) => t.text))];
  const letter = terms.find((t) => t.parts.length === 1 && /^\p{L}$/u.test(t.parts[0]));
  if (letter) {
    throw new InputShapeError(`'keywords' must be without a single letter on its own ("${letter.text}"). Add it to a phrase and set match to exact_phrase, or leave it out.`);
  }
  if (terms.flatMap((t) => t.parts).length > 12) throw new InputShapeError("'keywords' must be at most 12 words.");

  const cpvRaw = typeof input.cpv_code === "number" ? String(input.cpv_code).padStart(8, "0") : readText(input.cpv_code, "cpv_code");
  const cpv = cpvRaw?.match(/^(\d{8})(-\d)?$/)?.[1] ?? null;
  if (cpvRaw && (!cpv || cpv.startsWith("00"))) {
    throw new InputShapeError("'cpv_code' must be 8 digits, such as 90910000 for cleaning services.");
  }
  if (terms.length === 0 && !cpv) throw new InputShapeError("Provide 'keywords' (e.g. school cleaning), a 'cpv_code' (e.g. 90910000), or both.");

  const regionRaw = readText(input.region, "region");
  const region = regionRaw ? REGIONS.find((r) => r.toLowerCase() === regionRaw.toLowerCase().replace(/&/g, "and").replace(/\s+/g, " ")) : null;
  if (region === undefined) throw new InputShapeError(`'region' must be one of: ${REGIONS.join(", ")}.`);

  const minValue = readPounds(input.min_value_gbp, "min_value_gbp");
  const maxValue = readPounds(input.max_value_gbp, "max_value_gbp");
  if (minValue !== null && maxValue !== null && minValue > maxValue) {
    throw new InputShapeError("'min_value_gbp' must be at most 'max_value_gbp'.");
  }
  const deadlineFrom = readDate(input.deadline_from, "deadline_from");
  const deadlineTo = readDate(input.deadline_to, "deadline_to");
  if (deadlineFrom && deadlineTo && deadlineFrom > deadlineTo) {
    throw new InputShapeError("'deadline_from' must be on or before 'deadline_to'.");
  }

  return {
    terms,
    ignoredWords,
    match,
    cpvCode: cpv,
    noticeType: readChoice(input.notice_type, "notice_type", ["tender", "early_engagement", "future_opportunity", "any"] as const, "tender"),
    region,
    minValue,
    maxValue,
    publishedFrom: readDate(input.published_from, "published_from"),
    deadlineFrom,
    deadlineTo,
    limit: readBoundedInt(input.limit, "limit", { min: 1, max: 100, fallback: 25 }),
  };
}

// ─── Word matching ───────────────────────────────────────────────────────────

/** A word Contracts Finder can search for: not a common word, not IT, not a single letter. */
const canSend = (word: string) => word !== IT && word.length > 1 && !STOP_WORDS.has(word);

/**
 * What to ask the source for. A null keyword asks for every open notice.
 *
 * The answer only narrows the list. Contracts Finder gives "school cleaning"
 * every notice with either word, drops IT, finds single letters all over ("r d"
 * gave 473 of 635 notices) and joins words by rules of its own. A quoted phrase
 * it takes word for word, common words included.
 */
export function askSource(q: Pick<TenderQuery, "terms" | "match">): { keyword: string | null; words: string[]; phrase: boolean } {
  const parts = q.terms.flatMap((t) => t.parts);
  const words = [...new Set(parts.filter(canSend))];
  if (q.match === "exact_phrase" && parts.length > 1 && words.length > 0 && parts.every((w) => w.length > 1 && w !== IT)) {
    return { keyword: `"${parts.join(" ")}"`, words, phrase: true };
  }
  // With any_word, a notice that has only a word that cannot be sent would be missing from the list.
  const complete = q.match !== "any_word" || q.terms.every((t) => t.parts.some(canSend));
  return complete && words.length > 0 ? { keyword: words.join(" "), words, phrase: false } : { keyword: null, words: [], phrase: false };
}

/** Words that look like a form of another word and mean something else: news/new, UPS/up, HR/hrs. */
const NOT_A_FORM = new Set("news goods customs united evening ups hrs mrs".split(" "));
const IRREGULAR: Record<string, string> = { children: "child", women: "woman", men: "man" };

/** What a word can be the plural of. */
function singulars(w: string): string[] {
  if (IRREGULAR[w]) return [IRREGULAR[w]];
  const out: string[] = [];
  // Three letters only as in EVs and GPs; "bus" and "gas" are no plurals.
  if (w.length > 3 ? /[^s]s$/.test(w) : /^[a-z][^aeious]s$/.test(w)) out.push(w.slice(0, -1));
  if (/..(?:s|x|z|ch|sh)es$/.test(w)) out.push(w.slice(0, -2));
  if (/.[^aeiou]ies$/.test(w)) out.push(`${w.slice(0, -3)}y`);
  return out;
}

/** What a word in -ing or -ed can come from: cleaning/clean, caring/care (not car), planned/plan, supplied/supply. */
function verbs(w: string): string[] {
  if (/.[^aeiou]ied$/.test(w)) return [`${w.slice(0, -3)}y`];
  const root = w.match(/^(.{3,})(?:ing|ed)$/)?.[1];
  if (!root || !/[aeiouy]/.test(root)) return [];
  // One short vowel and one consonant: "car" would have doubled its r, so this is "care".
  if (/^[^aeiouy]*[aeiouy][^aeiouywx]$/.test(root)) return [`${root}e`];
  if (/^.{2,}([bdfglmnprtz])\1$/.test(root)) return [root, root.slice(0, -1)];
  return [root, `${root}e`];
}

function bases(w: string): string[] {
  if (NOT_A_FORM.has(w)) return [w];
  const names = [w, ...singulars(w)].filter((n) => !STOP_WORDS.has(n));
  return [...names, ...names.filter((n) => !NOT_A_FORM.has(n)).flatMap(verbs)];
}

/**
 * The same word, or two forms of it: plurals, -ing and -ed. Nothing else, on
 * purpose. A stemmer joined office with officer and electric with electricity;
 * against 635 saved notices it added ten times as many notices the source did
 * not have, for few it did. What is missed (cleaner/cleaning) the answer says.
 */
export function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (a === IT || b === IT || a[0] !== b[0]) return false;
  const forms = bases(a);
  return bases(b).some((w) => forms.includes(w));
}

/** The same word, or its singular or plural. */
const sameNoun = (a: string, b: string) => a === b || singulars(a).includes(b) || singulars(b).includes(a);

const FIELDS = ["reference", "title", "buyer", "description"] as const;
type Field = (typeof FIELDS)[number];
type Texts = Record<Field, string>;

export interface MatchedWord {
  word: string;
  /** Found as the caller typed it, or in the singular or plural; not only in -ing or -ed or, for LED, as "led". */
  as_typed: boolean;
  found_as: string[];
  found_in: Field[];
}

type Words = Record<Field, { raw: string[]; low: string[] }>;

const splitFields = (texts: Texts) =>
  Object.fromEntries(FIELDS.map((f) => { const raw = rawWords(texts[f]); return [f, { raw, low: raw.map(lower) }]; })) as Words;

/** Where a term stands in the notice, and in which forms; null when nowhere. Parts side by side are taken as written. */
function findTerm(notice: Words, term: Pick<Term, "text" | "parts" | "capitals">): MatchedWord | null {
  const forms = new Set<string>();
  const where: Field[] = [];
  let asTyped = false;
  const alone = term.parts.length === 1;
  for (const field of FIELDS) {
    // "IT-379-1798" is a tender number, not information technology.
    if (field === "reference" && alone && term.parts[0] === IT) continue;
    const { raw, low } = notice[field];
    let hit = false;
    for (let at = 0; at + term.parts.length <= low.length; at++) {
      if (!term.parts.every((part, i) => (alone ? sameWord(low[at + i], part) : low[at + i] === part))) continue;
      hit = true;
      const end = at + term.parts.length;
      forms.add((term.capitals ? raw : low).slice(at, end).join(" "));
      if (!alone || (sameNoun(low[at], term.parts[0]) && (!term.capitals || isAcronym(raw[at])))) asTyped = true;
    }
    if (hit) where.push(field);
  }
  return where.length > 0 ? { word: term.text, as_typed: asTyped, found_as: [...forms].slice(0, 5), found_in: where } : null;
}

/** The words found in a notice, or why it is no match. */
export function matchNotice(
  texts: Texts,
  q: Pick<TenderQuery, "terms" | "match">,
  ask: ReturnType<typeof askSource>,
): MatchedWord[] | "only_some_words" | "not_confirmed" | "not_asked" {
  const notice = splitFields(texts);
  const found = q.terms.map((t) => findTerm(notice, t)).filter((h) => h !== null);
  if (q.match === "any_word" ? found.length > 0 : found.length === q.terms.length) return found;
  if (found.length > 0) return "only_some_words";
  if (ask.phrase) return "not_confirmed";
  // Sent "learning" for e-learning, or nothing for IT: the source then rightly returned more than was asked for.
  if (!ask.keyword || ask.words.some((w) => findTerm(notice, { text: w, parts: [w], capitals: false }))) return "not_asked";
  return "not_confirmed";
}

// ─── Notices ─────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", pound: "£", euro: "€",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•",
};

function decodeOnce(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[String(name).toLowerCase()] ?? all;
    const code = parseInt(hex ?? dec, hex ? 16 : 10);
    return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  });
}

/** Contracts Finder escapes its text, some of it twice ("&amp;#039;"). */
export function plainText(raw: unknown): string {
  return typeof raw === "string" ? decodeOnce(decodeOnce(raw)).replace(/\s+/g, " ").trim() : "";
}

/** Longer than any field read on 2026-12-23 (3,300 characters), and short enough for the patterns below. */
const MAX_TEXT = 20_000;

/**
 * One way of writing for what looks the same: full-width letters and digits,
 * every kind of dash and space, and no invisible characters inside a word.
 */
export function flatten(text: string): string {
  return text
    .slice(0, MAX_TEXT)
    .normalize("NFKC")
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/[\p{Pd}\u2212]/gu, "-")
    .slice(0, MAX_TEXT);
}

// Repeats are bounded, so a long run of letters cannot make these slow.
const NAME = "[\\p{L}\\p{N}_.+'-]{1,64}";
const DOT = "(?:\\.|\\s?[\\[({]\\s?dot\\s?[\\])}]\\s?|\\sdot\\s)";
const DOMAIN = `(?:[\\p{L}\\p{N}_-]{1,63}${DOT}){1,8}`;
const END = "(?![\\p{L}\\p{N}_-])";
/** "[at]" counts as "@"; "Care @ Home" is no address. */
const EMAIL = new RegExp(`${NAME}\\s?(?:@|%40|[\\[({]\\s?at\\s?[\\])}])\\s?${DOMAIN}\\p{L}{2,24}${END}`, "giu");
/** "name at council.gov.uk"; only with a common ending, and not "at www.…", which is a website. */
const EMAIL_IN_WORDS = new RegExp(`${NAME}\\sat\\s(?!www\\.)${DOMAIN}(?:uk|com|org|net|eu|co|gov|info|io|ie|scot|wales|cymru|london)${END}`, "giu");
const REMOVED = "[contact removed]";

/** Not inside a longer number or a date: "2019/0123" and "24.0123" stay. */
const START = "(?<![\\p{L}\\p{N}_+])(?<!\\d[/.-])";
const PHONES: RegExp[] = [
  // Another country's number.
  new RegExp("(?<![\\p{L}\\p{N}_+])\\+(?!44)\\d[\\d\\s().-]{7,16}\\d(?!\\w)", "gu"),
  new RegExp(`${START}(?:(?:\\+|00)?44[\\s-]?(?:\\(0\\))?|\\(?0)\\s?\\d[\\d\\s()-]{6,12}\\d(?!\\w)`, "gu"),
  // 07700/900123 and 020.7946.0958. Three digits first, so a date is not taken for one.
  new RegExp(`${START}0\\d{2,4}[./]\\d{3,4}[\\s./-]?\\d{3,4}(?!\\w)`, "gu"),
  // Written against a letter: T02079460958, then any mobile number.
  /(?<![\p{L}\p{N}])(?:t|m|p|f|ph|tel|mob|fax|phone|call|mobile|telephone)(?:44|0)\d{9,10}(?!\d)/giu,
  /(?<!\d)(?:(?:00)?44|0)7\d{9}(?!\d)/gu,
];
/** A mobile number without its 0. */
const MOBILE_WITHOUT_0 = new RegExp(`${START}7\\d{3}[\\s-]?\\d{3}[\\s-]?\\d{3}(?!\\w)`, "gu");

/** A UK number has nine or ten digits after the 0 or 44; dates and references mostly do not. */
function blankPhone(hit: string): string {
  if (/^\+(?!44)/.test(hit)) return REMOVED;
  const digits = hit.replace(/\D/g, "").replace(/^(?:00)?44/, "").replace(/^0/, "").length;
  return digits === 9 || digits === 10 ? REMOVED : hit;
}

/** Blank an email address or phone number a buyer typed into a field that is returned. Other text comes back as it was. */
export function withoutContacts(text: string): string {
  const flat = flatten(text);
  let out = flat;
  // Twice, for two numbers written as "020 7946 0958/020 7946 0959".
  for (let pass = 0; pass < 2; pass++) {
    out = out.replace(EMAIL, REMOVED).replace(EMAIL_IN_WORDS, REMOVED);
    for (const pattern of PHONES) out = out.replace(pattern, blankPhone);
    out = out.replace(MOBILE_WITHOUT_0, REMOVED);
  }
  return out === flat ? text.slice(0, MAX_TEXT) : out;
}

/** A buyer's reference, unless it holds a contact detail. */
function referenceOf(item: Record<string, unknown>): string | null {
  const reference = plainText(item.noticeIdentifier);
  return reference && !flatten(reference).includes("@") && withoutContacts(reference) === reference ? reference : null;
}

/**
 * The text a search is matched against. The reference, title and buyer are
 * searched as they are returned. The description is never shown, so it is
 * cleaned harder: any run of nine or more digits goes, dates included, because
 * it is better to miss one than to match a person's number.
 */
export function searchableText(item: Record<string, unknown>): Texts {
  return {
    reference: referenceOf(item) ?? "",
    title: flatten(withoutContacts(plainText(item.title)).replaceAll(REMOVED, " ")),
    buyer: flatten(withoutContacts(plainText(item.organisationName)).replaceAll(REMOVED, " ")),
    description: flatten(plainText(item.description))
      .replace(EMAIL, " ")
      .replace(EMAIL_IN_WORDS, " ")
      .replace(/[^\s<>"]{1,200}(?:@|%40)[^\s<>"]{1,200}/g, " ")
      .replace(/\+?\(?\d[\d\s().\/-]{6,}\d/g, (run) => (run.replace(/\D/g, "").length >= 9 ? " " : run)),
  };
}

export interface Notice {
  notice_id: string;
  reference: string | null;
  title: string;
  buyer: string | null;
  notice_type: NoticeType;
  matched_words: MatchedWord[];
  cpv_codes: string[];
  cpv_match: "code_or_narrower" | "broader" | null;
  value_low_gbp: number | null;
  value_high_gbp: number | null;
  value_other_currency: { currency: "EUR" | "USD"; low: number | null; high: number | null } | null;
  published_date: string | null;
  deadline: string | null;
  contract_start: string | null;
  contract_end: string | null;
  regions: string[];
  regions_total: number;
  suitable_for_sme: boolean | null;
  suitable_for_vcse: boolean | null;
}

type Item = Record<string, unknown>;

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** 0 is how the source writes "not stated", and buyers type 0.01 or 1 to fill the field: 17 of 496 open tenders on 2026-12-23. */
function amount(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 1 ? v : null;
}

/**
 * The source has no currency field, so a buyer who works in another currency
 * says so in the text: "The currency of this project is Euro (€)". An amount
 * in euros or dollars with no pound sign anywhere is read the same way.
 */
export function otherCurrency(text: string): "EUR" | "USD" | null {
  // "is Euro", "will be in euros", "Currency: EUR"; not "must be pounds sterling, not euros".
  const stated = text.match(/\bcurrency\b[^.;:]{0,40}?(?::\s*|\b(?:is|be)\s+(?:in\s+)?(?:the\s+)?)(?:(euros?\b|EUR\b|€)|(US dollars?\b|USD\b|US\$))/i);
  if (stated) return stated[1] ? "EUR" : "USD";
  if (/£|\bGBP\b|\bpounds?\b|\bsterling\b/i.test(text)) return null;
  if (/€\s?\d|\bEUR\s?\d|\d\s?(?:€|EUR\b|euros?\b)/i.test(text)) return "EUR";
  return /US\$\s?\d|\bUSD\s?\d|\d\s?(?:USD|US dollars?)\b/i.test(text) ? "USD" : null;
}

/** The source writes 0001-01-01T00:00:00Z for "not stated". */
function statedTime(v: unknown): string | null {
  const text = str(v);
  if (!text) return null;
  const at = new Date(text);
  return Number.isNaN(at.getTime()) || at.getUTCFullYear() < 1900 ? null : text;
}

const ukDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });

/** The calendar day in the UK, YYYY-MM-DD. */
function ukDay(v: unknown): string | null {
  const text = statedTime(v);
  return text ? ukDate.format(new Date(text)) : null;
}

const ANY_REGION = "Any region";

/** A notice open worldwide names about 250 countries. UK regions come first, so none is cut. */
const MAX_REGIONS_SHOWN = 15;

function regionNames(item: Item): string[] {
  const names = [...new Set((str(item.regionText) ?? "").split(",").map((r) => r.trim()).filter(Boolean))];
  const uk = (r: string) => r === ANY_REGION || (REGIONS as readonly string[]).includes(r);
  return [...names.filter(uk), ...names.filter((r) => !uk(r))];
}

function noticeTypeOf(raw: unknown): NoticeType | null {
  return (Object.keys(NOTICE_TYPES) as NoticeType[]).find((k) => NOTICE_TYPES[k] === raw) ?? null;
}

/** What is kept of a notice: the fields to return and the text to search, contact details already taken out of both. */
interface ReadNotice {
  texts: Texts;
  fields: Omit<Notice, "matched_words" | "cpv_match">;
}

/** Whether a notice is filed under the code asked for or one below it. "90910000" stands for everything under 9091; two digits is the widest level. */
function cpvMatch(codes: string[], cpvCode: string | null): Notice["cpv_match"] {
  if (!cpvCode) return null;
  const prefix = cpvCode.replace(/0+$/, "").padEnd(2, "0");
  return codes.some((c) => c.startsWith(prefix)) ? "code_or_narrower" : "broader";
}

function toFields(item: Item, type: NoticeType): ReadNotice["fields"] {
  const cpvCodes = (str(item.cpvCodes) ?? "").split(/\s+/).filter((c) => /^\d{8}$/.test(c));
  const text = [item.title, item.description].map((t) => plainText(t).slice(0, MAX_TEXT)).join(" ");
  const regions = regionNames(item);
  const low = amount(item.valueLow);
  const high = amount(item.valueHigh);
  const currency = low === null && high === null ? null : otherCurrency(text);
  return {
    notice_id: str(item.id)!,
    reference: referenceOf(item),
    title: withoutContacts(plainText(item.title)),
    buyer: withoutContacts(plainText(item.organisationName)) || null,
    notice_type: type,
    cpv_codes: cpvCodes,
    value_low_gbp: currency ? null : low,
    value_high_gbp: currency ? null : high,
    value_other_currency: currency ? { currency, low, high } : null,
    published_date: ukDay(item.publishedDate),
    deadline: statedTime(item.deadlineDate),
    contract_start: ukDay(item.start),
    contract_end: ukDay(item.end),
    regions: regions.slice(0, MAX_REGIONS_SHOWN),
    regions_total: regions.length,
    suitable_for_sme: typeof item.isSuitableForSme === "boolean" ? item.isSuitableForSme : null,
    suitable_for_vcse: typeof item.isSuitableForVco === "boolean" ? item.isSuitableForVco : null,
  };
}

function unexpected(what: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(LABEL, `the reply had an unexpected shape (${what}).`, {
    code: "unexpected_reply",
    retryable: false,
  });
}

interface Reply {
  notices: ReadNotice[];
}
const cache = new ResultCache<Reply>({ ttlMs: CACHE_MS, maxEntries: CACHE_ENTRIES, now: () => Date.now() });
const underWay = new Map<string, Promise<Reply>>();
let nextTurn = 0;
const callerTimes = new Map<string, number[]>();

/** Tests only: forget kept replies and the turns taken. */
export function resetRequestsForTests(): void {
  cache.clear();
  underWay.clear();
  callerTimes.clear();
  nextTurn = 0;
}

function busy(detail: string, waitMs: number): UpstreamUnavailableError {
  return rateLimited(LABEL, `${detail} This call was not sent.`, {
    code: "rate_budget_spent",
    waitSeconds: Math.max(1, Math.ceil(waitMs / 1000)),
    ownBudget: true,
  });
}

/** Wait for a turn to ask the source, or refuse, unbilled, when the wait is too long. */
async function takeTurn(): Promise<void> {
  const now = Date.now();
  const wait = Math.max(0, nextTurn - now);
  if (wait > MAX_WAIT_MS) throw busy("other searches are waiting for it, and it must not be asked too often.", wait - MAX_WAIT_MS);

  const caller = currentCallerKey();
  if (caller) {
    for (const [key, times] of callerTimes) {
      const recent = times.filter((t) => t > now - CALLER_WINDOW_MS);
      if (recent.length > 0) callerTimes.set(key, recent);
      else callerTimes.delete(key);
    }
    const times = callerTimes.get(caller) ?? [];
    if (times.length >= CALLER_MAX) {
      throw busy(`you have made ${CALLER_MAX} new searches in a minute, the most one caller can.`, times[0] + CALLER_WINDOW_MS - now);
    }
    callerTimes.set(caller, [...times, now]);
  }
  nextTurn = now + wait + GAP_MS;
  if (wait > 0) await new Promise((done) => setTimeout(done, wait));
}

/** The open notices for a question, from memory when the same was asked minutes ago, and when they were read. */
async function searchNotices(q: TenderQuery, keyword: string | null): Promise<Reply & { readAt: number }> {
  const body = JSON.stringify({
    searchCriteria: {
      statuses: ["Open"],
      // Every type, so the answer can say when only another type matches.
      types: Object.values(NOTICE_TYPES),
      ...(keyword ? { keyword } : {}),
      ...(q.cpvCode ? { cpvCodes: [q.cpvCode] } : {}),
    },
    size: MAX_HITS,
  });
  const kept = cache.get(body);
  if (kept) return { ...kept.value, readAt: kept.cachedAt };

  let request = underWay.get(body);
  if (!request) {
    request = requestNotices(q, body).finally(() => underWay.delete(body));
    underWay.set(body, request);
  }
  const reply = await request;
  return { ...reply, readAt: cache.get(body)?.cachedAt ?? Date.now() };
}

async function requestNotices(q: TenderQuery, body: string): Promise<Reply> {
  cooldown.assertOpen();
  await takeTurn();
  // The source can have refused another call while this one waited.
  cooldown.assertOpen();

  let reply: { hitCount?: unknown; noticeList?: unknown };
  try {
    // unguarded-fetch-ok: fixed Contracts Finder host
    const res = await fetch(SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": STRALE_REGISTRY_USER_AGENT,
      },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 403 || res.status === 429) {
      await discardBody(res, "uk-tender-search: Contracts Finder rate limit");
      throw cooldown.start(RATE_LIMIT_WAIT_S);
    }
    if (!res.ok) {
      await discardBody(res, "uk-tender-search: Contracts Finder error status");
      throw httpUnavailable(LABEL, res.status);
    }
    reply = ((await readJsonWithLimit(res)) ?? {}) as typeof reply;
  } catch (err) {
    if (err instanceof SyntaxError) throw unexpected("not JSON");
    throw fetchUnavailable(LABEL, err);
  }

  const { hitCount, noticeList } = reply;
  if (typeof hitCount !== "number" || !Array.isArray(noticeList)) throw unexpected("no notice list");
  if (noticeList.length !== Math.min(hitCount, MAX_HITS)) throw unexpected("fewer notices than it counted");
  // The matching is done here, so a list the source cut would give a partial answer.
  if (noticeList.length >= MAX_HITS) {
    throw new InputShapeError(
      q.terms.length > 0
        ? "'keywords' must be narrower: Contracts Finder has too many notices to check for this search. Add a more specific word or a cpv_code."
        : "'cpv_code' must be narrower: Contracts Finder has too many notices to check for it. Add keywords.",
    );
  }
  const items = noticeList.map((entry: { item?: Item } | null) => {
    const item = entry?.item;
    if (!item || !str(item.id) || !str(item.title) || !str(item.noticeType) || !str(item.noticeStatus)) {
      throw unexpected("a notice without its id, title, type or status");
    }
    return item;
  });
  // A renamed status, type or field would otherwise read as "no tenders".
  if (items.length > 0 && !items.some((i) => i.noticeStatus === "Open" && noticeTypeOf(i.noticeType))) {
    throw unexpected("no notice with a known status and type");
  }
  if (items.length > 0 && !items.some((i) => str(i.description))) throw unexpected("no notice with a description");

  const notices = items.flatMap((item): ReadNotice[] => {
    const type = noticeTypeOf(item.noticeType);
    return item.noticeStatus === "Open" && type ? [{ texts: searchableText(item), fields: toFields(item, type) }] : [];
  });
  cache.set(body, { notices });
  setTimeout(() => cache.sweep(), CACHE_MS + 1_000).unref();
  return { notices };
}

// ─── Capability ──────────────────────────────────────────────────────────────

const TYPE_NAMES: Record<NoticeType | "any", [one: string, many: string]> = {
  tender: ["open tender", "open tenders"],
  early_engagement: ["open early engagement notice", "open early engagement notices"],
  future_opportunity: ["open future opportunity notice", "open future opportunity notices"],
  any: ["open notice of any type", "open notices of all types"],
};

function describeSearch(q: TenderQuery): string {
  const words = q.terms.map((t) => t.text).join(" ");
  const parts = [
    words ? { all_words: `all of: ${words}`, any_word: `any of: ${words}`, exact_phrase: `the phrase "${words}"` }[q.match] : null,
    q.cpvCode ? `CPV ${q.cpvCode}` : null,
    q.region,
  ].filter(Boolean);
  return parts.join(", ");
}

const WORD_FORMS =
  "Words are matched by rule: as typed, plurals, and forms in -ing and -ed. Other forms are not found, so try them too, such as cleaning as well as cleaner";

type LeftOut = Record<
  "value_not_stated" | "region_not_stated" | "deadline_not_stated" | "deadline_passed" | "only_some_words" | "not_confirmed",
  number
>;

/** Whether a notice passes the filters: yes, no, or the reason it cannot be told. */
function passesFilters(n: ReadNotice["fields"], q: TenderQuery, now: number): boolean | keyof LeftOut {
  if (q.publishedFrom && (!n.published_date || n.published_date < q.publishedFrom)) return false;
  // The source can still say Open after the closing time.
  if (n.deadline && Date.parse(n.deadline) < now) return "deadline_passed";

  // A notice that leaves a filtered field empty may still fit, so it is counted, not lost.
  if (q.region && n.regions_total === 0) return "region_not_stated";
  if (q.region && !n.regions.includes(q.region) && !n.regions.includes(ANY_REGION)) return false;

  if (q.minValue !== null || q.maxValue !== null) {
    const low = n.value_low_gbp ?? n.value_high_gbp;
    const high = n.value_high_gbp ?? n.value_low_gbp;
    if (low === null || high === null) return "value_not_stated";
    if ((q.minValue !== null && high < q.minValue) || (q.maxValue !== null && low > q.maxValue)) return false;
  }
  if (q.deadlineFrom || q.deadlineTo) {
    const day = ukDay(n.deadline);
    if (!day) return "deadline_not_stated";
    if ((q.deadlineFrom && day < q.deadlineFrom) || (q.deadlineTo && day > q.deadlineTo)) return false;
  }
  return true;
}

registerCapability("uk-tender-search", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const ask = askSource(q);
  const read = await searchNotices(q, ask.keyword);

  const now = Date.now();
  const leftOut: LeftOut = {
    value_not_stated: 0, region_not_stated: 0, deadline_not_stated: 0, deadline_passed: 0, only_some_words: 0, not_confirmed: 0,
  };
  const byType: Record<NoticeType, number> = { tender: 0, early_engagement: 0, future_opportunity: 0 };
  const matches: Notice[] = [];
  for (const { texts, fields } of read.notices) {
    const wanted = q.noticeType === "any" || fields.notice_type === q.noticeType;
    const passes = passesFilters(fields, q, now);
    if (passes === false) continue;
    const matched = q.terms.length > 0 ? matchNotice(texts, q, ask) : [];
    if (typeof matched === "string") {
      if (wanted && passes === true && matched !== "not_asked") leftOut[matched]++;
      continue;
    }
    if (passes !== true) {
      if (wanted) leftOut[passes]++;
      continue;
    }
    byType[fields.notice_type]++;
    if (wanted) matches.push({ ...fields, matched_words: matched, cpv_match: cpvMatch(fields.cpv_codes, q.cpvCode) });
  }

  const asTyped = (m: Notice) => m.matched_words.length === 0 || m.matched_words[q.match === "any_word" ? "some" : "every"]((w) => w.as_typed);
  // The code asked for before wider ones, the words as typed before other forms, then newest first.
  matches.sort(
    (a, b) =>
      Number(a.cpv_match === "broader") - Number(b.cpv_match === "broader") ||
      Number(asTyped(b)) - Number(asTyped(a)) ||
      (b.published_date ?? "").localeCompare(a.published_date ?? ""),
  );
  const notices = matches.slice(0, q.limit);
  const n = matches.length;
  const others = (Object.keys(NOTICE_TYPES) as NoticeType[])
    .filter((t) => q.noticeType !== "any" && t !== q.noticeType && byType[t] > 0)
    .map((t) => `${byType[t]} ${TYPE_NAMES[t][byType[t] === 1 ? 0 : 1]}`);
  const [one, many] = TYPE_NAMES[q.noticeType];
  const skipped = leftOut.value_not_stated + leftOut.region_not_stated + leftOut.deadline_not_stated;
  const otherForms = matches.filter((m) => !asTyped(m)).length;
  // Joined parts and IT are matched only as written.
  const words = q.match !== "exact_phrase" && q.terms.some((t) => t.parts.length === 1 && t.parts[0] !== IT);

  const summary = [
    n === 0
      ? `No ${one} on Contracts Finder for ${describeSearch(q)}.`
      : `${n} ${n === 1 ? one : many} on Contracts Finder for ${describeSearch(q)}.`,
    otherForms > 0
      ? `${otherForms === n ? (n === 1 ? "It has" : "All have") : `${otherForms} of them ${otherForms === 1 ? "has" : "have"}`} a word only in another form or in small letters, which can mean something else: see found_as.`
      : null,
    others.length > 0 ? `The same search also matches ${others.join(" and ")}; set notice_type to see them.` : null,
    skipped > 0 ? `${skipped} more left out because the notice does not state the value in pounds, region or deadline you filter on.` : null,
    leftOut.deadline_passed > 0 ? `${leftOut.deadline_passed} more left out because the deadline has passed.` : null,
    leftOut.only_some_words > 0
      ? `${leftOut.only_some_words} more ${leftOut.only_some_words === 1 ? "holds" : "hold"} only some of the words and ${leftOut.only_some_words === 1 ? "is" : "are"} left out; set match to any_word to see them.`
      : null,
    leftOut.not_confirmed > 0
      ? `${leftOut.not_confirmed} more ${leftOut.not_confirmed === 1 ? "was" : "were"} returned by Contracts Finder's own word rules, but ${q.match === "exact_phrase" ? "the phrase was" : "your words were"} not found in ${leftOut.not_confirmed === 1 ? "it, so it is" : "them, so they are"} left out.`
      : null,
    words && (n === 0 || otherForms > 0 || leftOut.not_confirmed > 0) ? `${WORD_FORMS}.` : null,
    n === 0 && q.match === "exact_phrase" && q.terms.length > 0 ? "A phrase is matched exactly as written; all_words also finds the words apart and in other forms." : null,
    q.terms.some((t) => t.parts.includes(IT)) ? "IT is read as information technology and matched only where a notice writes it in capitals." : null,
    q.ignoredWords.length > 0 ? `Common words not searched for: ${q.ignoredWords.join(", ")}.` : null,
    notices.length < n ? `The list holds the first ${notices.length}; raise limit for more.` : null,
  ].filter(Boolean).join(" ");

  return {
    output: {
      query: {
        keywords: q.terms.length > 0 ? q.terms.map((t) => t.text).join(" ") : null,
        ignored_words: q.ignoredWords,
        match: q.terms.length > 0 ? q.match : null,
        cpv_code: q.cpvCode,
        notice_type: q.noticeType,
        region: q.region,
        min_value_gbp: q.minValue,
        max_value_gbp: q.maxValue,
        published_from: q.publishedFrom,
        deadline_from: q.deadlineFrom,
        deadline_to: q.deadlineTo,
      },
      result: n > 0 ? "found" : "not_found",
      summary,
      total_matches: n,
      matches_by_type: byType,
      returned: notices.length,
      truncated: notices.length < n,
      left_out: leftOut,
      notices,
      coverage_note: COVERAGE_NOTE,
      attribution: ATTRIBUTION,
    },
    provenance: { source: "contractsfinder.service.gov.uk", fetched_at: new Date(read.readAt).toISOString() },
  };
});
