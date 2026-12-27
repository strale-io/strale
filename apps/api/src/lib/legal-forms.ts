/** The legal forms in their short and long spellings, and names compared as written. */
import { foldDiacritics } from "./company-name-match.js";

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
  ["Inc", "Incorporated"],
  ["Corp", "Corporation"],
];
/** Forms that also open a name: "Aktiebolaget Exempel". */
const LEADING_FORMS = new Set(["AB", "AS", "A/S"]);

export const nameWord = (w: string) => foldDiacritics(w.toLowerCase()).replace(/[^\p{L}\p{N}/]/gu, "");

const SPELLINGS = LEGAL_FORMS.flatMap((spellings) =>
  spellings.map((s) => ({ short: spellings[0], long: spellings[1], written: s, words: s.split(" ").map(nameWord) })),
).sort((a, b) => b.words.length - a.words.length);

/** A name apart from its legal form, so that the two can be compared separately. */
export function readName(name: string) {
  const words = name.trim().split(/\s+/).filter((w) => nameWord(w) !== "publ");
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
  return `${compact(stem)}|${form?.short ?? ""}`;
}

/** The candidates whose name is literally the one asked for. These go before any looser comparison. */
export function literalMatches<T>(asked: string, candidates: T[], getName: (c: T) => string | null | undefined): T[] {
  const key = literalKey(asked);
  return candidates.filter((c) => literalKey(getName(c) ?? "") === key);
}
