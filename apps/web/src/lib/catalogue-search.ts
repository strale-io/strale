// The /tools search box. Runs the API's keyword engine in the browser over the tools already in the
// page, so nothing typed is sent anywhere. Browser script: src/scripts/catalogue.ts.
import { createKeywordIndex, stem, type SearchItem } from "../../../api/src/lib/search/keyword.ts";
import { extractCountries, itemCountries, words } from "../../../api/src/lib/search/countries.ts";
import { STOP_WORDS } from "../../../api/src/lib/tokenize.ts";

export interface CatalogueItem extends SearchItem {
  /** Everything on the card that a partial word may match, lower case. */
  text: string;
}

// Words that only ask for a company record, as in "company info germany".
const RECORD_WORDS = new Set(["business", "check", "companies", "company", "data", "details", "info", "information", "lookup", "records", "register", "registry", "search"]);
const REGISTER_SLUG = /(?:company-data|registry-identity)/;

/**
 * Matches for a query, best first: the engine's ranking, then any tool whose name carries every
 * typed word (so "email validation" keeps "Bulk Email Validation"). When neither finds anything,
 * the plain substring match the page always had, for a word still being typed ("swed").
 *
 * A country is special. The engine reads a bare country as "company data", which lists every
 * generic company tool, so that query shows only the country's own tools and the tools whose text
 * says the word. With record words beside the country, its register tool comes first.
 */
export function createCatalogueSearch<T extends CatalogueItem>(items: readonly T[]) {
  const index = createKeywordIndex(items);
  const names = new Map(items.map((i) => [i, words(`${i.name} ${i.slug}`).map(stem)]));
  const countries = new Map(items.map((i) => [i, itemCountries(i)]));
  const texts = new Map(items.map((i) => [i, words(i.text)]));
  return (query: string, include: (item: T) => boolean = () => true): T[] => {
    const { codes, registryCodes, words: others } = extractCountries(query);
    const rest = others.filter((w) => w.length > 1 && !STOP_WORDS.has(w));
    const theirs = (i: T) => [...codes].some((c) => countries.get(i)!.has(c));
    const registersFirst = (list: T[]) => {
      const first = (i: T) => theirs(i) && REGISTER_SLUG.test(i.slug);
      return [...list.filter(first), ...list.filter((i) => !first(i))];
    };
    // A register's name ("cvr") is not a bare country: the engine answers it with the ID tools.
    if (codes.size && !registryCodes.size && !rest.length) {
      const typed = words(query).filter((w) => !STOP_WORDS.has(w));
      const says = (i: T) => typed.every((t) => texts.get(i)!.some((w) => (t.length > 3 ? w.startsWith(t) : w === t)));
      const own = registersFirst(items.filter((i) => include(i) && theirs(i)));
      return [...own, ...items.filter((i) => include(i) && !theirs(i) && says(i))];
    }
    const ranked = index.search(query, { include }).map((hit) => hit.item);
    const typed = words(query).map(stem);
    // "c++" and "c#" split into the single letter "c", which begins a word in a third of all names.
    const symbol = typed.every((w) => w.length < 2) && /[^\p{L}\p{N}\s]/u.test(query);
    const named = typed.length && !symbol
      ? items.filter((i) => include(i) && !ranked.includes(i) && typed.every((w) => names.get(i)!.some((n) => n.startsWith(w))))
      : [];
    const matches = [...ranked, ...named];
    if (matches.length) {
      if (!codes.size || !rest.every((w) => RECORD_WORDS.has(w))) return matches;
      const registers = items.filter((i) => include(i) && theirs(i) && REGISTER_SLUG.test(i.slug) && !matches.includes(i));
      return registersFirst([...registers, ...matches]);
    }
    const parts = query.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => include(i) && parts.every((w) => i.text.includes(w)));
  };
}
