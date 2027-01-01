// Which pages a tool page links to. Every tool is linked from at least MIN_LINKS other tool pages, so no page
// depends on the full list at /tools alone: a tool few others resemble is also listed by the
// tools it resembles most.

export interface Relatable {
  slug: string;
  name: string;
  description: string;
  category: string;
  job: string;
}

const MIN_LINKS = 2;
const LIST_SIZE = 5;
const STOP = new Set(["the", "and", "for", "with", "from", "its", "returns", "return", "check", "look", "get", "where", "available", "each", "into", "that", "one", "your", "you", "any", "api", "data", "name", "names", "details"]);

const words = (t: Relatable) =>
  new Set(`${t.slug.replaceAll("-", " ")} ${t.name} ${t.description}`.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w)).map((w) => w.replace(/s$/, "")));

/** For each tool, the related tools its page lists, most alike first. */
export function relatedTools<T extends Relatable>(tools: T[]): Map<string, T[]> {
  const bags = new Map(tools.map((t) => [t.slug, words(t)]));
  const seen = new Map<string, number>();
  for (const bag of bags.values()) for (const w of bag) seen.set(w, (seen.get(w) ?? 0) + 1);
  const rarity = (w: string) => Math.log(tools.length / seen.get(w)!);
  const size = new Map([...bags].map(([slug, bag]) => [slug, Math.sqrt([...bag].reduce((n, w) => n + rarity(w) ** 2, 0)) || 1]));
  const alike = (a: T, b: T) => {
    let shared = 0;
    for (const w of bags.get(a.slug)!) if (bags.get(b.slug)!.has(w)) shared += rarity(w) ** 2;
    return shared / (size.get(a.slug)! * size.get(b.slug)!) + (a.job === b.job ? 0.1 : 0) + (a.category === b.category ? 0.05 : 0);
  };
  const ranked = new Map(tools.map((t) => [t.slug, tools.filter((o) => o.slug !== t.slug).sort((a, b) => alike(t, b) - alike(t, a) || a.slug.localeCompare(b.slug))]));
  const lists = new Map(tools.map((t) => [t.slug, ranked.get(t.slug)!.slice(0, LIST_SIZE)]));
  for (const t of tools) {
    let links = [...lists.values()].filter((l) => l.includes(t)).length;
    for (const near of ranked.get(t.slug)!) {
      if (links >= MIN_LINKS) break;
      const list = lists.get(near.slug)!;
      if (list.includes(t)) continue;
      list.push(t);
      links++;
    }
  }
  return lists;
}
