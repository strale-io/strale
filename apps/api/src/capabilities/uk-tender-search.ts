import { setImmediate as nextTurn } from "node:timers/promises";
import { registerCapability, type CapabilityInput } from "./index.js";
import { InputShapeError, readBoundedInt } from "../lib/capability-input.js";
import { logWarn } from "../lib/log.js";
import { readJsonWithLimit, ResourceLimitError } from "../lib/resource-limits.js";
import { discardBody } from "../lib/safe-fetch.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";

/**
 * uk-tender-search — notices open now on Contracts Finder, by keyword or CPV
 * code, through its keyless search API.
 *
 * The whole open list is read in one request (635 notices, 2 MB, 5 to 20
 * seconds), kept in memory and shared by every caller. Unless the tool is
 * switched off, jobs/uk-tender-list.ts reads it ten seconds after boot and
 * again every half hour, so a call seldom has to wait for it. All matching is
 * done here. The source's own search is not used: it joins words by rules it
 * does not publish (LED gives lead), drops IT, reads "children's" and "&" its
 * own way, and refuses callers who ask often.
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
 *     suppliers. Emails and phone numbers in the usual ways of writing are
 *     taken out of every text before the list is kept, and refused as a
 *     search. A person's name in a description can still be matched: the
 *     answer then shows which notices mention it, not the text.
 *   - links: the terms ask for permission before users are charged to follow a
 *     link to a Contracts Finder page. The answer carries the references.
 *
 * Failure rule (lib/upstream-result.ts): a list that cannot be read, is cut
 * short, has another shape or is too old throws and is not billed. It never
 * reads as "no tenders".
 */

const SEARCH_URL = "https://www.contractsfinder.service.gov.uk/api/rest/2/search_notices/json";
const LABEL = "Contracts Finder";
/** For the read itself, which goes on when a caller has stopped waiting. */
const READ_TIMEOUT_MS = 45_000;
/** One caller waits this long. The wallet path ends a call after 15 seconds (lib/execution-routing.ts). */
const CALLER_WAIT_MS = 13_000;

/** The source's own cap on one reply. */
export const MAX_NOTICES = 1000;
/** The most one call returns. The answer says so when there are more: there are no further pages. */
const MAX_RETURNED = 100;
/** Fewer open notices than this is a source with a fault, not an answer. Half of the 635 on 2026-12-23. */
export const MIN_NOTICES = 300;

/** No answer is given from a list older than this, and it is dropped from memory. */
const MAX_AGE_MS = 60 * 60_000;
/** After a failed read the source is left alone this long, by every caller and the job. */
const REST_AFTER_FAILURE_S = 60;
/** Contracts Finder refuses with a 403 when asked too often, and asks for five minutes without requests. */
const REST_AFTER_REFUSAL_S = 300;

export const ATTRIBUTION =
  "Contains public sector information licensed under the Open Government Licence v3.0. Source: Contracts Finder. " +
  "Strale is not affiliated with or endorsed by the UK government.";

export const COVERAGE_NOTE =
  "Covers notices open on Contracts Finder only. Find a Tender is not searched, and most UK notices under the Procurement " +
  "Act 2023 are published there, so nothing found here does not mean there is no tender. Read the full notice on " +
  "Contracts Finder, by its reference or title, before you act on it.";

// ─── Input ───────────────────────────────────────────────────────────────────

const NOTICE_TYPES = {
  tender: "Contract",
  early_engagement: "PreProcurement",
  future_opportunity: "Pipeline",
} as const;
type NoticeType = keyof typeof NOTICE_TYPES;

const MATCHES = ["all_words", "any_word", "exact_phrase"] as const;
type Match = (typeof MATCHES)[number];

/** The regions Contracts Finder uses. */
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

/** Words too common to search for. The answer lists each one it left out. */
const STOP_WORDS: ReadonlySet<string> = new Set("a an and are as at be but by for from if in into is no not of on or that the their then there these they this to was will with".split(" "));

/**
 * Information technology. A caller's "it", in any case, is read as this and
 * matched against IT in capitals, never against the pronoun.
 */
const IT = "IT";

/** One thing to look for: a word, or parts that must stand side by side (R&D, e-learning, a whole phrase). */
export interface Term {
  /** As typed, in lower case except IT and short words typed in capitals. Shown to the caller. */
  text: string;
  parts: string[];
  /** Typed in capitals and short, such as LED: the same letters in lower case can be another word. */
  capitals: boolean;
}

export interface TenderQuery {
  terms: Term[];
  ignoredWords: string[];
  /** Search signs that do nothing here, each with what to do instead. */
  notes: string[];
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
  const given = typeof value === "string" ? readText(value, field) : value;
  if (given === undefined || given === null) return null;
  const n = typeof given === "string" ? Number(given) : given;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
    throw new InputShapeError(`'${field}' must be an amount in pounds, 0 or more.`);
  }
  return n;
}

/** I.T., however typed, as IT. */
const spellIT = (text: string) => text.replace(/(?<![\p{L}\p{N}.])i\.\s?t(?![\p{L}\p{N}])/giu, IT);

/** Where a contact was taken out. It is no word, so a phrase cannot run across the gap. */
const GAP = "\uFFFC";

/**
 * Words as written, and "&", which is read as "and". No possessive: "women's"
 * is "women", or the letter s would be a word. Other signs only separate, so
 * "follow-up", "follow up" and "follow/up" are the same two words.
 */
