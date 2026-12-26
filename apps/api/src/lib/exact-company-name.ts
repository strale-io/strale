/**
 * Answers a register search by name only when one company has the name asked
 * for. Case, accents and punctuation aside, every word, digit and symbol of the
 * name counts, "Holdings" and "Group" too. Only the legal form is read apart:
 * one that was asked for decides, and one that was left out does not matter as
 * long as a single company has the name.
 *
 * A second company with the name, a search that could not show every company,
 * and a name that is only close are refused, uncharged, with the companies found.
 */
import { classifyNameMatch, foldDiacritics, nameCandidateRefusal } from "./company-name-match.js";
import { MAX_REFUSAL_CANDIDATES } from "./capability-refusal.js";
import { isDayInDigits, isPlaceholder, looksLikeNumber, saysOtherNumber } from "./name-in-number-field.js";
import { digitClusters, hasOwnLabel, normaliseSeparators, REGISTRATION_NUMBER } from "./register-number.js";

/** The words of a text in small letters, without punctuation, after one space. Accents stay when `keepAccents` is set. */
export const wordsOf = (text: string, keepAccents = false): string =>
  ` ${keepAccents ? text.normalize("NFC").toLowerCase() : foldDiacritics(text.toLowerCase())}`
    .replace(/['’‘`´]/g, "")
    .replace(/&|(?<=[\p{L}\p{N}])\+(?=[\p{L}\p{N}])|(?<=\s)\+(?=\s)/gu, " and ")
    .replace(/[^\p{L}\p{N}\p{M}\p{S}#%@*]+/gu, " ")
    .trimEnd();
/** "J.D. Example" and "JD Example": initials are written with and without dots. */
export const joinInitials = (words: string): string =>
  words.replace(/(?<!\S)\p{L}(?: \p{L})+(?!\S)/gu, (letters) => letters.replace(/ /g, ""));

/** One legal form, and every way a register of the country writes it. The same form in two official languages is one form. */
export interface LegalForm {
  form: string;
  written: readonly string[];
}

export interface NameRules {
  /** Every spelling, as its words, with the form it stands for. */
  forms: ReadonlyMap<string, string>;
  /** Matches the start of a name that opens with its legal form, e.g. "AS Example" in Estonia. */
  opening: RegExp | null;
}

const words = (text: string) => wordsOf(text, true).trim().split(" ").filter(Boolean);

/** The most words a legal form has: "société en commandite par actions", and "s p z o o" when written in letters. */
const FORM_WORDS = 6;

/**
 * Forms are compared before accents are folded: "Ås" is a place, not an AS. A
 * spelling without its accents is listed where people use it.
 */
export function nameRules(forms: readonly LegalForm[], opening: RegExp | null = null): NameRules {
  return { forms: new Map(forms.flatMap(({ form, written }) => written.map((w) => [words(w).join(" "), form] as const))), opening };
}

/** The form these words are, with an abbreviation also in single letters: "A/S", "p l c". */
function formOf(list: readonly string[], rules: NameRules): string | null {
  const letters = list.length > 1 && list.every((w) => w.length === 1) ? list.join("") : "";
  return rules.forms.get(list.join(" ")) ?? rules.forms.get(letters) ?? null;
}

export interface CompanyName {
  /** The name without its legal form. */
  base: string;
  form: string | null;
  /** The name with its legal form. A form can also be a word of the name: "Next Gen". */
  whole: string;
  /** Where the form stands: how many words at the start and at the end. */
  formWords: { start: number; end: number };
}

export function readCompanyName(name: string, rules: NameRules): CompanyName {
  const all = words(name);
  const plain = (list: readonly string[]) => joinInitials(foldDiacritics(list.join(" ")));
  const whole = plain(all) || name.trim().toLowerCase();
  const most = Math.min(FORM_WORDS, all.length - 1);
  for (let n = most; n > 0; n -= 1) {
    const form = formOf(all.slice(-n), rules);
    if (form) return { base: plain(all.slice(0, -n)), form, whole, formWords: { start: 0, end: n } };
  }
  if (rules.opening?.test(name.trim())) {
    for (let n = most; n > 0; n -= 1) {
      const form = formOf(all.slice(0, n), rules);
      if (form) return { base: plain(all.slice(n)), form, whole, formWords: { start: n, end: 0 } };
    }
  }
  return { base: whole, form: null, whole, formWords: { start: 0, end: 0 } };
}

/** The name as it was sent, without its legal form: what a register is searched for, so that no form is left out. */
export function nameWithoutForm(name: string, rules: NameRules): string {
  const text = name.trim().replace(/\s+/g, " ");
  // No registered name is this long, and the search for the part to keep grows with the square of the text.
  if (text.length > 300) return text;
  const { formWords: { start, end } } = readCompanyName(text, rules);
  if (start + end === 0) return text;
  const all = words(text);
  const base = all.slice(start, all.length - end).join(" ");
  const parts = text.split(" ");
  for (let from = 0; from <= start && from < parts.length; from += 1) {
    for (let to = parts.length; to > from; to -= 1) {
      const part = parts.slice(from, to).join(" ");
      if (words(part).join(" ") === base) return part.replace(/[\s,;/-]+$/, "");
    }
  }
  return base;
}

/** Whether a company called `has` is one that a caller who sent `want` can mean. */
export const hasName = (want: CompanyName, has: CompanyName): boolean =>
  (has.base === want.base && (want.form === null || has.form === want.form)) || (want.form !== null && has.base === want.whole);

/** What is written around a register number and says no more than that it is one. */
const NUMBER_WORDS: ReadonlySet<string> = new Set([
  "company", "co", "no", "nr", "n", "number", "reg", "registration", "registered", "registry", "register", "code", "id", "org", "orgnr", "vat",
]);

/** Whether a legal form stands anywhere in what follows a number: "Holding AS", "(Norge) AS, Oslo". In a text with capitals, "as" is a word. */
function holdsLegalForm(text: string, hasCapitals: boolean, rules: NameRules): boolean {
  const parts = text.split(/\s+/).filter(Boolean);
  return parts.some((_, start) =>
    Array.from({ length: Math.min(FORM_WORDS, parts.length - start) }, (_, n) => parts.slice(start, start + n + 1).join(" "))
      .some((part) => (!hasCapitals || /\p{Lu}/u.test(part)) && formOf(words(part), rules) !== null),
  );
}

/** A register's own names for its numbers (as patterns), and other words that only say that a number follows. */
export interface NumberLabels {
  names: readonly string[];
  words: readonly string[];
  /** The country's VAT number holds the register number. "VAT" then says no other number. */
  isVatNumber?: boolean;
}

/** What sets a number apart from the name after it: "999999999 - Sample AS", "(999999999) Sample AS". */
const SEPARATOR_AT_START = /^ ?(?:[,;:|)\n]| -|-(?=\s))/;

/** Whether a text is one company name with its legal form, and no other number: not "Sample AS, Oslo" or "Sample AS and Other AS". */
function isOneName(text: string, rules: NameRules): boolean {
  return readCompanyName(text, rules).form !== null && !holdsLegalForm(nameWithoutForm(text, rules), /\p{Lu}/u.test(text), rules) &&
    !digitClusters(text).some((c) => c.digits.length >= 6);
}

/** Whether these digits are the whole `number`, or open with it before a space: "99999993 8000 Aarhus". */
function isTheNumber(text: string, number: string): boolean {
  const runs = text.split(" ");
  return runs.some((_, i) => runs.slice(0, i + 1).join("").replace(/\D/g, "") === number);
}

/**
 * Whether the `number` that was read out of a text is meant as a number, or
 * belongs to a name: "Sample 999999999 Holding AS" is not company 999999999.
 *
 * It is a number when only words such as "company no." stand with it, or when
 * the register's own name for it stands right before it. With other words it is
 * none when a legal form follows, unless it opens the text and a separator and
 * one name follow, and none between the words of a name. In free text it can
 * stand between words: "the company 999999999 in Oslo". A day ("05112024") and
 * digits after "account", "order" and the like are never it.
 */
export function isMeantAsNumber(raw: string, number: string, labels: NumberLabels, rules: NameRules, freeText = false): boolean {
  const text = normaliseSeparators(raw);
  const isNumberWord = (word: string) => NUMBER_WORDS.has(word.toLowerCase()) || labels.words.includes(word.toLowerCase());
  if ((text.match(/\p{L}+/gu) ?? []).every(isNumberWord)) return true;
  const hasCapitals = /\p{Lu}/u.test(text);
  return digitClusters(text).filter((c) => isTheNumber(c.text, number)).some((c) => {
    const before = text.slice(0, c.index);
    const after = text.slice(c.index + c.text.length);
    const isVat = labels.isVatNumber === true && hasOwnLabel(c.before, ["VAT"]);
    if (!isVat && saysOtherNumber(before)) return false;
    if (isVat || hasOwnLabel(c.before, [...labels.names, REGISTRATION_NUMBER])) return true;
    if (isDayInDigits(number)) return false;

    const words = before.split(/[\s,;:()#.-]+/).filter(Boolean);
    const name = [...words];
    while (name.length > 0 && isNumberWord(name[name.length - 1])) name.pop();
    if (name.length === 0 && SEPARATOR_AT_START.test(after) && isOneName(after.replace(SEPARATOR_AT_START, ""), rules)) return true;
    if (holdsLegalForm(after, hasCapitals, rules)) return false;
    // "Sample 999999999 Taxis": words on both sides, and nothing that sets the digits apart from them.
    const inside = name.length > 0 && name.length === words.length && /[\p{L}\p{N}] $/u.test(before) && /^ \p{L}/u.test(after);
    return freeText || !inside || readCompanyName(name.join(" "), rules).form !== null;
  });
}

/** The form that a legal form by itself is: "Société anonyme" is an AG. */
export const legalFormOf = (text: string, rules: NameRules): string | null => formOf(words(text), rules);

/** Whether a name field holds a name, digits or not: "2065 AS". Two letters can be a label: "NO 999999999". */
export const holdsWords = (text: string, rules: NameRules): boolean =>
  /\p{L}{3}/u.test(text) || readCompanyName(text, rules).form !== null;

/** Whether a text can be looked up as a name. "N/A" and "2065" cannot. */
export const canBeName = (text: string, rules: NameRules): boolean =>
  !isPlaceholder(text) && !looksLikeNumber(text, readCompanyName(text, rules).form !== null);

/**
 * The company name a model `picked` out of `text`, as the text has it: with the
 * legal form written there, and without one the model added. Null when the text
 * does not hold the name, or when it goes on with a capital, a digit or "&"
 * right after it: "Example" is then probably cut from "Example Hotels".
 */
export function nameHeldIn(picked: string, text: string, rules: NameRules): string | null {
  const { base } = readCompanyName(picked, rules);
  const size = base.split(" ").length;
  // "Example's filings" holds "Example"; "Example's AS" is a name with an s.
  for (const version of [text, text.replace(/['’]s(?!\p{L})/giu, "")]) {
    const parts = [...version.matchAll(/&|[\p{L}\p{N}\p{M}\p{S}#%@*'’‘`´]+(?:[./-][\p{L}\p{N}\p{M}\p{S}#%@*'’‘`´]+)*\.?/gu)];
    const span = (from: number, to: number) => version.slice(parts[from].index, parts[to].index + parts[to][0].length);
    for (let from = 0; from < parts.length; from += 1) {
      // Initials and hyphens make a name longer or shorter in parts than in words.
      for (let to = from; to < Math.min(parts.length, from + size + FORM_WORDS); to += 1) {
        if (readCompanyName(span(from, to), rules).whole !== base) continue;
        for (let n = FORM_WORDS; n > 0; n -= 1) {
          for (const [a, b] of [[from, to + n], [from - n, to]]) {
            if (a < 0 || b >= parts.length) continue;
            const read = readCompanyName(span(a, b), rules);
            if (read.base === base && read.form !== null) return span(a, b);
          }
        }
        const next = parts[to + 1];
        const between = next && version.slice(parts[to].index + parts[to][0].length, next.index);
        if (next && !/\.$/.test(parts[to][0]) && /^\s*$/.test(between) && /^[\p{Lu}\p{N}&]/u.test(next[0])) return null;
        return span(from, to).replace(/\.$/, "");
      }
    }
  }
  return null;
}

/** A company as a register's search gives it. */
export interface FoundCompany {
  id: string;
  name: string;
  ticker?: string;
  /** The register's own word for a company that is not active, shown beside its number. */
  status?: string;
  /** False for a sole trader or another person. They are counted in a refusal, and never named. */
  organisation: boolean;
}

export interface NameSearch {
  companies: readonly FoundCompany[];
  /** Why a company with the name could be missing from `companies`, as a clause; null when the search showed all of them. */
  incomplete: string | null;
}

/** The words of a country's refusals. */
export interface RefusalWords {
  /** "Norwegian" */
  country: string;
  /** Who was searched: "Brønnøysundregistrene". */
  register: string;
  /** The input field that takes a company's number. */
  idField: string;
  /** The full sentence that asks for the number. */
  sendId: string;
}

const MAX_SHOWN = 160;
export const quoteName = (name: string): string => `"${name.length > MAX_SHOWN ? `${name.slice(0, MAX_SHOWN)}…` : name}"`;

/** The companies that can be named in a refusal, five at most, and what is said of the others. */
function listed(companies: readonly FoundCompany[]): { names: string; others: string } {
  const named = companies.filter((c) => c.organisation);
  const people = companies.length - named.length;
  return {
    names: named.slice(0, MAX_REFUSAL_CANDIDATES).map((c) => `${c.name} (${[c.id, c.ticker, c.status].filter(Boolean).join(", ")})`).join("; "),
    others: people > 0 ? ` Not listed here: ${people} that ${people === 1 ? "is" : "are"} registered as a person or sole trader.` : "",
  };
}

const once = (companies: readonly FoundCompany[]) => [...new Map(companies.map((c) => [c.id, c])).values()];

export function companiesNamed(asked: string, companies: readonly FoundCompany[], rules: NameRules): FoundCompany[] {
  const want = readCompanyName(asked, rules);
  return once(companies).filter((c) => hasName(want, readCompanyName(c.name, rules)));
}

/** Companies whose name is close to the one asked for: another legal form, or most of the words. */
export function companiesClose(asked: string, companies: readonly FoundCompany[], rules: NameRules): FoundCompany[] {
  const want = readCompanyName(asked, rules);
  return once(companies).filter((c) => {
    const has = readCompanyName(c.name, rules);
    return !hasName(want, has) && (has.base === want.base || classifyNameMatch(asked, c.name).match_confidence !== "low");
  });
}

/** The one company called `asked`. Refuses, uncharged, when the search does not show that there is exactly one. */
export function theCompanyNamed(asked: string, search: NameSearch, rules: NameRules, say: RefusalWords): FoundCompany {
  const { country, register, idField, sendId } = say;
  const same = companiesNamed(asked, search.companies, rules);
  if (same.length === 1 && search.incomplete === null) return same[0];

  const quoted = quoteName(asked);
  const refuse = (message: string, companies: readonly FoundCompany[], match: "exact" | "close") =>
    nameCandidateRefusal(message, idField, companies.filter((c) => c.organisation).map((c) => ({ ...c, match })));
  if (same.length > 0) {
    const { names, others } = listed(same);
    const why = same.length > 1
      ? `${same.length} companies found have it`
      : `one company found has it, and ${search.incomplete}, so another one can have it too`;
    throw refuse(`Ambiguous ${country} company name ${quoted}: ${why}${names && `: ${names}`}.${others} ${sendId}`, same, "exact");
  }
  const but = search.incomplete === null ? "" : `, and ${search.incomplete}`;
  const close = companiesClose(asked, search.companies, rules);
  if (close.length > 0) {
    const { names, others } = listed(close);
    throw refuse(
      `No confident ${country} registry match for ${quoted}: no company found has exactly this name${but}.${names && ` Close names: ${names}.`}${others} ${sendId}`,
      close, "close",
    );
  }
  // Other names are text only. As data, an agent would resend one of them (see pickByName).
  const { names } = listed(once(search.companies));
  throw nameCandidateRefusal(
    `No confident ${country} registry match for ${quoted}: ${register} gave no company with this name or one close to it${but}.${names && ` It gave: ${names}.`} ${sendId}`,
    undefined, [],
  );
}
