/**
 * Company names in the CPSC recall register.
 *
 * The register has no company numbers. A company is there under its legal name
 * ("Black & Decker (U.S.) Inc., of Towson, Md."), under a brand, or only in the
 * title ("Black & Decker Recalls ..."). So both sides are brought to the same
 * plain form and compared as whole names. A name that is only part of a longer
 * one, or only words in a title, is another kind of match: "Carrier" makes air
 * conditioners in 3 recalls and is a baby carrier in 70.
 *
 * Shortening is done by position and by a list of descriptive words, but whether
 * a shortened name may be searched for is decided by the register itself
 * (`telling` in cpsc-match.ts), not by a list.
 */

/** Legal forms. openFDA's list (lib/openfda-phrase.ts, PR 1292) covers part of these; one list is worth having once both are on main. */
const LEGAL = new Set([
  "inc", "incorporated", "corp", "corporation", "co", "cos", "company", "companies", "llc", "lc", "ltd", "limited", "lp", "llp",
  "plc", "gmbh", "mbh", "ag", "se", "sa", "sas", "sarl", "srl", "spa", "sl", "slu", "bv", "nv", "ab", "aktiebolag", "as", "asa", "aps",
  "oy", "oyj", "kg", "kgaa", "ohg", "ev", "cie", "kk", "pty", "pte", "pvt", "sdn", "bhd", "spzoo", "zoo", "sro", "doo", "hf", "ehf",
  "ltda", "cv", "sadecv", "jsc", "ooo", "tbk", "pbc", "na",
]);
/** The legal forms that are nothing else inside a name, as "Co", "AS" and "Limited" can be. */
const CERTAIN = new Set(["inc", "incorporated", "corp", "corporation", "llc", "ltd", "plc", "gmbh", "kgaa", "aktiebolag"]);
/** Forms that stand before the name: AB Electrolux, Koninklijke Philips, PT Example, The Step2 Company. */
const LEADING = new Set(["the", "ab", "pt", "koninklijke", "koninklijk", "ooo", "oy"]);

/** What a company does or where it sits in a group. Dropped from the end for a shorter name. */
const DESCRIPTIVE = new Set([
  "group", "holding", "holdings", "products", "product", "industries", "industry", "electronics", "appliances", "appliance", "home",
  "interactive", "operating", "operations", "services", "service", "international", "intl", "innovations", "innovation", "juvenile", "wholesale",
  "stores", "store", "retail", "tools", "tool", "brands", "brand", "motor", "motors", "manufacturing", "mfg", "enterprises", "enterprise",
  "worldwide", "global", "technologies", "technology", "systems", "solutions", "trading", "imports", "distribution", "distributors",
  "sales", "marketing", "consumer", "household", "sporting", "goods", "club", "sports", "furniture", "childrens", "son", "sons", "brothers", "bros",
  "partners", "associates", "spa", "ventures", "equipment", "supply", "commerce", "ecommerce", "division", "of", "for",
  "usa", "us", "america", "canada", "uk", "europe", "sweden", "germany", "deutschland", "france", "italia", "italy", "japan", "china", "australia", "mexico", "asia",
  "north", "south", "east", "west", "latin",
]);

/** Not where a shorter name ends: "IKEA North" of IKEA North America. */
const HALF = new Set(["of", "for", "north", "south", "east", "west", "latin"]);

/** "U.S.A.", "Home": left over when a list of names is cut at its commas, and no company's name. */
export const isDescriptive = (name: string): boolean => DESCRIPTIVE.has(name) || LEGAL.has(name);

const LETTERS: Record<string, string> = { ø: "o", æ: "ae", œ: "oe", ß: "ss", ł: "l", đ: "d", ð: "d", þ: "th", ı: "i" };
const UMLAUTS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", å: "aa", ø: "oe" };

