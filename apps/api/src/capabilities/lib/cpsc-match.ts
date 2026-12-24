/**
 * Which recalls are a company's, and how surely.
 *
 * - `company`: the recall names a company with exactly this name (plain
 *   letters, no legal form, and "Dayton's" is "Dayton"), as
 *   manufacturer, importer, distributor or seller, or in the title as the one
 *   recalling ("IKEA Recalls ...") or selling ("... Sold at IKEA").
 * - `similar_name`: it names a company with a longer name that holds this one
 *   ("Black & Decker" for "Black"), or a shorter one ("Polaris" for "Polaris
 *   Industries"), if only by a final s ("JC" for "JCS"), or has the name beside another company's, as its owner ("a
 *   division of Sloan Valve Company") or in brackets. That can be the same group
 *   or another company.
 * - `title_only`: the words are in the title, not as a company.
 * - `sales_information`: they are in the text on where it was sold.
 */
import { alsoSent, finder, ownerFinder, plainText, readCompany, spellings, words, type CompanyName } from "./cpsc-names.js";
import type { Recall } from "./cpsc-register.js";

export const KINDS = ["company", "similar_name", "title_only", "sales_information"] as const;
export type Kind = (typeof KINDS)[number];
export interface CompanyMatch {
  match: Kind;
  /** The searched name the recall holds. */
  name: string;
  /** manufacturer, importer, distributor, seller, title, title_as_seller ("... Sold at X") or sales_information. */
  named_in: string[];
  /** The company as the recall lists it. */
  as_listed: string | null;
}
export interface Search {
  /** The names searched for, as written. */
  searched: string[];
  matches: Map<Recall, CompanyMatch>;
}

const plural = (a: string, b: string) => a === `${b}s`;
const same = (a: string, b: string) => a === b || plural(a, b) || plural(b, a);
const meets = (a: string[], b: string[]) => a.find((x) => b.some((y) => same(x, y)));

/** Names that read as an everyday word (A&S, On) are only compared with whole company names. */
const EVERYDAY = new Set(["as", "at", "by", "in", "is", "it", "of", "on", "or", "to", "no", "all", "for", "from", "the", "with"]);

/**
 * How far a shortened name can be trusted, by the register itself. `known`: a
 * recall names a company with just this name, so it is compared with whole
 * names. `telling`: the titles that hold it hold it as that company, or for one
 * whose name starts with it ("Bosch Security Systems"), at least as often as
 * for something else, so it also counts inside a longer name or a title.
 * "Polaris" is telling; "Carrier" is known, but mostly a baby carrier.
 */
type Weight = "telling" | "known";
function weigh(name: string, oneWord: boolean, recalls: Recall[]): Weight | null {
  const inText = finder(name), beside = oneWord ? ownerFinder(name) : inText, starts = new RegExp(`(?:^|\\|)${inText.source}`);
  // "Robert Bosch" from "Robert Bosch Holdings" also meets "Robert Bosch Tool Corporation". One word ("National") would meet anybody.
  const isIt = (c: CompanyName) => meets([name], c.full) ?? (oneWord ? undefined : meets([name], c.shorter));
  let asCompany = 0, asWords = 0;
  for (const r of recalls) {
    if ([...r.titleNames, ...r.titleSellers].some(isIt) || r.parties.some((p) => isIt(p.company) || beside.test(p.others))) asCompany++;
    else if (inText.test(r.titleText) && !r.parties.some((p) => starts.test(p.text))) asWords++;
  }
  return asCompany === 0 ? null : asWords <= asCompany ? "telling" : "known";
}

/** The words of `written` that make up the name: "STIHL" in "ANDREAS STIHL". */
function partOf(written: string, name: string): string | undefined {
  const list = written.split(/\s+/);
  return list.flatMap((_, i) => list.slice(i).map((_, n) => list.slice(i, i + n + 1).join(" ").replace(/[,;]$/, ""))).find((part) => spellings(part).includes(name));
}

/**
 * Each name weighed is a pass over the whole register, some 30 ms in which the
 * process answers nobody else, and 300 characters can be made to hold 90 names.
 * The register's fullest entry, a list of ten companies, reads as 18, and all but
 * two of its 10,298 entries as 7 or fewer.
 */
const MOST_NAMES = 18;
function refuseOver(names: number): void {
  if (names > MOST_NAMES) throw new Error(`'manufacturer' must be one company's name. This text can be read as more than ${MOST_NAMES}; send a shorter one, one company at a time.`);
}

