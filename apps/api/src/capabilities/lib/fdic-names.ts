/**
 * Bank names for FDIC BankFind: how a caller's name is compared with the names
 * the FDIC holds, and the search expression that fetches the records worth
 * comparing.
 *
 * BankFind's own name search ranks words loosely and gives no way to tell a
 * miss from "no such bank", so us-bank-check does the comparing itself:
 *
 *   1. `searchFilter` asks for every record where one name field contains the
 *      letters of the caller's words, whatever punctuation stands between them.
 *      It fetches at least every record step 2 would accept, except for a name
 *      of only initials or two-letter words (US Bank, M&T Bank): there the whole
 *      name must stand in a row, or "US" would fetch half the register.
 *      `shortWordFilter` finds the rest among the open banks alone.
 *   2. `matchName` compares spelling variants: "&" and "and", N.A. and National
 *      Association, St./Saint, 1st/First, dots, apostrophes, accents, spacing
 *      ("Sun Trust", "SunTrust") and a leading "The".
 *
 * The fields are the legal name, ten former names and the first six trade
 * names. FDIC fields TE01N528 and up are web addresses, not names.
 */

export const FORMER_FIELDS = Array.from({ length: 10 }, (_, i) => `PRIORNAME${i + 1}`);
export const TRADE_FIELDS = Array.from({ length: 6 }, (_, i) => `TE0${i + 1}N529`);
export const NAME_FIELDS = ["NAME", ...FORMER_FIELDS, ...TRADE_FIELDS];

/** One spelling for words the FDIC and callers write in several ways. */
const SAME_WORD: Record<string, string> = {
  SAINT: "ST", MOUNT: "MT", FORT: "FT",
  "1ST": "FIRST", "2ND": "SECOND", "3RD": "THIRD", "4TH": "FOURTH", "5TH": "FIFTH",
  NATL: "NATIONAL", ASSN: "ASSOCIATION", ASSOC: "ASSOCIATION", SVGS: "SAVINGS",
  INCORPORATED: "INC", COMPANY: "CO", CORPORATION: "CORP", LIMITED: "LTD",
};
const LEGAL_ENDINGS = new Set(["NA", "FSB", "SSB", "SLA", "FA", "FSA", "INC", "CO", "CORP", "LTD", "PLC", "LLC"]);
const LINKING = new Set(["AND", "OF", "THE"]);
/** Words that do not tell one bank from another: "United Banking Company" and "United Bank". */
const UNTELLING = new Set([...LINKING, "BANK", "BANKING"]);
/** Words so common in bank names that they say little on their own. */
const COMMON = new Set([
  "BANK", "BANKING", "TRUST", "SAVINGS", "STATE", "FEDERAL", "NATIONAL", "ASSOCIATION", "LOAN",
  "FIRST", "SECOND", "THIRD", "FOURTH", "FIFTH", "CREDIT", "UNION", "FINANCIAL", "COMMUNITY", "COUNTY",
]);

export interface BankName {
  /** The words without the legal ending, in one spelling. */
  words: string[];
  /** Those words run together: "SUNTRUST" for both Sun Trust and SunTrust. */
  core: string;
  /** The legal ending, "" when there is none: "NA" for N.A. and National Association. */
  ending: string;
  /** The core without bank/banking/and/of/the, so that "Chase Bank", "Chase" and "Chase Banking" compare equal. */
  loose: string;
  /** Every word, the legal ending included. */
  all: string[];
}

const UNFOLDED: Record<string, string> = { Ø: "O", Æ: "AE", Œ: "OE", ß: "SS", Ł: "L", Đ: "D", Ð: "D", Þ: "TH" };

const fold = (raw: string) =>
  raw.normalize("NFKD").replace(/\p{M}/gu, "").toUpperCase().replace(/[ØÆŒŁĐÐÞ]/g, (c) => UNFOLDED[c]);