const rawWords = (text: string): string[] =>
  spellIT(text.normalize("NFC"))
    .replace(/(\p{L})'s(?![\p{L}\p{N}])/giu, "$1")
    .match(/[\p{L}\p{N}]+|[&\uFFFC]/gu) ?? [];

/** IT in capitals (or I.T. in any case) stays apart from the word "it". */
const lower = (w: string) => (w === IT ? IT : w.toLowerCase());
const comparable = (w: string) => (w === "&" ? "and" : lower(w));

/** The caller's words: "it" in any case is information technology. */
const askedWords = (text: string) => rawWords(text).filter((w) => w !== GAP).map((w) => (/^it$/i.test(w) ? IT : comparable(w)));

const isAcronym = (w: string) => /^[A-Z]{2,5}s?$/.test(w);

/**
 * The caller's words. Parts written together (R&D, e-learning, 24/7) stay
 * together, because a single letter means nothing alone. A slash between
 * words separates them, but not in a reference such as AB/21/339.
 */
export function readTerms(text: string): Term[] {
  const chunks = spellIT(flatten(text))
    .replace(/(?<![\p{L}\p{N}])(\p{L})\s*&\s*(\p{L})(?![\p{L}\p{N}])/gu, "$1&$2")
    .match(/[\p{L}\p{N}]+(?:[&.+_'/-][\p{L}\p{N}]+)*/gu);
  return (chunks ?? [])
    .flatMap((chunk) => (chunk.split("/").every((side) => /^\p{L}{2,}$/u.test(side)) ? chunk.split("/") : [chunk]))
    .map((chunk) => {
      const parts = askedWords(chunk);
      const capitals = parts.length === 1 && isAcronym(chunk) && parts[0] !== IT;
      return { text: capitals ? chunk : parts[0] === IT && parts.length === 1 ? IT : chunk.toLowerCase(), parts, capitals };
    });
}

/** Signs that other search boxes act on. Said in the answer, because they change nothing here. */
function searchSigns(keywords: string, match: Match): string[] {
  const flat = flatten(keywords).trim();
  const phrase = match === "exact_phrase";
  const inner = phrase ? flat.replace(/^["\u201c\u201d]|["\u201c\u201d]$/g, "") : flat;
  const commands = phrase ? [] : [...new Set(inner.match(/(?<=\S\s+)(?:AND|OR|NOT)(?=\s+\S)/g) ?? [])];
  return [
    /["\u201c\u201d]/.test(inner)
      ? `Quotation marks have no effect${phrase ? " inside a phrase" : "; set match to exact_phrase to search for a phrase"}.`
      : null,
    commands.length > 0
      ? `${commands.join(" and ")} ${commands.length === 1 ? "is an ordinary word here, not a command" : "are ordinary words here, not commands"}; match sets how the words combine${commands.includes("NOT") ? ", and no word can be excluded" : ""}.`
      : null,
    !phrase && /[\p{L}\p{N}][*?](?!\S)|(?:^|\s)[-+]\p{L}/u.test(inner) ? "A *, + or - beside a word has no effect." : null,
  ].filter((n) => n !== null);
}

/** A whole phrase as one term. Its "&" and its common words are part of it. */
function phraseOf(keywords: string): Term {
  const text = spellIT(flatten(keywords)).replace(/["\u201c\u201d]/g, " ").replace(/\s+/g, " ").trim();
  return { text: text.split(" ").map((w) => (/^it$/i.test(w) ? IT : w.toLowerCase())).join(" "), parts: askedWords(text), capitals: false };
}

export function readQuery(input: CapabilityInput): TenderQuery {
  const keywords = readText(input.keywords, "keywords");
  const match = readChoice(input.match, "match", MATCHES, "all_words");
  if (keywords && keywords.length > 200) throw new InputShapeError("'keywords' must be at most 200 characters.");
  if (keywords && withoutContacts(keywords) !== keywords) {
    throw new InputShapeError("'keywords' must be about the work or the buyer, not an email address or phone number.");
  }
  if (keywords && /(?<![\p{L}\p{N}])\p{L}(?:\+\+|#)/u.test(flatten(keywords))) {
    throw new InputShapeError("'keywords' must be without names such as C++ or C#: signs are not searched, and the letter C alone says nothing.");
  }
  const typed = keywords ? readTerms(keywords) : [];
  const isCommon = (t: Term) => t.parts.length === 1 && STOP_WORDS.has(t.parts[0]);
  if (keywords && typed.every(isCommon)) {
    throw new InputShapeError("'keywords' must be more than common words such as 'the' or 'for'.");
  }
  // A phrase keeps its common words: they are part of it.
  const asPhrase = match === "exact_phrase" && typed.length > 0;
  const terms = asPhrase
    ? [phraseOf(keywords!)]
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
    notes: keywords ? searchSigns(keywords, match) : [],
    match,
    cpvCode: cpv,
    noticeType: readChoice(input.notice_type, "notice_type", ["tender", "early_engagement", "future_opportunity", "any"] as const, "tender"),
    region,
    minValue,
    maxValue,
    publishedFrom: readDate(input.published_from, "published_from"),
    deadlineFrom,
    deadlineTo,
    // A blank limit is one not given, as in the other fields; as a number it would be 0.
    limit: readBoundedInt(typeof input.limit === "string" ? readText(input.limit, "limit") : input.limit, "limit", { min: 1, max: MAX_RETURNED, fallback: 25 }),
  };
}

// ─── Word matching ───────────────────────────────────────────────────────────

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
 * purpose: a stemmer joined office with officer and electric with electricity.
 * What is missed (cleaner/cleaning) the answer says.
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

function splitFields(texts: Texts): Words {
  return Object.fromEntries(FIELDS.map((f) => { const raw = rawWords(texts[f]); return [f, { raw, low: raw.map(comparable) }]; })) as Words;
}

/** Where a term stands in the notice, and in which forms; null when nowhere. A phrase, of one word too, and parts side by side are taken as written. */
function findTerm(notice: Words, term: Term, literal: boolean, same: (word: string, part: string) => boolean): MatchedWord | null {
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
      if (!term.parts.every((part, i) => (alone && !literal ? same(low[at + i], part) : low[at + i] === part))) continue;
      hit = true;
      const words = raw.slice(at, at + term.parts.length);
      forms.add((term.capitals ? words : words.map(lower)).join(" "));
      if (!alone || (sameNoun(low[at], term.parts[0]) && (!term.capitals || isAcronym(raw[at])))) asTyped = true;
    }
    if (hit) where.push(field);
  }
  return where.length > 0 ? { word: term.text, as_typed: asTyped, found_as: [...forms].slice(0, 5), found_in: where } : null;
}

/** sameWord, remembered for one search: the list holds the same words thousands of times. */
function rememberedSameWord() {
  const known = new Map<string, Map<string, boolean>>();
  return (word: string, part: string): boolean => {
    // Every form of a word starts with the same letter (see sameWord). Most words stop here, which makes a search several times faster.
    if (word[0] !== part[0]) return false;
    const forPart = known.get(part) ?? known.set(part, new Map()).get(part)!;
    const hit = forPart.get(word) ?? sameWord(word, part);
    forPart.set(word, hit);
    return hit;
  };
}

/** The words found in a notice, or how it falls short. */
function matchNotice(notice: Words, q: TenderQuery, same: ReturnType<typeof rememberedSameWord>): MatchedWord[] | "some" | "none" {
  if (q.terms.length === 0) return [];
  const found = q.terms.map((t) => findTerm(notice, t, q.match === "exact_phrase", same)).filter((h) => h !== null);
  if (q.match === "any_word" ? found.length > 0 : found.length === q.terms.length) return found;
  return found.length > 0 ? "some" : "none";
}

// ─── Notices ─────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", pound: "£", euro: "€",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•",
  commat: "@", period: ".", lowbar: "_", plus: "+", hyphen: "-", dash: "-", lpar: "(", rpar: ")", sol: "/", comma: ",", colon: ":",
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

/** The value of a decimal digit of any script. Unicode puts each set of ten at a code point ending in hex 0 or 6. */
function digitValue(d: string): string {
  const code = d.codePointAt(0)!;
  const low = code % 16;
  const fromZero = low < 6 || (low < 10 && /\p{Nd}/u.test(String.fromCodePoint(code - low)));
  return String(fromZero ? low : low - 6);
}

/**
 * One way of writing for what looks the same: letters of any width, digits of
 * any width and script, every kind of dash, space and apostrophe, and no
 * invisible characters inside a word.
 */
export function flatten(text: string): string {
  return text
    .slice(0, MAX_TEXT)
    .replace(/[\u2018\u2019\u201b\u02bc\u2032\u00b4`]/g, "'")
    .normalize("NFKC")
    .replace(/(?![0-9])\p{Nd}/gu, digitValue)
    .replace(/\p{Default_Ignorable_Code_Point}/gu, "")
    .replace(/[\p{Pd}\u2212]/gu, "-")
    .slice(0, MAX_TEXT);
}

// Repeats are bounded, so a long run of letters cannot make these slow.
const NAME = "[\\p{L}\\p{N}_.+'-]{1,64}";
const DOT = "(?:\\s\\.\\s?|\\.|\\s?[\\[({]\\s?dot\\s?[\\])}]\\s?|\\sdot\\s)";
const DOMAIN = `(?:[\\p{L}\\p{N}_-]{1,63}${DOT}){1,8}`;
const END = "(?![\\p{L}\\p{N}_-])";
/** "[at]" and "(a)" count as "@"; "Care @ Home" is no address. */
const EMAIL = new RegExp(`${NAME}\\s?(?:@|%40|[\\[({]\\s?at?\\s?[\\])}])\\s?${DOMAIN}\\p{L}{2,24}${END}`, "giu");
/** "name at council.gov.uk"; only with a common ending, and not "at www.…", which is a website. */
const EMAIL_IN_WORDS = new RegExp(`${NAME}\\sat\\s(?!www\\.)${DOMAIN}(?:uk|com|org|net|eu|co|gov|info|io|ie|scot|wales|cymru|london)${END}`, "giu");
const REMOVED = "[contact removed]";

/** What people put between the digits of a number: spaces, dots, dashes, slashes, brackets, commas. */
const SEP = "[^\\p{L}\\p{N}]{0,3}";
const digits = (from: number, to: number) => `\\d(?:${SEP}\\d){${from - 1},${to - 1}}(?!\\d)`;
const YEAR = "(?:19|20)\\d\\d";
const CALLING = "(?:tel|telephone|phone|mob|mobile|cell|fax|call|ring|contact)(?:\\.?\\s?(?:us\\s)?(?:on|no|number))?";
/** Notice numbers as Find a Tender and the EU journal write them: 2023/S 000-027917 and 027917-2026. Not after a word for calling. */
const NOTICE_NUMBER = `(?<!${CALLING}${SEP})(?:20\\d\\d/S\\s?\\d{3}[\\s-]{1,3}\\d{6}|\\d{6}-20\\d\\d)`;
/** One of these standing on its own, as a capture, so that split() keeps it apart from the text around it. */
const alone = (...forms: string[]) => new RegExp(`(?<![\\p{L}\\p{N}])(?<!\\d[\\s().-]{1,3})(${forms.join("|")})(?![\\p{L}\\p{N}@])`, "giu");
const NOTICE_NUMBERS = alone(NOTICE_NUMBER);
const PHONE_WORD = "(?:tel|telephone|phone|mob|mobile|cell|fax|call|ring|t|m|p|f|ph)";
/** A second number or an extension after the first: "/ 960002", "or 960002", "ext 12", "x12". */
const MORE = `(?:\\s?(?:/|,|&|\\bor\\b|\\band\\b|\\bext(?:ension)?\\b\\.?|\\bx)\\s?\\d{2,6}(?!${SEP}\\d))*`;
/** Not what follows "on" in "call Jo on": years, or an amount such as 100,000. */
const NO_NUMBER_TO_CALL = `(?!${YEAR}(?!\\d)|\\d{1,3}(?:,\\d{3})+(?!\\d))`;
const PHONES: RegExp[] = [
  // With a country code: +44 …, (+44) …, +33 ….
  new RegExp(`\\(?\\+${SEP}${digits(8, 15)}${MORE}`, "gu"),
  // A UK number: 0, 44 or 0044, then nine or ten digits, also when written against a word for a phone. The word stands in
  // the lookbehind because the pattern takes twelve times as long to compile, 0.1 s, with it in front.
  new RegExp(`(?<=(?<![\\p{L}\\p{N}])(?<!\\d[/.-])${PHONE_WORD}?)\\(?(?:(?:00)?44${SEP}(?:0${SEP})?|0${SEP})${digits(9, 10)}${MORE}`, "giu"),
  // A mobile number without its 0.
  new RegExp(`(?<![\\p{L}\\p{N}_+])(?<!\\d[/.-])7\\d{3}[\\s-]?\\d{3}[\\s-]?\\d{3}(?!\\w)`, "gu"),
  // A mobile number written against anything.
  /(?<!\d)(?:(?:00)?44|0)7\d{9}(?!\d)/gu,
  // Shorter, after a word for calling: "Call 7946 0958", "tel 960001", "Phone 0800 1111". Not "Call 2026-2030".
  new RegExp(`(?<=(?<![\\p{L}\\p{N}])${CALLING}${SEP})(?!${YEAR}(?!\\d))${digits(6, 11)}${MORE}`, "giu"),
  // "call Jo on 960001". Not "call for", "call off" or "contact centre", which are about something else.
  new RegExp(
    `(?<=(?<![\\p{L}\\p{N}])(?:tel|telephone|phone|call|ring|contact)\\s(?!(?:for|off|out|to|cent(?:re|er)s?)\\s)(?:[\\p{L}.'-]{1,20}\\s){1,4}on:?\\s)${NO_NUMBER_TO_CALL}${digits(6, 11)}${MORE}`,
    "giu",
  ),
  // "T: 960001". Not the end of a reference: "IT-379-1798-T: 2024 - 001".
  new RegExp(`(?<=(?<![\\p{L}\\p{N}-])[tmpf]\\s?:\\s?)${NO_NUMBER_TO_CALL}${digits(6, 11)}${MORE}`, "giu"),
  // A UK number written against a word: "Smith02079460958". A word has four letters or more here, because references start
  // with fewer: ccs01234567890.
  /(?<=\p{L}\p{Ll}{3})0[1-35789](?:[\s-]?\d){8,9}(?!\d)/gu,
];
/** A day or a day and a time, which can hold as many digits as a phone number: "01/02/2026 12:00". Not the middle of "020-79-46-09-58". */
const DATE = /(?<!\d[/.-]?)(?:\d{1,2}([/.-])\d{1,2}\1(?:\d{4}|\d{2})|\d{4}-\d{2}-\d{2})(?![/.-]?\d)/;

/** Change the text around the numbers that `known` finds, and leave those as they are. */
const betweenKnown = (text: string, known: RegExp, change: (text: string) => string) =>
  text.split(known).map((piece, i) => (i % 2 === 0 ? change(piece) : piece)).join("");

/** Blank an email address or phone number a buyer typed into a field that is returned. Other text comes back as it was. */
export function withoutContacts(text: string): string {
  const flat = flatten(text);
  let out = flat.replace(EMAIL, REMOVED).replace(EMAIL_IN_WORDS, REMOVED);
  // Twice, for two numbers written as "020 7946 0958/020 7946 0959".
  for (const pattern of [...PHONES, ...PHONES]) {
    out = betweenKnown(out, NOTICE_NUMBERS, (text) => text.replace(pattern, (hit) => (!hit.includes("+") && DATE.test(hit) ? hit : REMOVED)));
  }
  return out === flat ? text.slice(0, MAX_TEXT) : out;
}

/** A buyer's reference, unless it holds a contact detail. */
function referenceOf(item: Record<string, unknown>): string | null {
  const reference = plainText(item.noticeIdentifier);
  return reference && !flatten(reference).includes("@") && withoutContacts(reference) === reference ? reference : null;
}

const LONG_NUMBER = new RegExp(digits(8, 30), "gu");
const DAY = "(?:0?[1-9]|[12]\\d|3[01])";
const MONTH = "(?:0?[1-9]|1[0-2])";
const BETWEEN = "[^\\p{L}\\p{N}]{1,3}";
const DAY_WRITTEN = `(?:${DAY}(?:/${MONTH}/|\\.${MONTH}\\.)(?:${YEAR}|\\d\\d)|${DAY}-${MONTH}-${YEAR}|${YEAR}-\\d\\d-\\d\\d)`;
/** Numbers that are plainly no phone number, so they stay searchable in a description. */
const KNOWN_NUMBERS = alone(
  NOTICE_NUMBER,
  // Dates and times: 01/04/2027, 1.4.27, 2027-04-01, 01/04/2027 - 31/03/2030, 09:00.
  `${DAY_WRITTEN}(?:${BETWEEN}${DAY_WRITTEN})?`,
  "\\d{1,2}:\\d\\d(?::\\d\\d)?",
  // Years: 2027-2032, 2024/2025.
  `${YEAR}(?:${BETWEEN}${YEAR}){1,5}`,
  // Regulations and standards: 2015/102, 1090-2:2018.
  `(?<!${CALLING}${SEP})${YEAR}/\\d{2,4}`,
  `\\d{4,5}-\\d{1,2}:${YEAR}`,
  // Amounts: 12,000,000 and 990,000.00.
  "\\d{1,3}(?:,\\d{3})+(?:\\.\\d\\d)?",
  // A CPV code with its check digit.
  "\\d{8}-\\d",
  // References as notices on Contracts Finder carry them: BIP916280981, ABC001-DN123456-12345678, tender_123456/1234567,
  // 20260102030405-123456 and the long ids of computers.
  "\\p{L}{2,20}\\d{8,13}",
  "\\p{L}{2,20}\\d{0,4}-\\p{L}{2}\\d{6}-\\d{8}",
  "tender_\\d{6}/\\d{6,7}",
  "20\\d{12}-\\d{4,6}",
  "[\\da-f]{8}(?:-[\\da-f]{4}){3}-[\\da-f]{12}",
);
/** Blank any other run of eight or more digits. */
const withoutLongNumbers = (text: string) => betweenKnown(text, KNOWN_NUMBERS, (piece) => piece.replace(LONG_NUMBER, ` ${GAP} `));

/**
 * The text a search is matched against. The reference, title and buyer are
 * searched as they are returned. The description is never shown, so it is
 * cleaned harder: anything around an @ goes, and any run of eight or more
 * digits that is not a notice number, a date, an amount or a reference,
 * because it can be a person's number. An answer to a search for such a number
 * says so.
 */
export function searchableText(item: Record<string, unknown>): Texts {
  const clean = (v: unknown) => flatten(withoutContacts(plainText(v)).replaceAll(REMOVED, ` ${GAP} `));
  return {
    reference: referenceOf(item) ?? "",
    title: clean(item.title),
    buyer: clean(item.organisationName),
    description: withoutLongNumbers(clean(item.description).replace(/[^\s<>"]{1,200}(?:@|%40)[^\s<>"]{1,200}/g, ` ${GAP} `)),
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

/** What is kept of a notice: the fields to return and the words to search, contact details already taken out of both. */
interface ReadNotice {
  words: Words;
  fields: Omit<Notice, "matched_words" | "cpv_match">;
}

/**
 * Whether a notice is filed under the code asked for, one below it or one above
 * it; false when under none. "90910000" stands for everything under 9091; two
 * digits is the widest level. The same notices as the source's own CPV search
 * for 90910000, 45000000, 72212000 and 80500000 on 2026-12-23.
 */
function cpvMatch(codes: string[], cpvCode: string | null): Notice["cpv_match"] | false {
  if (!cpvCode) return null;
  const level = (code: string) => code.replace(/0+$/, "").padEnd(2, "0");
  const asked = level(cpvCode);
  if (codes.some((c) => c.startsWith(asked))) return "code_or_narrower";
  return codes.some((c) => asked.startsWith(level(c))) ? "broader" : false;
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

/** How long this tool may hold the thread before other work gets its turn: one limit for all its calls and the read together. */
const SLICE_MS = 20;
let sliceEnds = 0;
const waiting: (() => void)[] = [];

const sliceUsedUp = () => performance.now() >= sliceEnds;

/** Wait in line for a slice. One waiter is woken in each turn of the event loop, so slices never add up to one long stall. */
function nextSlice(): Promise<void> {
  return new Promise((resolve) => {
    waiting.push(resolve);
    if (waiting.length === 1) void giveSlices();
  });
}

async function giveSlices(): Promise<void> {
  while (waiting.length > 0) {
    await nextTurn();
    sliceEnds = performance.now() + SLICE_MS;
    waiting[0]();
    // Still in line until the next turn, so that a waiter who comes back meanwhile does not start a second loop.
    await nextTurn();
    waiting.shift();
  }
}

interface OpenList {
  notices: ReadNotice[];
  readAt: number;
}

/** The one list all callers share. Only this process holds it, and only for MAX_AGE_MS. */
let kept: OpenList | null = null;
let reading: Promise<OpenList> | null = null;
let restUntil = 0;
/** The last read's failure, until one caller has been given it. */
let failed: Error | null = null;

/** Tests only: forget the list, and a pause. */
export function resetListForTests(): void {
  kept = null;
  reading = null;
  restUntil = 0;
  failed = null;
  sliceEnds = 0;
}
/** Tests only: whether a list is in memory. */
export const holdsListForTests = () => kept !== null;

/** Read the list, or join the read under way: never two at a time. */
function readList(): Promise<OpenList> {
  if (reading) return reading;
  failed = null;
  const read = readOpenList()
    .then(
      (list) => {
        kept = list;
        failed = null;
        setTimeout(() => { if (kept === list) kept = null; }, list.readAt + MAX_AGE_MS - Date.now()).unref();
        return list;
      },
      (err: unknown) => {
        failed = toFailure(err);
        restUntil = Date.now() + ((failed as { code?: unknown }).code === "rate_limited" ? REST_AFTER_REFUSAL_S : REST_AFTER_FAILURE_S) * 1000;
        throw failed;
      },
    )
    .finally(() => { if (reading === read) reading = null; });
  // Handled here as well: callers may have stopped waiting for it.
  read.catch((err: unknown) => logWarn("uk-tender-search.read-failed", "The Contracts Finder open list could not be read", { error: String(err) }));
  reading = read;
  return read;
}

/** Never retried within the call: the source is left alone for a minute first, and the call has a time limit. */
function toFailure(err: unknown): Error {
  const e = fetchUnavailable(LABEL, err);
  if (!(e instanceof UpstreamUnavailableError)) return e;
  return new UpstreamUnavailableError(LABEL, e.message.replace(`Upstream unavailable: ${LABEL}: `, ""), { code: e.code, retryable: false, laterMayWork: e.laterMayWork, cause: e });
}

/**
 * What a caller without a list gets. A failed read is handed to one caller, so
 * it counts against the tool once. Every other caller only came at a bad
 * moment, and that is no fault of the source or the tool: `ownBudget` keeps it
 * out of the breaker (lib/execution-outcome.ts).
 */
function noList(why: string, code: string, waitSeconds: number): Error {
  const err = failed ?? new UpstreamUnavailableError(LABEL, `${why} Try again in ${waitSeconds} seconds.`, { code, retryable: false, laterMayWork: true, ownBudget: true });
  failed = null;
  return err;
}

const restSeconds = () => Math.ceil((restUntil - Date.now()) / 1000);

/** The open list, at most MAX_AGE_MS old, or an unbilled failure within CALLER_WAIT_MS. */
async function openList(): Promise<OpenList> {
  if (kept && Date.now() - kept.readAt < MAX_AGE_MS) return kept;
  if (reading || restSeconds() <= 0) {
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), CALLER_WAIT_MS); });
    const read = readList().catch(() => {
      // degraded-ok: readList logged it and kept it in `failed`; noList below throws it, to one caller.
      return null;
    });
    const list = await Promise.race([read, waited]).finally(() => clearTimeout(timer));
    if (list) return list;
    if (reading) throw noList("its list of open notices is still being read.", "list_being_read", 10);
  }
  throw noList("its list of open notices could not be read just now, so this call did not ask for it.", "source_resting", restSeconds());
}

/**
 * For jobs/uk-tender-list.ts: read the list again when it is `ageMs` old.
 * "resting" when a read failed moments ago; a failed read throws.
 */
export async function readListWhenOlderThan(ageMs: number): Promise<"read" | "recent" | "resting"> {
  if (kept && Date.now() - kept.readAt < ageMs) return "recent";
  if (!reading && restSeconds() > 0) return "resting";
  await readList();
  return "read";
}

/** Fields every notice carries, null when not stated. A renamed one would sell nulls as "not stated". */
const EXPECTED_FIELDS = [
  "description", "noticeIdentifier", "organisationName", "cpvCodes", "regionText", "valueLow", "valueHigh",
  "publishedDate", "deadlineDate", "start", "end", "isSuitableForSme", "isSuitableForVco",
] as const;

async function readOpenList(): Promise<OpenList> {
  const readAt = Date.now();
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
      body: JSON.stringify({ searchCriteria: { statuses: ["Open"], types: Object.values(NOTICE_TYPES) }, size: MAX_NOTICES }),
      signal: AbortSignal.timeout(READ_TIMEOUT_MS),
    });
    if (res.status === 403 || res.status === 429) {
      await discardBody(res, "uk-tender-search: Contracts Finder rate limit");
      // Without its status: the breaker reads a 403 as a login failure and closes the tool for half an hour (lib/trust-helpers.ts).
      throw new UpstreamUnavailableError(LABEL, `rate-limited: it refused the request for now. Try again in ${REST_AFTER_REFUSAL_S} seconds.`, { code: "rate_limited" });
    }
    if (!res.ok) {
      await discardBody(res, "uk-tender-search: Contracts Finder error status");
      throw httpUnavailable(LABEL, res.status);
    }
    reply = ((await readJsonWithLimit(res)) ?? {}) as typeof reply;
  } catch (err) {
    if (err instanceof SyntaxError) throw unexpected("not JSON");
    // Its own text names a url input, which this tool has not, and it counts as the caller's doing. Not passed on as the cause either.
    if (err instanceof ResourceLimitError) {
      throw new UpstreamUnavailableError(LABEL, "its list of open notices was larger than expected.", { code: "list_too_large", retryable: false });
    }
    throw fetchUnavailable(LABEL, err);
  }
  return { notices: await readNotices(reply), readAt };
}

/** The notices of a whole list. Anything less than the whole list, or another shape, throws. */
async function readNotices({ hitCount, noticeList }: { hitCount?: unknown; noticeList?: unknown }): Promise<ReadNotice[]> {
  if (typeof hitCount !== "number" || !Array.isArray(noticeList)) throw unexpected("no notice list");
  if (hitCount > MAX_NOTICES) {
    // The count is not in the message: the breaker would read 1,404 as a status code.
    throw new UpstreamUnavailableError(LABEL, "it has more open notices than it gives in one reply, so the list would be incomplete.", {
      code: "list_capped",
      retryable: false,
    });
  }
  const items = noticeList.map((entry: { item?: Item } | null) => {
    const item = entry?.item;
    if (!item || !str(item.id) || !str(item.title) || !str(item.noticeStatus)) throw unexpected("a notice without its id, title or status");
    // Only these types were asked for, so another one is a renamed one.
    if (!noticeTypeOf(item.noticeType)) throw unexpected("a notice of an unknown type");
    const gone = EXPECTED_FIELDS.find((f) => item[f] === undefined);
    if (gone) throw unexpected(`a notice without the field ${gone}`);
    return item;
  });
  // A repeated notice is kept once. What is left has to be as many as the source counted, or some are missing.
  const once = [...new Map(items.map((i) => [str(i.id), i])).values()];
  if (once.length !== hitCount) throw unexpected("not as many notices as it counted");
  const open = once.filter((i) => i.noticeStatus === "Open");
  if (open.length < MIN_NOTICES) throw unexpected(`only ${open.length} open notices, far fewer than it has`);

  const notices: ReadNotice[] = [];
  for (const item of open) {
    if (sliceUsedUp()) await nextSlice();
    notices.push({ words: splitFields(searchableText(item)), fields: toFields(item, noticeTypeOf(item.noticeType)!) });
  }
  // The field is there, but no notice has anything in it that can be read.
  const empty = (
    [
      ["description", (n) => n.words.description.raw.length > 0],
      ["buyer", (n) => n.fields.buyer !== null],
      ["CPV code", (n) => n.fields.cpv_codes.length > 0],
      ["region", (n) => n.fields.regions_total > 0],
      ["value", (n) => n.fields.value_low_gbp !== null || n.fields.value_high_gbp !== null],
      ["publication date", (n) => n.fields.published_date !== null],
      ["deadline", (n) => n.fields.deadline !== null],
    ] as [string, (n: ReadNotice) => boolean][]
  ).find(([, has]) => !notices.some(has));
  if (empty) throw unexpected(`no notice with a ${empty[0]}`);
  return notices;
}

// ─── Capability ──────────────────────────────────────────────────────────────

const TYPE_NAMES: Record<NoticeType | "any", [one: string, many: string]> = {
  tender: ["open tender", "open tenders"],
  early_engagement: ["open early engagement notice", "open early engagement notices"],
  future_opportunity: ["open future opportunity notice", "open future opportunity notices"],
  any: ["open notice of any type", "open notices of all types"],
};

const pounds = (n: number) => `£${n.toLocaleString("en-GB")}`;
const span = (from: string | null, to: string | null) => (from && to ? `${from} to ${to}` : from ? `from ${from}` : `up to ${to}`);

/** What was searched for. */
function describeSearch(q: TenderQuery): string {
  const words = q.terms.map((t) => t.text).join(" ");
  return words ? { all_words: `all of: ${words}`, any_word: `any of: ${words}`, exact_phrase: `the phrase "${words}"` }[q.match] : `CPV ${q.cpvCode}`;
}

/** The filters in force: each one's name, and what it was set to. With keywords, a CPV code is a filter too. */
function filtersOf(q: TenderQuery): { name: string; set: string }[] {
  const min = q.minValue === null ? null : pounds(q.minValue);
  const max = q.maxValue === null ? null : pounds(q.maxValue);
  return [
    q.terms.length > 0 && q.cpvCode ? { name: "CPV code", set: `CPV ${q.cpvCode}` } : null,
    q.region ? { name: "region", set: `region ${q.region}` } : null,
    min || max ? { name: "value", set: `value ${span(min, max)}` } : null,
    q.publishedFrom ? { name: "publication date", set: `published from ${q.publishedFrom}` } : null,
    q.deadlineFrom || q.deadlineTo ? { name: "deadline", set: `deadline ${span(q.deadlineFrom, q.deadlineTo)}` } : null,
  ].filter((f) => f !== null);
}

const listed = (names: string[]) => (names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0]);

const WORD_FORMS =
  "Words are matched by rule: as typed, plurals, and forms in -ing and -ed. Other forms are not found, so try them too, such as cleaning as well as cleaner, or car park as well as carpark";

const LONG_NUMBERS_NOTE =
  "Numbers of eight or more digits in descriptions are not searched, because they can be phone numbers; notice numbers, dates, " +
  "amounts and common forms of references are. A notice that gives the number only in its description may be missing here.";

type Unstated = "value_not_stated" | "region_not_stated" | "deadline_not_stated";
type LeftOut = Record<Unstated | "deadline_passed" | "only_some_words", number>;

/**
 * Whether a notice passes the filters: yes, no, or the first field that leaves
 * it open. "No" wins: a notice that states no value but is in another region
 * does not fit.
 */
function passesFilters(n: ReadNotice["fields"], q: TenderQuery): boolean | Unstated {
  const unstated: Unstated[] = [];
  if (q.publishedFrom && (!n.published_date || n.published_date < q.publishedFrom)) return false;

  if (q.minValue !== null || q.maxValue !== null) {
    const { value_low_gbp: low, value_high_gbp: high } = n;
    if (q.minValue !== null && high !== null && high < q.minValue) return false;
    if (q.maxValue !== null && low !== null && low > q.maxValue) return false;
    // With one end stated, the other can lie on either side of the limit: "up to £12m" and a search up to £10m.
    const top = high ?? (low !== null && q.minValue !== null && low >= q.minValue ? low : null);
    const bottom = low ?? (high !== null && q.maxValue !== null && high <= q.maxValue ? high : null);
    if ((q.minValue !== null && top === null) || (q.maxValue !== null && bottom === null)) unstated.push("value_not_stated");
  }
  if (q.region) {
    if (n.regions_total === 0) unstated.push("region_not_stated");
    else if (!n.regions.includes(q.region) && !n.regions.includes(ANY_REGION)) return false;
  }
  if (q.deadlineFrom || q.deadlineTo) {
    const day = ukDay(n.deadline);
    if (!day) unstated.push("deadline_not_stated");
    else if ((q.deadlineFrom && day < q.deadlineFrom) || (q.deadlineTo && day > q.deadlineTo)) return false;
  }
  return unstated[0] ?? true;
}

registerCapability("uk-tender-search", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const list = await openList();

  const now = Date.now();
  const same = rememberedSameWord();
  const leftOut: LeftOut = { value_not_stated: 0, region_not_stated: 0, deadline_not_stated: 0, deadline_passed: 0, only_some_words: 0 };
  const byType: Record<NoticeType, number> = { tender: 0, early_engagement: 0, future_opportunity: 0 };
  const matches: Notice[] = [];
  let withoutFilters = 0;
  for (const { words, fields } of list.notices) {
    if (sliceUsedUp()) await nextSlice();
    const cpv = cpvMatch(fields.cpv_codes, q.cpvCode);
    if (cpv === false && q.terms.length === 0) continue;
    const matched = matchNotice(words, q, same);
    if (matched === "none") continue;
    const wanted = q.noticeType === "any" || fields.notice_type === q.noticeType;
    // The source can still say Open after the closing time.
    const closed = fields.deadline !== null && Date.parse(fields.deadline) < now;
    if (wanted && !closed && matched !== "some") withoutFilters++;

    const passes = cpv !== false && passesFilters(fields, q);
    if (cpv === false || passes === false) continue;
    // Counted once, and only when nothing the notice states rules it out.
    const reason = matched === "some" ? (passes === true && !closed ? "only_some_words" : null) : closed ? "deadline_passed" : passes === true ? null : passes;
    if (reason && wanted) leftOut[reason]++;
    if (reason || matched === "some") continue;
    byType[fields.notice_type]++;
    if (wanted) matches.push({ ...fields, matched_words: matched, cpv_match: cpv });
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
  const filters = filtersOf(q);
  const search = [describeSearch(q), ...filters.map((f) => f.set)].join(", ");
  /** The filters took everything away, so other words are no help. */
  const filtered = n === 0 && withoutFilters > 0 && filters.length > 0;
  const noWords = n === 0 && !filtered;
  // Joined parts, numbers and IT are matched only as written.
  const isWord = (t: Term) => t.parts.length === 1 && t.parts[0] !== IT && !/\d/.test(t.text);
  const blankedInDescriptions = q.terms.some((t) => withoutLongNumbers(t.text).includes(GAP));
  const joined = q.match === "exact_phrase" ? undefined : q.terms.find((t) => t.parts.length > 1 && t.parts.every((p) => /^\p{L}+$/u.test(p)) && /^[^&]+$/.test(t.text));

  const summary = [
    n === 0
      ? `No ${one} on Contracts Finder for ${search}.`
      : `${n} ${n === 1 ? one : many} on Contracts Finder for ${search}.`,
    otherForms > 0
      ? `${otherForms === n ? (n === 1 ? "It has" : "All have") : `${otherForms} of them ${otherForms === 1 ? "has" : "have"}`} a word only in another form or in small letters, which can mean something else: see found_as.`
      : null,
    others.length > 0 ? `The same search also matches ${others.join(" and ")}; set notice_type to see them.` : null,
    filtered
      ? `${withoutFilters} ${withoutFilters === 1 ? `${one} matches` : `${many} match`} without the ${listed(filters.map((f) => f.name))} filter${filters.length > 1 ? "s" : ""}.`
      : null,
    skipped > 0
      ? `${skipped}${n > 0 ? " more" : ""} may fit but ${skipped === 1 ? "is" : "are"} left out: the notice does not state the value in pounds, region or deadline you filter on, or states only one end of the value.`
      : null,
    leftOut.deadline_passed > 0 ? `${leftOut.deadline_passed} more left out because the deadline has passed.` : null,
    leftOut.only_some_words > 0
      ? `${leftOut.only_some_words} more ${leftOut.only_some_words === 1 ? "holds" : "hold"} only some of the words and ${leftOut.only_some_words === 1 ? "is" : "are"} left out; set match to any_word to see them.`
      : null,
    q.match !== "exact_phrase" && q.terms.some(isWord) && (noWords || otherForms > 0) ? `${WORD_FORMS}.` : null,
    noWords && joined ? `${joined.text} is matched only with its parts side by side; also try it as one word (${joined.parts.join("")}).` : null,
    blankedInDescriptions || (n === 0 && q.terms.some((t) => /\d(?:\D{0,3}\d){3}/.test(t.text))) ? LONG_NUMBERS_NOTE : null,
    noWords && q.match === "exact_phrase" && q.terms.some((t) => isWord(t) || t.parts.filter((p) => !/\d/.test(p)).length > 1) ? "A phrase is matched exactly as written; all_words also finds the words apart and in other forms." : null,
    q.terms.some((t) => t.parts.includes(IT) && !/\d/.test(t.text)) ? "IT is read as information technology and matched only where a notice writes it in capitals." : null,
    ...q.notes,
    q.ignoredWords.length > 0 ? `Common words not searched for: ${q.ignoredWords.join(", ")}.` : null,
    notices.length < n
      ? q.limit < MAX_RETURNED
        ? `The list holds the first ${notices.length}; raise limit for more.`
        : `The list holds the first ${notices.length}, the most one call returns. To reach the others, narrow the search with region, value, dates or cpv_code.`
      : null,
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
      matches_without_filters: withoutFilters,
      matches_by_type: byType,
      returned: notices.length,
      truncated: notices.length < n,
      left_out: leftOut,
      notices,
      list_read_at: new Date(list.readAt).toISOString(),
      open_notices_searched: list.notices.length,
      coverage_note: COVERAGE_NOTE,
      attribution: ATTRIBUTION,
    },
    provenance: { source: "contractsfinder.service.gov.uk", fetched_at: new Date(list.readAt).toISOString() },
  };
});