/** Null when the name holds nothing but legal forms ("Inc.", "LLC"). Throws for a text that reads as too many names, so none is left out unsaid. */
export function searchCompany(raw: string, recalls: Recall[]): Search | null {
  const { full, shorter, possessive, shown } = readCompany(raw);
  if (full.length === 0) return null;
  const sent = alsoSent(raw), owner = readCompany(sent.owner);
  for (const [key, written] of sent.inBrackets.flatMap((name) => { const read = readCompany(name); return read.full.map((k) => [k, read.shown.get(k)!]); })) {
    if (!shown.has(key)) { shown.set(key, written); shorter.push(key); }
  }
  refuseOver(full.length + shorter.length);
  const short = new Map<string, Weight>();
  const weighed = (names: string[]) => names.forEach((n) => {
    const weight = weigh(n, words(shown.get(n) ?? n).length === 1, recalls);
    if (weight) short.set(n, weight);
  });
  weighed(shorter);
  let matches = find(full, possessive, short, recalls, shown);
  // Shorter names that the register shows, not the wording: "STIHL Recalls ..." on a recall that lists Andreas Stihl AG & Co. KG,
  // or, with nothing found at all, the name without its first word. The owner in the name sent only if the name itself is no company there.
  const more = matches.size > 0
    ? [...matches].filter(([, m]) => m.match === "company" || m.match === "similar_name").flatMap(([r]) => r.titleNames.flatMap((c) => c.full)).filter((k) => full.some((f) => finder(k).test(plainText(shown.get(f)!))))
    : [...full, ...shorter].flatMap((f) => readCompany(shown.get(f)!.split(/\s+/).slice(1).join(" ")).full).filter((k) => k.length >= 4);
  if (![...matches.values()].some((m) => m.match === "company")) more.push(...owner.full);
  const before = short.size;
  const others = [...new Set(more)].filter((k) => ![...shown.keys()].some((s) => same(s, k)));
  refuseOver(shorter.length + others.length);
  weighed(others);
  if (short.size > before) {
    for (const k of short.keys()) if (!shown.has(k)) shown.set(k, full.map((f) => partOf(shown.get(f)!, k)).find(Boolean) ?? owner.shown.get(k) ?? k);
    matches = find(full, possessive, short, recalls, shown);
  }
  return { searched: [...new Set([...full, ...short.keys()].map((k) => shown.get(k)!))], matches };
}

function find(full: string[], possessive: string[], short: Map<string, Weight>, recalls: Recall[], shown: Map<string, string>): Map<Recall, CompanyMatch> {
  const known = [...short.keys()];
  const telling = known.filter((n) => short.get(n) === "telling");
  const loose = [...full, ...telling].filter((n) => !EVERYDAY.has(n)).map((name) => ({ name, inText: finder(name) }));
  const heldBy = (text: string) => loose.find((l) => l.inText.test(text))?.name;
  const out = new Map<Recall, CompanyMatch>();
  for (const r of recalls) {
    let best: number = KINDS.length, name = "", as: string | null = null;
    const where: string[] = [];
    const found = (kind: Kind, key: string, place: string, listed: string | null) => {
      const level = KINDS.indexOf(kind);
      if (!where.includes(place)) where.push(place);
      if (level < best) [best, name, as] = [level, key, listed];
      else if (level === best) as ??= listed;
    };
    const compare = (company: CompanyName, place: string, listed: string | null, texts: string[]) => {
      const exact = full.find((f) => company.full.includes(f))
        ?? full.find((f) => company.full.some((c) => (plural(f, c) && possessive.includes(f)) || (plural(c, f) && company.possessive.includes(c))));
      if (exact) return found("company", exact, place, listed);
      const similar = meets(full, company.full) ?? meets(full, company.shorter) ?? meets(known, company.full) ?? meets(telling, company.shorter) ?? texts.map(heldBy).find(Boolean);
      if (similar) found("similar_name", similar, place, listed);
    };
    for (const p of r.parties) compare(p.company, p.role, p.name, [p.text, p.others]);
    for (const c of r.titleNames) compare(c, "title", null, []);
    for (const c of r.titleSellers) compare(c, "title_as_seller", null, []);
    const inTitle = heldBy(r.titleText);
    if (inTitle) found("title_only", inTitle, "title", null);
    const inSales = heldBy(r.sales);
    if (inSales) found("sales_information", inSales, "sales_information", null);
    if (best < KINDS.length) out.set(r, { match: KINDS[best], name: shown.get(name)!, named_in: where, as_listed: as });
  }
  return out;
}