/** Letters and digits with no Latin form. Dropping them would turn "Citibank (中国)" into another bank. */
export const foreignLetters = (raw: string): string => (fold(raw).match(/[\p{L}\p{N}]/gu) ?? []).filter((c) => !/[A-Z0-9]/.test(c)).join("");

export function readBankName(raw: string): BankName {
  const words = fold(raw)
    .replace(/[&+]/g, " AND ")
    .replace(/[.'’‘`´]/g, "")
    .split(/[^A-Z0-9]+/)
    .filter(Boolean)
    .map((w) => SAME_WORD[w] ?? w.replace(/^(?:1ST|2ND|3RD|4TH|5TH)(?=[A-Z]{3})/, (n) => SAME_WORD[n]));
  const all: string[] = [];
  let single = false;
  for (const w of words) {
    // Initials written apart: "J P Morgan", "N A".
    if (w.length === 1 && single) all[all.length - 1] += w;
    else if (w === "OP" && all.at(-1) === "CO") all[all.length - 1] = "COOP";
    else all.push(w);
    single = w.length === 1;
  }
  if (all.length > 1 && all[0] === "THE") all.shift();

  const core = [...all];
  const endings: string[] = [];
  while (core.length > 1) {
    if (core.length > 2 && core.at(-1) === "ASSOCIATION" && core.at(-2) === "NATIONAL") {
      core.length -= 2;
      endings.unshift("NA");
    } else if (LEGAL_ENDINGS.has(core.at(-1)!)) endings.unshift(core.pop()!);
    else if (endings.length > 0 && ["A", "AND"].includes(core.at(-1)!)) core.pop();
    else break;
  }
  return {
    words: core,
    core: core.join(""),
    ending: endings.join(" "),
    loose: core.filter((w) => !UNTELLING.has(w)).join("") || core.join(""),
    all,
  };
}

/** A trade name often carries its owner: "Territorial Savings, a division of Bank of Hope". */
export function tradeName(raw: string): string {
  return raw
    .replace(/["“”]/g, " ")
    .replace(/[\s,-]+(?:an?\s+(?:\w+\s+)?)?(?:division|branch)\s+of\s.*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ─── Comparing ───────────────────────────────────────────────────────────────

/** exact: the same name. close: the same but for "Bank" or a legal ending. contains: a longer or related name. */
export type Closeness = "exact" | "close" | "contains";

function containsRun(name: BankName, run: string): boolean {
  const joined = name.all.join("");
  const starts = new Set<number>([0]);
  let at = 0;
  for (const w of name.all) starts.add((at += w.length));
  for (let i = joined.indexOf(run); i !== -1; i = joined.indexOf(run, i + 1)) {
    // A short run must also end where a word ends: "M&T" is not "MT Vernon".
    if (starts.has(i) && (run.length > 4 || starts.has(i + run.length))) return true;
  }
  return false;
}

export function compareNames(wanted: BankName, held: BankName): Closeness | null {
  if (held.all.length === 0) return null;
  if (wanted.core === held.core) return wanted.ending === "" || wanted.ending === held.ending ? "exact" : "close";
  if (wanted.loose === held.loose) return "close";
  const telling = wanted.words.filter((w) => !UNTELLING.has(w));
  if (
    telling.length > 0 &&
    telling.every((w) => held.all.some((h) => h === w || (w.length >= 4 && h.startsWith(w))))
  ) return "contains";
  return containsRun(held, wanted.core) ? "contains" : null;
}

// ─── The search expression ───────────────────────────────────────────────────

/**
 * What may stand between two letters. The class is everything outside "0" to
 * "z" in ASCII: spaces, dots, commas, apostrophes, hyphens and "&". BankFind
 * answers 400 to a "/" inside a regex, and takes 20 seconds or fails on
 * ".{0,2}", so this is the form that works.
 */
const GAP = "[^0-z]*";
/** Letters across all words. Each letter is sent 17 times; the source answers 414 above about 8,700 characters. */
const MAX_LETTERS = 15;
const MAX_WORD = 8;
const EITHER: Record<string, string> = {
  FIRST: "1ST", SECOND: "2ND", THIRD: "3RD", FOURTH: "4TH", FIFTH: "5TH", ST: "SAINT", MT: "MOUNT", FT: "FORT",
};

const letters = (w: string, gap: string) => [...w].map((c) => (/[A-Z]/.test(c) ? `[${c}${c.toLowerCase()}]` : c)).join(gap);
/** "FirstBank" is also written "1st Bank". */
const ORDINAL = /^(FIRST|SECOND|THIRD|FOURTH|FIFTH)(.+)$/;
const word = (w: string, gap: string): string => (ORDINAL.test(w) ? w.replace(ORDINAL, (_, n, rest) => `${word(n, gap)}${gap}${letters(rest, gap)}`) : EITHER[w] ? `(${letters(w, "")}|${letters(EITHER[w], "")})` : letters(w, gap));

/** Spelled in several ways by the FDIC, so left out of the search and only compared. */
const UNSEARCHABLE = new Set([...UNTELLING, ...LEGAL_ENDINGS, "ASSOCIATION", "ST", "MT", "FT", "COOP"]);
const searchable = (name: BankName) => name.words.filter((w) => !UNSEARCHABLE.has(w) && !COMMON.has(w) && w.length >= 3);

function patterns(name: BankName): string[] | null {
  const telling = searchable(name);
  const common = name.words.filter((w) => !UNSEARCHABLE.has(w) && COMMON.has(w));
  const short = name.words.some((w) => !LINKING.has(w) && !COMMON.has(w));

  if (telling.length === 0 && short) {
    // Only initials or two-letter words (US Bank, M&T Bank): the whole name in a row, starting at a word.
    let used = 0;
    const run: string[] = [];
    for (const w of name.words) {
      if (used + w.length > MAX_LETTERS - 1 && run.length > 0) break;
      run.push(w === "AND" ? `(${letters("AND", "")})?` : word(w === "BANKING" ? "BANK" : w, GAP));
      used += w.length;
    }
    const whole = run.length === name.words.length && name.words.at(-1)!.length < 3;
    return [`/(.*[^0-z])?${run.join(GAP)}${whole ? "([^0-z].*)?" : ".*"}/`];
  }
  const out: string[] = [];
  let left = MAX_LETTERS;
  for (const w of [...new Set(telling)].sort((a, b) => b.length - a.length)) {
    const part = w.slice(0, Math.min(MAX_WORD, Math.floor(left)));
    if (part.length < 3) break;
    out.push(`/.*${word(part, GAP)}.*/`);
    left -= part.length;
  }
  for (const w of new Set(common)) {
    const part = EITHER[w] ? w : w === "NATIONAL" ? "NAT" : w.slice(0, MAX_WORD);
    if (left < part.length / 2) continue;
    out.push(`/.*${word(part, "")}.*/`);
    left -= part.length / 2;
  }
  return out.length > 0 ? out : null;
}

const inOneField = (parts: string[]) => NAME_FIELDS.map((f) => `(${parts.map((p) => `${f}:${p}`).join(" AND ")})`).join(" OR ");

/** Every record where one name field holds all the words; null when the name has nothing to search on. */
export function searchFilter(name: BankName): string | null {
  const parts = patterns(name);
  return parts && inOneField(parts);
}

/**
 * For a name of only initials or short words: every record with those words anywhere in one name,
 * so that "U.S. National Bank" also brings U.S. Bank National Association. Null for any other name.
 */
export function shortWordFilter(name: BankName): string | null {
  const words = [...new Set(name.words.filter((w) => !LINKING.has(w) && !COMMON.has(w) && !UNTELLING.has(w)))];
  if (searchable(name).length > 0 || words.length === 0) return null;
  return inOneField(words.slice(0, 3).map((w) => `/(.*[^0-z])?${word(w, GAP)}([^0-z].*)?/`));
}
