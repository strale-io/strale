/** The legal forms in their short and long spellings, and names compared as written. */
import { inputRefusal } from "./capability-refusal.js";
import { classifyNameMatch, foldDiacritics } from "./company-name-match.js";

/** A legal form as written short, then written out. GLEIF stores either. */
const LEGAL_FORMS: string[][] = [
  ["GmbH", "Gesellschaft mit beschränkter Haftung"],
  ["AG", "Aktiengesellschaft"],
  ["KG", "Kommanditgesellschaft"],
  ["KGaA", "Kommanditgesellschaft auf Aktien"],
  ["OHG", "Offene Handelsgesellschaft"],
  ["eG", "eingetragene Genossenschaft"],
  ["UG", "Unternehmergesellschaft", "UG (haftungsbeschränkt)", "Unternehmergesellschaft (haftungsbeschränkt)"],
  ["SE"],
  ["AB", "Aktiebolag", "Aktiebolaget"],
  ["AS", "Aksjeselskap"],
  ["ASA", "Allmennaksjeselskap"],
  ["A/S", "Aktieselskab"],
  ["ApS", "Anpartsselskab"],
  ["Oy", "Osakeyhtiö"],
  ["Oyj", "Julkinen osakeyhtiö"],
  ["B.V.", "Besloten Vennootschap"],
  ["N.V.", "Naamloze Vennootschap"],
  ["SA", "Société Anonyme", "Sociedad Anónima", "Spółka Akcyjna"],
  ["SAS", "Société par Actions Simplifiée"],
  ["SARL", "Société à Responsabilité Limitée"],
  ["S.p.A.", "Società per Azioni"],
  ["S.r.l.", "Società a responsabilità limitata"],
  ["S.L.", "Sociedad Limitada"],
  ["S.L.U.", "Sociedad Limitada Unipersonal"],
  ["Sp. z o.o.", "Spółka z ograniczoną odpowiedzialnością", "Sp. z o. o."],
  ["DAC", "Designated Activity Company"],
  ["Ltd", "Limited"],
  ["PLC", "Public Limited Company"],
  ["LLC", "Limited Liability Company"],
  ["LLP", "Limited Liability Partnership"],
  ["LP", "Limited Partnership"],
  ["e.V.", "eingetragener Verein"],
  ["Inc", "Incorporated"],
  ["Corp", "Corporation"],
];
/** Forms that also open a name: "Aktiebolaget Exempel". */
const LEADING_FORMS = new Set(["AB", "AS", "A/S"]);
/** Norway writes AS and Denmark A/S; either is typed for the other. */
const NORDIC_TWIN: Record<string, string> = { AS: "A/S", "A/S": "AS" };
const formKey = (short: string) => (short === "A/S" ? "AS" : short);

export const nameWord = (w: string) => foldDiacritics(w.toLowerCase()).replace(/[^\p{L}\p{N}/]/gu, "");

const SPELLINGS = LEGAL_FORMS.flatMap((spellings) =>
  spellings.map((s) => ({ short: spellings[0], long: spellings[1], written: s, words: s.split(" ").map(nameWord) })),
).sort((a, b) => b.words.length - a.words.length);

/** A name apart from its legal form, so that the two can be compared separately. */
export function readName(name: string) {
  // "a. s." and "S A" at the end are one form written with spaces.
  const joined = name.trim().replace(/(?<=[\s,])\p{L}\.?(?:\s\p{L}\.?){1,5}$/u, (form) => form.replace(/\s/g, ""));
  const words = joined.split(/\s+/).filter((w) => nameWord(w) !== "publ");
  const keys = words.map(nameWord);
  const sits = (form: string[], at: number) => form.every((w, i) => keys[at + i] === w);
  for (const atStart of [false, true]) {
    for (const form of SPELLINGS) {
      const rest = words.length - form.words.length;
      if (rest < 1 || (atStart && !LEADING_FORMS.has(form.short)) || !sits(form.words, atStart ? 0 : rest)) continue;
      const stem = (atStart ? words.slice(form.words.length) : words.slice(0, rest)).join(" ");
      return { stem, form };
    }
  }
  return { stem: words.join(" "), form: undefined };
}

const compact = (text: string) => foldDiacritics(text.toLowerCase()).replace(/&/g, "and").replace(/[^\p{L}\p{N}]/gu, "");

/**
 * A name as written: case, punctuation and spacing aside, a legal form read the
 * same short or written out, and "&" as "and". Nothing is left out.
 */
function literalKey(name: string): string {
  const { stem, form } = readName(name);
  return `${compact(stem)}|${form ? formKey(form.short) : ""}`;
}

/** The candidates whose name is literally the one asked for. These go before any looser comparison. */
export function literalMatches<T>(asked: string, candidates: T[], getName: (c: T) => string | null | undefined): T[] {
  const key = literalKey(asked);
  return candidates.filter((c) => literalKey(getName(c) ?? "") === key);
}

/** A legal form the table does not list, written as an abbreviation: "s.r.o.", "K/S". */
const ABBREVIATION = /^(?:\p{L}\.){2,}$|^\p{L}\/\p{L}$/u;

/** The parts of a name that have to agree before two spellings are one company. */
function parts(name: string) {
  const { stem, form } = readName(name);
  const words = stem.split(/\s+/);
  let kind = form && formKey(form.short);
  if (!kind && words.length > 1 && ABBREVIATION.test(words[words.length - 1])) kind = compact(words.pop()!);
  const plain = words.join(" ").replace(/&/g, " and ");
  // The loose comparison drops these, but each names another company: "Holding" and
  // "Group" another entity of a group, one letter or digit another name ("Fund V").
  const groupWords = words.map(nameWord).filter((w) => /^(holdings?|group)$/.test(w)).sort().join();
  const singles = foldDiacritics(plain.toLowerCase()).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length === 1).sort().join();
  return { plain, kind, marks: `${groupWords}|${singles}` };
}

/**
 * Whether the two names are one company's. Two different legal forms are two
 * companies; a name without a form may be any one of them, so a caller with
 * several candidates still has to refuse.
 */
export function sameName(asked: string, found: string): boolean {
  const a = parts(asked);
  const b = parts(found);
  if (a.kind && b.kind && a.kind !== b.kind) return false;
  // "JD Wetherspoon" and "J D WETHERSPOON", "Sainsburys" and "SAINSBURY'S".
  // Numbers must be the same ones: "1.5 Ventures" is not 15 VENTURES.
  const numbers = (text: string) => (text.match(/\d+/g) ?? []).join();
  if (compact(a.plain) === compact(b.plain) && numbers(a.plain) === numbers(b.plain)) return true;
  if (a.marks !== b.marks) return false;
  return classifyNameMatch(a.plain, b.plain).match_confidence === "exact";
}

/** The name as sent, and with its legal form in the other ways a source may store it. */
export function searchSpellings(name: string): string[] {
  const { stem, form } = readName(name);
  if (!form) return [name];
  const other = form.written === form.short ? form.long : form.short;
  return [name, ...[other, NORDIC_TWIN[form.short]].filter(Boolean).map((f) => `${stem} ${f}`)];
}

const MAX_NAME_LENGTH = 300;

/** Refuses a name no register holds, before the work that grows with its length. */
export function refuseLongName(name: string): void {
  if (name.length <= MAX_NAME_LENGTH) return;
  throw inputRefusal(
    `'company_name' must be ${MAX_NAME_LENGTH} characters or less; received ${name.length}.`,
    "company_name",
    "Send 'company_name' as the company's name alone.",
  );
}
