// The /tools search box. Runs the API's keyword engine in the browser over the tools already in the
// page, so nothing typed is sent anywhere. Browser script: src/scripts/catalogue.ts.
import { createKeywordIndex, stem, type SearchItem } from "../../../api/src/lib/search/keyword.ts";
import { words } from "../../../api/src/lib/search/countries.ts";

export interface CatalogueItem extends SearchItem {
  /** Everything on the card that a partial word may match, lower case. */
  text: string;
}

/**
 * Matches for a query, best first: the engine's ranking, then any tool whose name carries every
 * typed word (so "email validation" keeps "Bulk Email Validation"). When neither finds anything,
 * the plain substring match the page always had, for a word still being typed ("swed").
 */
export function createCatalogueSearch<T extends CatalogueItem>(items: readonly T[]) {
  const index = createKeywordIndex(items);
  const names = new Map(items.map((i) => [i, words(`${i.name} ${i.slug}`).map(stem)]));
  return (query: string, include: (item: T) => boolean = () => true): T[] => {
    const ranked = index.search(query, { include }).map((hit) => hit.item);
    const typed = words(query).map(stem);
    const named = typed.length
      ? items.filter((i) => include(i) && !ranked.includes(i) && typed.every((w) => names.get(i)!.some((n) => n.startsWith(w))))
      : [];
    if (ranked.length || named.length) return [...ranked, ...named];
    const parts = query.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => include(i) && parts.every((w) => i.text.includes(w)));
  };
}
