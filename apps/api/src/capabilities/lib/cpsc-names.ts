/**
 * Company names against the CPSC Recalls API.
 *
 * The API compares one field at a time with SQL `LIKE '%value%'`: no word
 * boundaries, case-insensitive, accent-sensitive, and `%`, `_` and `[a-z]` work
 * as wildcards. A legal name sent as written therefore finds nothing, because
 * recalls are filed under short names ("IKEA recalls ..."). This is not how
 * openFDA matches (a phrase index), so the rules differ from its helper.
 *
 * Two steps: `likePattern` fetches every record that could hold the name, and
 * `names` decides on whole words which of them do.
 */

const LEGAL = new Set([
  "inc", "incorporated", "corp", "corporation", "co", "cos", "company", "companies", "llc", "lc", "ltd", "limited", "lp", "llp",
  "plc", "gmbh", "mbh", "ag", "se", "sa", "sas", "sarl", "srl", "sl", "slu", "bv", "nv", "ab", "aktiebolag", "as", "asa", "aps",
  "oy", "oyj", "kg", "kgaa", "ohg", "ev", "cie", "kk", "pty", "pte", "pvt", "sdn", "bhd", "spzoo", "zoo", "sro", "doo", "hf", "ehf",
  "ltda", "cv", "jsc", "ooo", "tbk",
]);

/** What a company does or where it sits in a group. Dropped from the end for the shorter name. */
const DESCRIPTIVE = new Set([
  "group", "holding", "holdings", "products", "product", "industries", "industry", "electronics", "appliances", "appliance", "home",
  "interactive", "operating", "operations", "services", "service", "international", "intl", "innovations", "innovation", "juvenile", "wholesale",
  "stores", "store", "retail", "tools", "tool", "brands", "brand", "motor", "motors", "manufacturing", "mfg", "enterprises", "enterprise",
  "worldwide", "global", "technologies", "technology", "systems", "solutions", "trading", "imports", "distribution", "distributors",
  "sales", "marketing", "consumer", "household", "sporting", "goods", "club", "sports", "furniture", "childrens", "son", "sons", "brothers", "bros",
  "partners", "associates", "ventures", "equipment", "supply", "commerce", "ecommerce", "division", "of", "for",
]);

const REGIONS = new Set(["usa", "us", "america", "canada", "uk", "europe", "sweden", "germany", "deutschland", "france", "italia", "italy", "japan", "china", "australia", "mexico", "asia"]);

/** Words that say too little to be searched on their own. */
const EVERYDAY = new Set([
  "the", "a", "an", "general", "american", "america", "national", "united", "universal", "standard", "first", "new", "north", "south", "east", "west",
  "great", "best", "big", "little", "baby", "kids", "child", "children", "childrens", "family", "home", "house", "outdoor", "indoor", "sport",
  "sports", "garden", "kitchen", "power", "electric", "light", "lighting", "fire", "water", "safety", "classic", "pacific", "atlantic", "northern",
  "southern", "eastern", "western", "central", "star", "sun", "blue", "red", "black", "white", "green", "gold", "golden", "silver", "royal", "premier",
  "superior", "quality", "advanced", "modern", "summer", "winter", "world", "global", "international", "creative", "innovative", "smart", "super", "toy", "toys",
  "bike", "bicycle", "tool", "tools", "furniture", "design", "designs", "direct", "discount", "fashion", "health", "natural", "nature", "consumer", "recall", "recalls", "bank",
]);

const LETTERS: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
const UMLAUTS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", å: "aa", ø: "oe" };
/** Letter ranges in the source's own sort order, so that "Nestle" finds "Nestlé". */
const ANY_ACCENT: Record<string, string> = {
  a: "[a-å]", c: "[c-ç]", e: "[e-ë]", i: "[i-ï]", n: "[n-ñ]", o: "[o-öø]", s: "[s-š]", u: "[u-ü]", y: "[y-ÿ]", z: "[z-ž]",
};