/** Words in plain lower-case letters. "&" and "and" are both left out, and an apostrophe joins: Kohl's is "kohls". */
export function words(text: string): string[] {
  const plain = text
    .replace(/&(?:amp|#38);/gi, "&").replace(/[®™©]/g, " ")
    .normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[øæœßłđðþı]/g, (c) => LETTERS[c])
    .replace(/['’‘ʼ`´]/g, "");
  return (plain.match(/[a-z0-9]+/g) ?? []).filter((w) => w !== "and");
}

/** Letters with no Latin form. Left out silently they would turn one name into another. */
export const foreignLetters = (text: string): string =>
  (text.normalize("NFKD").toLowerCase().replace(/[øæœßłđðþı]/g, "").match(/[\p{L}\p{N}]/gu) ?? []).filter((c) => !/[a-z0-9]/.test(c)).join("");

const bare = (word: string) => words(word).join("");
/** "A/S" is one, "A&S" is a name. "S.p.A." is one, "Ocean Spa" sells hot tubs. */
const isLegal = (word: string) => !word.includes("&") && LEGAL.has(bare(word)) && (bare(word) !== "spa" || /^(?:[Ss]\.[Pp]\.[Aa]\.?|SpA),?$/.test(word));
const isJoiner = (word: string) => bare(word) === "";
const last = <T>(list: T[]): T => list[list.length - 1];

const OTHER_NAME = /[\s,(;-]+(?:dba|d\/b\/a|d\.b\.a\.?|doing business as|trading as|a\/k\/a|also known as|f\/k\/a|formerly known as|formerly)[\s:]+/i;
const LEGAL_WORD = String.raw`\b(?:inc|incorporated|corp|corporation|co|company|llc|ltd|limited|lp|llp|plc|gmbh|ag|sa|bv|ab)\b[.,]*`;

/** The name without what follows it: a town, an address, "a Delaware corporation", brackets. */
function nameOnly(text: string): string {
  const cut = [
    // "Polaris Industries Inc., Medina, Minn.", without the usual "of"
    new RegExp(`(?<=${LEGAL_WORD}),\\s*[^,]+,\\s*[\\p{L}. ]+$`, "iu"),
    /[,;]\s*(?:of|located in|based in)\s+\S.*$/i,
    /[,;(-]\s*an?\s+\p{L}.*$/iu,
    /\s+an?\s+(?:[\p{L}-]+\s+){0,3}(?:division|subsidiary|brand|unit)\b.*$/iu,
    new RegExp(`(?<=${LEGAL_WORD})\\s+(?:of\\s|located\\s|\\d).*$`, "i"),
    /,\s*(?:\d|p\.?\s?o\.?\s+box).*$/i,
    /\s+of\s+[^,]+,\s*(?!(?:inc|llc|ltd|corp|co|n\.?a)\b)[^,]+$/i,
  ].reduce((rest, tail) => (bare(rest.replace(tail, "")) ? rest.replace(tail, "") : rest), text.replace(/\s+of\s+\p{Lu}[^,]*,\s*\p{Lu}{2}\b/gu, ""));
  const open = cut.replace(/\([^)]*\)?/g, " ");
  return bare(open) ? open : cut;
}

export interface CompanyName {
  /** The name as a whole, in plain letters without its legal form. More than one for "X LLC dba Y". */
  full: string[];
  /** Shorter names it may also go by, the longest first: "Polaris" for "Polaris Industries". */
  shorter: string[];
}

/** Also gives how each name is written, for the answer. */
export function readCompany(raw: string): CompanyName & { shown: Map<string, string> } {
  const text = raw.normalize("NFC").replace(/[\u0000-\u001f"“”„«»]/g, " ").replace(/\s+/g, " ").trim();
  const full: string[] = [], shorter: string[] = [], shown = new Map<string, string>();
  const add = (to: string[], list: string[]) => {
    const written = list.join(" ").replace(/^[\s,.;:&+-]+|[\s,;:&+-]+$/g, "");
    for (const key of spellings(written)) {
      if (key.length < 2 || shown.has(key)) continue;
      shown.set(key, written);
      to.push(key);
    }
  };
  // One entry can list several companies: "Airwell of France; CNA of Wood Dale, Ill.; Danby of Ontario, Canada".
  const parts = text.split(";").flatMap((entry) => {
    const [first, ...others] = entry.split(OTHER_NAME).map(nameOnly);
    // After "dba" several brands can follow: "dba Yitahome, Uforic and ModFusion".
    return [first, ...others.flatMap((o) => (o.includes(",") ? [o, ...o.split(/,|\band\b/i)] : [o]))];
  }).filter((p) => bare(p));
  const short: string[][] = [];
  for (const part of parts) {
    let list = part.replace(/\b(\p{L}\.)\s+(?=\p{L}\.)/gu, "$1").replace(/\bsp\.?\s*z\s*\.?\s*o\.?\s*o\.?$/i, "").split(/\s+/).filter(Boolean);
    while (list.length > 1 && (LEADING.has(bare(list[0])) || isJoiner(list[0])) && list.slice(1).some((w) => !isLegal(w) && !isJoiner(w))) list = list.slice(1);
    const inside = list.findIndex((w, i) => i > 0 && isLegal(w) && !(list[i - 1] === "&" || isLegal(list[i - 1])));
    while (list.length > 1 && (isLegal(last(list)) || isJoiner(last(list)))) list = list.slice(0, -1);
    if (list.every((w) => isLegal(w) || bare(w) === "the")) continue;
    add(full, list);
    for (let rest = list; rest.length > 1 && (DESCRIPTIVE.has(bare(last(rest))) || isLegal(last(rest)) || isJoiner(last(rest)));) {
      rest = rest.slice(0, -1);
      if (!isJoiner(last(rest)) && !isLegal(last(rest)) && !HALF.has(bare(last(rest)))) short.push(rest);
    }
    // "Airwell of France", which can also be all of a name: "Creative Education of Canada"
    const of = list.findIndex((w, i) => i > 0 && /^of$/i.test(w) && /^\p{Lu}/u.test(list[i + 1] ?? ""));
    if (of > 0) short.push(list.slice(0, of));
    // What stands before a legal form is the legal name: "Robert Bosch GmbH Power Tools", "Example Motor Corporation, U.S.A."
    if (inside > 0 && inside < list.length) {
      if (CERTAIN.has(bare(list[inside]))) add(full, list.slice(0, inside));
      else short.push(list.slice(0, inside));
    }
    // "Example, New York, NY 10001"
    if (!isLegal(last(part.split(/\s+/))) && /,\s*(?:\p{Lu}{2}|\p{Lu}\p{Ll}+\.?)(?:\s+\d{5}(?:-\d{4})?)?$/u.test(part)) short.push(part.split(",")[0].split(/\s+/));
  }
  // "Recreational Equipment Inc. (REI)"
  for (const [, initials] of text.matchAll(/\((\p{Lu}[\p{Lu}&]{1,6})\)/gu)) {
    if (!DESCRIPTIVE.has(bare(initials)) && !isLegal(initials)) add(full, [initials]);
  }
  for (const list of short) add(shorter, list);
  return { full, shorter, shown };
}

/** The name in letters and digits only, with ä also written ae, as US records do either way. */
export function spellings(name: string): string[] {
  const german = name.normalize("NFC").toLowerCase().replace(/[äöüåø]/g, (c) => UMLAUTS[c]);
  return [...new Set([words(name).join(""), words(german).join("")])].filter(Boolean);
}

/** A text as plain words with a space on both sides of each, for `finder`. */
export const plainText = (text: string): string => ` ${words(text).join(" ")} `;

/** Finds a name as whole words in a plain text, whatever the spacing, and with or without a final s ("IKEA's"). */
export const finder = (name: string): RegExp => new RegExp(` ${[...name].join(" ?")}s? `);

/** The companies a title names: "X Recalls ...", "... Recalled by X Due to ...", and as shops "... Sold Exclusively at X". */
export function titleCompanies(title: string): { by: string[]; soldBy: string[] } {
  const by: string[] = [], soldBy: string[] = [];
  const add = (to: string[], text: string) => {
    for (const part of new Set([text, ...text.split(/\s*,\s*(?:and\s+)?/i)])) {
      const name = part.replace(/\s+(?:voluntarily|expands?|re-?announces?|announces?|issues?|also)\s*$/i, "").trim();
      if (name) to.push(name);
    }
  };
  const cpsc = /^(?:the\s+)?(?:u\.?s\.?\s+)?cpsc(?:\s*,\s*|\s+and\s+)(.+?)\s+(?:re-?)?(?:announces?|urges?|issues?|warns?|cites?|recalls?)\b/i.exec(title);
  const lead = cpsc ?? /^(.+?)\s+recalls?\b/i.exec(title);
  if (lead) add(by, lead[1]);
  for (const [, sold, name] of title.matchAll(/\b(by|(?:sold|available)(?:\s+(?:exclusively|only|online))*\s+(?:at|on|through|by))\s+(.+?)(?=\s+(?:due|because|for|after|with|following|to|in|and\s+sold|sold)\b|\s*[;(]|$)/gi)) {
    add(/^by$/i.test(sold) ? by : soldBy, name);
  }
  return { by, soldBy };
}