/** Words in plain lower-case letters. "&" and "and" are both left out, and an apostrophe joins: Kohl's is "kohls". */
export function words(text: string): string[] {
  const plain = text
    .replace(/&(?:amp|#38);/gi, "&").replace(/[®™©]/g, " ")
    .normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[øæœßłđðþı]/g, (c) => LETTERS[c])
    .replace(/['’‘ʼ`´]/g, "");
  return (plain.match(/[a-z0-9]+/g) ?? []).filter((w) => w !== "and");
}

/** The name in letters and digits only, with ä also written ae, as US records do either way. */
export function spellings(name: string): string[] {
  const german = name.normalize("NFC").toLowerCase().replace(/[äöüåø]/g, (c) => UMLAUTS[c]);
  return [...new Set([words(name).join(""), words(german).join("")])].filter(Boolean);
}

/**
 * Whether the text holds the name as whole words. Spacing and punctuation make
 * no difference ("Fisher-Price", "FisherPrice"), nor does a final s ("IKEA's").
 */
export function holds(text: string, wanted: string[]): boolean {
  const tokens = words(text);
  const longest = Math.max(...wanted.map((w) => w.length)) + 1;
  for (let start = 0; start < tokens.length; start++) {
    let run = "";
    for (let end = start; end < tokens.length && run.length < longest; end++) {
      run += tokens[end];
      if (wanted.some((w) => run === w || run === `${w}s`)) return true;
    }
  }
  return false;
}

/** One character of a pattern. ä can be written a or ae in the register, so it becomes a gap. */
function letter(char: string): string {
  const plain = /[äöüåøæœßłđðþı]/.test(char) ? "" : char.normalize("NFKD").replace(/\p{M}/gu, "");
  return /^[a-z0-9]$/.test(plain) ? (ANY_ACCENT[plain] ?? plain) : "%";
}

/** The value to send for a name or phrase: a LIKE pattern that finds every record `holds` could accept. */
export function likePattern(phrase: string): string {
  // With gaps between them, the letters of "3M" or "AT&T" are in most of the register.
  if (words(phrase).join("").length <= 4) {
    return phrase.normalize("NFC").toLowerCase().trim().replace(/[®™©]/g, "").replace(/&(?:amp|#38);/g, "&")
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")
      .replace(/[^\p{L}\p{N}]+|[\p{L}\p{N}]/gu, (c) => (/[\p{L}\p{N}]/u.test(c) ? letter(c) : c.includes("&") ? "%&%" : /['’‘ʼ`´]/.test(c) ? "%" : "[^a-z0-9]"));
  }
  const spaced = phrase.normalize("NFC")
    .replace(/&(?:amp|#38);/gi, "&").replace(/[®™©]/g, " ")
    // "SharkNinja" is also written "Shark Ninja", and "Kids2" "Kids 2".
    .replace(/(\p{Ll})(?=\p{Lu})/gu, "$1 ").replace(/(\p{L})(?=\d)|(\d)(?=\p{L})/gu, "$1$2 ")
    // "JCPenney", "JC Penney" and "J.C. Penney" are one shop.
    .replace(/(\p{Lu})(?=\p{Lu}+\p{Ll})/gu, "$1 ")
    .replace(/(?<![\p{L}\p{N}])(\p{Lu}{2,3}|\p{L}{2})(?![\p{L}\p{N}])/gu, (w, _g, at: number, all: string) =>
      words(all).length > 1 ? [...w].join(" ") : w)
    .toLowerCase().replace(/walmart|kmart/g, (w) => w.replace("mart", " mart"))
    .replace(/(^|[^\p{L}\p{N}])and(?=$|[^\p{L}\p{N}])/gu, "$1 ")
    // "Kohls" is also written "Kohl's".
    .replace(/(\p{L}{3})s(?=$|[^\p{L}\p{N}])/gu, "$1 s");
  return [...spaced].map(letter).join("").replace(/%+/g, "%").replace(/^%|%$/g, "");
}

const COMPASS = /^(?:north|south|latin)$/i;
const bare = (word: string) => words(word).join("");
const isLegal = (word: string) => LEGAL.has(bare(word)) || /^s\.?p\.?a\.?,?$/i.test(word) && !/^spa,?$|^Spa,?$/.test(word);
const isJoiner = (word: string) => /^(?:&|\+|and|-|,)$/i.test(word);

/** "US" at the end is a country, except in "Toys R Us". */
function isRegion(list: string[]): boolean {
  const last = bare(list[list.length - 1]);
  return REGIONS.has(last) && !(last === "us" && list.length > 1 && bare(list[list.length - 2]).length === 1);
}

function trimmed(list: string[], drop: (list: string[]) => boolean): string[] {
  let kept = list;
  while (kept.length > 1 && (isJoiner(kept[kept.length - 1]) || drop(kept))) kept = kept.slice(0, -1);
  return kept;
}

const shown = (list: string[]) => list.join(" ").replace(/^[\s,.;:-]+|[\s,;:-]+$/g, "");

/**
 * The names to look for: the company without its legal form, and a shorter one
 * without "Group", "Products", "North America" and the like when what is left
 * still says something ("Polaris Industries Inc." gives both "Polaris
 * Industries" and "Polaris"). The shorter name comes last and is always the
 * start of the first, so one pattern covers both.
 */
export function companyNames(raw: string): string[] {
  let name = raw.normalize("NFC").replace(/[\u0000-\u001f"“”„«»]/g, " ")
    // CPSC's own style: "Acme Co., Ltd., dba BRAND, of China".
    .replace(/,\s*of\s+\p{Lu}.*$/u, "")
    .replace(/(\b(?:inc|llc|ltd|corp|co)\b\.?)\s+of\s+\p{Lu}.*$/iu, "$1")
    .replace(/\s+/g, " ").trim();
  const trade = name.split(/[,\s]+(?:dba|d\/b\/a|doing business as)\s+/i);
  if (trade.length > 1 && bare(trade[trade.length - 1])) name = trade[trade.length - 1];
  const open = name.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  if (bare(open)) name = open;
  name = name.replace(/\bsp\.?\s*z\s*\.?\s*o\.?\s*o\.?$/i, "").replace(/\b(\p{L}\.)\s+(?=\p{L}\.)/gu, "$1");

  let list = name.split(" ").filter(Boolean);
  if (list.length > 1 && /^the$/i.test(list[0])) list = list.slice(1);
  // The legal form can also stand before the country: "Yamaha Motor Corporation, U.S.A."
  list = trimmed(list, (l) => isLegal(l[l.length - 1]) || (l.length > 2 && isRegion(l) && isLegal(l[l.length - 2])));
  const full = shown(list);

  let shorter = full;
  for (let rest = list; rest.length > 1;) {
    const last = rest[rest.length - 1];
    if (!isRegion(rest) && !isLegal(last) && !DESCRIPTIVE.has(bare(last)) && !isJoiner(last) && !COMPASS.test(last)) break;
    rest = rest.slice(0, -1);
    const end = rest[rest.length - 1];
    if (isJoiner(end) || COMPASS.test(end) || /^(?:of|for)$/i.test(end)) continue;
    const telling = rest.map(bare).filter((w) => w && !EVERYDAY.has(w) && !DESCRIPTIVE.has(w) && !LEGAL.has(w));
    if (telling.join("").length >= 2) shorter = shown(rest);
  }
  return bare(shorter) && bare(shorter) !== bare(full) ? [full, shorter] : [full];
}
