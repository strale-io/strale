/**
 * Turning a name a caller types into phrases openFDA can find.
 *
 * openFDA matches quoted phrases against its own index: no similarity, no
 * alternative spellings, and HTTP 400 for any letter outside plain ASCII. A
 * name written another way than the FDA has it on file therefore gives a
 * convincing zero. Counts in the comments are from openFDA, 2026-12-23.
 */

/** Letters that do not come apart into a plain letter and an accent. */
const PLAIN: Record<string, string> = { ß: "ss", ẞ: "SS", æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", ø: "o", Ø: "O", ł: "l", Ł: "L", đ: "d", Đ: "D", ð: "d", Ð: "D", þ: "th", Þ: "Th", ı: "i", ħ: "h", Ħ: "H", ŧ: "t", Ŧ: "T", ŋ: "n", Ŋ: "N" };
/** The German and Nordic way of writing the same letters without accents. */
const EXPANDED: Record<string, string> = { ä: "ae", Ä: "Ae", ö: "oe", Ö: "Oe", ü: "ue", Ü: "Ue", ø: "oe", Ø: "Oe", å: "aa", Å: "Aa" };

const swap = (text: string, table: Record<string, string>) => [...text].map((c) => table[c] ?? c).join("");
// U+2044 is the bar in "½" once it has come apart into "1⁄2".
const fold = (text: string) => swap(text, PLAIN).normalize("NFKD").replace(/\p{M}/gu, "").replace(/\u2044/g, " ");
/** One plain character for each character, so a place in the result is the same place in the name. */
const flat = (text: string) => [...text].map((c) => fold(c)[0] ?? " ");

const unique = (values: string[]) => [...new Set(values)];

/** "and" and "&" are different phrases to openFDA: "Smith & Nephew" has 797 clearances and "Smith and Nephew" 25. */
function joinedBoth(text: string): string[] {
  const parts = text.split(/\s*&\s*|\s+and\s+/i);
  return parts.length === 1 ? [text] : [parts.join(" & "), parts.join(" and ")];
}

/**
 * Initials as the FDA's records write them. openFDA reads "B.Braun" as one word
 * and "B. Braun" as two, so neither finds the other (158 and 50 clearances);
 * the same goes for "C.R. Bard" (670), "C. R. Bard" (36) and "CR Bard".
 */
function initialsBoth(text: string): string[] {
  const words = text
    .replace(/(?<![\p{L}\p{N}'])(\p{L})\.(?=\p{L})/gu, "$1. ")
    .replace(/^\p{Lu}{2,3}(?= )/u, (w) => [...w].join(" "))
    .split(" ");
  const styles: string[][] = [[], [], [], []];
  for (let i = 0; i < words.length; i++) {
    const run: string[] = [];
    while (i < words.length && /^\p{L}\.?$/u.test(words[i])) run.push(words[i++].replace(".", ""));
    const next = i < words.length ? words[i] : "";
    const glue = run.length > 0 && /^(?!and$)[\p{L}\p{N}]/iu.test(next);
    styles[0].push(...run, next);
    styles[1].push(...(run.length > 1 ? [`${run.join(".")}.`] : run), next);
    styles[2].push(...(glue ? [`${run.join(".")}.${next}`] : run.length > 1 ? [`${run.join(".")}.`, next] : [...run, next]));
    styles[3].push(run.join(""), next);
  }
  return styles.map((s) => s.filter(Boolean).join(" "));
}

/**
 * The spellings to search for, joined with OR. openFDA answers any accented
 * letter with HTTP 400, and its records use both plain forms: Dräger is mostly
 * "Draeger", Mölnlycke is "Molnlycke". Searching for one would hide the other,
 * and the same is true of "&" and "and" and of initials.
 */
export function spellings(value: string): string[] {
  return unique([fold(value), fold(swap(value, EXPANDED))].flatMap(joinedBoth).flatMap(initialsBoth));
}

/** Curly and other apostrophes as the plain one: openFDA refuses them with HTTP 400. */
export const straight = (raw: unknown) =>
  (typeof raw === "string" ? raw : "").normalize("NFC").replace(/[\u2018\u2019\u02BC\u2032`\u00B4]/g, "'").replace(/\s+/g, " ").trim();

/** Letters, digits and spaces: openFDA's own index drops the rest, and quotes would end the phrase. */
export function cleanPhrase(raw: unknown, field: string): string {
  const text = straight(raw);
  if (text.length > 120) throw new Error(`'${field}' must be at most 120 characters.`);
  const cleaned = text.replace(/[^\p{L}\p{N}&'.\- ]/gu, " ").replace(/\s+/g, " ").trim();
  if (cleaned.replace(/[^\p{L}\p{N}]/gu, "").length < 2) {
    throw new Error(`'${field}' must have at least 2 letters or digits.`);
  }
  const refused = unique([...cleaned].filter((c) => /[^ -~]/.test(fold(c))));
  if (refused.length > 0) {
    throw new Error(
      `'${field}' must be written in plain Latin letters and digits, the way the FDA would have it on file: ` +
        `its search does not take ${refused.slice(0, 5).join(" ")}.`,
    );
  }
  return cleaned;
}

/**
 * Legal forms at the end of a name, as openFDA's registrants and applicants
 * write them (read from its own name counts, 2026-12-23), each with or without
 * its full stops and matched after accents are folded away ("S.à r.l.",
 * "A.Ş."). Forms joined together ("AG & Co. KGaA") come off one by one.
 */
export const LEGAL_FORMS = [
  "incorporated", "inc", "corporation", "corp", "company", "co", "cie",
  String.raw`(?:\(?(?:private|public|proprietary|pvt|pte|pty)\b[.) ]*)?(?:limited|ltd)`, "pvt", "pte", "pty",
  "limited liability (?:company|partnership)", "limited partnership", "public (?:limited )?company(?: limited)?",
  String.raw`l\.?l\.?c`, String.raw`l\.?l?\.?p`, String.raw`p\.?l\.?c`, String.raw`p\.c`, "pbc", "ulc",
  String.raw`(?:gesellschaft )?m\.?b\.?h`, "gmbh", "gesmbh", String.raw`ges\. ?m\. ?b\. ?h`, "aktiengesellschaft",
  "ag", "kg", "kgaa", "ohg", "ug", String.raw`e\.k`, "se",
  String.raw`s\.? ?a`, "s/a", String.raw`s\.?a\.?s\.?u?`, String.raw`s\.? ?a\.? ?r\.? ?l`, "eurl", "eireli",
  String.raw`n\.? ?v\.? ?[/-] ?s\.? ?a`, String.raw`s\.? ?a\.? ?[/-] ?n\.? ?v`,
  String.raw`s\.?c\.?[as]`, String.raw`s\.?n\.?c`, String.raw`s\.?p\.?a`, String.raw`s\.?r\.?l\.?s?`, String.raw`s\.?l\.?u?`,
  String.raw`s\.? ?(?:a\.?(?: ?p\.? ?i\.?| ?b\.?)?|de ?r\.? ?l\.?) ?de ?c\.? ?v`,
  String.raw`s\.?a\.?c`, "og", "uc", "ltda", "(?:unipessoal,? )?lda",
  String.raw`b\.? ?v`, String.raw`n\.? ?v`, "bvba", "naamloze vennootschap", "besloten vennootschap",
  "ab", "publ", "aktiebolag(?:et)?", String.raw`a[/. ]?s`, "aktieselskab(?:et)?", "anpartsselskab", "aksjeselskap", "aps", "asa", "oyj?", "osakeyhtio",
  String.raw`e?hf`,
  String.raw`k\.? ?k`, String.raw`g\.k`, "kabushiki kaisha", String.raw`sdn\.? ?bhd`, "bhd",
  String.raw`d\.?o\.?o`, String.raw`sp\.? ?z\.? ?o\.? ?o`, String.raw`sp\.? ?k`, "kft", "zrt", "nyrt",
  String.raw`(?:spol\.? ?)?s\.? ?r\.? ?o`, "jsc", "eood", "ood", "ou", "uab", "sia",
  "sti", "(?:limited|anonim) sirketi",
];
const LEGAL_FORM = new RegExp(String.raw`[\s,.(&+]+(?:${LEGAL_FORMS.join("|")})[\s.,)]*$`, "i");
/** What is left hanging once a form is gone: "Beispiel GmbH &", "Becton Dickinson and". */
const DANGLING = /(?:[\s,.(&+-]|\s(?:and|und|et))+$/i;
/** A place or plant after the legal form: "Carl Zeiss Meditec AG (Jena)". */
const BRACKETED = /\s*\([^()]*\)[\s.,]*$/;
/** Whether the text ends in one of the legal forms, with a name before it. */
export const endsInLegalForm = (text: string): boolean => LEGAL_FORM.test(flat(text).join(""));
/** Words for a parent company. The FDA's records are often under the name without them. */
const GROUP_WORD = /[\s,(]+(?:holdings?|group|groupe|gruppe|gruppo|grupo)[\s.,)]*$/i;

/**
 * Words that name no company by themselves. A legal form stays with a name made
 * only of these, and none of them is suggested as something to search for.
 */
const GENERIC = new Set(
  ("the and of for a medical med medicals health healthcare care device devices surgical dental bio biomedical pharma laboratory laboratories lab labs " +
    "products product group holding holdings international global america american usa us systems system technology technologies " +
    "instrument instruments diagnostics diagnostic life general national solutions scientific industries").split(" "),
);
/** Too common, or the leading form of a name ("Koninklijke Philips"), to suggest alone. */
const NOT_TELLING = new Set(
  ("associates association partners services service enterprises enterprise manufacturing research innovation innovations innovative therapeutics biotech " +
    "biotechnology science sciences equipment supply supplies electronics optical limited liability public private company corporation incorporated united " +
    "states north south east west northern southern eastern western european europe advanced precision first new royal koninklijke koninklijk kabushiki " +
    "kaisha nihon societe anonyme laboratoires laboratoire laboratorios laboratorio industria industrias gebruder gesellschaft medizintechnik center centre " +
    "institute institut university hospital clinical surgery electric electronic electronique hearing business marketing development division logistics chain " +
    "sterilization instrumentation instrumente instrumentos diagnostica productos components imaging vascular spine spinal orthopedic orthopaedic orthopedics " +
    "orthopaedics orthodontics orthodontic pharmaceutical pharmaceuticals chemical chemicals applied micro binding block choice premier unique power design " +
    "designs information worldwide automation structure homecare pacific atlantic jersey washington pennsylvania california texas florida boston china india japan germany france canada shanghai shenzhen beijing suzhou guangzhou ningbo hangzhou " +
    "zhejiang jiangsu hubei shandong guangdong").split(" "),
);
const wordsOf = (text: string) => text.split(/[^\p{L}\p{N}'-]+/u).filter((w) => /[\p{L}\p{N}]/u.test(w));
const generic = (word: string) => GENERIC.has(fold(word).toLowerCase());

/** Whether what is left still names a company: not one letter, only everyday words, or another legal form. */
function stillAName(rest: string): boolean {
  const words = wordsOf(rest);
  if (words.join("").length < 2) return false;
  return !words.every(generic) && !(words.length === 1 && LEGAL_FORM.test(` ${flat(rest).join("")}`));
}

/** Cuts what the pattern matches off the end, reading the name without its accents. */
function cut(name: string, ending: RegExp): string {
  const plain = flat(name).join("");
  if (!ending.test(plain)) return name;
  return [...name].slice(0, plain.replace(ending, "").length).join("").replace(DANGLING, "").trim();
}

/**
 * "Dexcom, Inc." → "Dexcom". The search is for a phrase, so a legal form the
 * FDA wrote differently ("Radiometer A/S", on file as "Radiometer Medical
 * ApS") would hide every match. Runs on the name as the caller wrote it, before
 * punctuation is dropped, or "A/S" would be two loose letters.
 */
export function companyPhrase(company: string): string {
  let out = company;
  for (let i = 0; i < 8; i++) {
    let next = cut(out, LEGAL_FORM);
    if (next === out && LEGAL_FORM.test(flat(cut(out, BRACKETED)).join(""))) next = cut(out, BRACKETED);
    if (next === out || !stillAName(next)) break;
    out = next;
  }
  return out;
}

/**
 * The phrases to search a company by: its name without the legal form, and for
 * a parent company also without "Holding" or "Group", since the records are
 * often the operating company's. A name of only everyday words keeps its form,
 * which is then searched both ways ("Corp", "Corporation").
 */
export function companyPhrases(company: string): string[] {
  const full = companyPhrase(company);
  let root = full;
  for (let i = 0; i < 4; i++) {
    const next = companyPhrase(cut(root, GROUP_WORD));
    if (next === root || !stillAName(next)) break;
    root = next;
  }
  // An ending that stays is part of the phrase, so both ways of writing it count:
  // "Diagnostic Products Corp" has 321 clearances, "... Corporation" 3.
  const swapped = LEGAL_FORM.test(` ${flat(full).join("")}`) ? otherLength(full) : full;
  return unique([full, swapped, root]);
}

/** Whether the text is a legal form and nothing else ("Inc.", "GmbH & Co. KG"): it names no company. */
export function onlyLegalForm(text: string): boolean {
  let rest = ` ${flat(text).join("")}`;
  for (let i = 0; i < 8 && LEGAL_FORM.test(rest); i++) rest = rest.replace(LEGAL_FORM, "").replace(DANGLING, "");
  return rest.trim() === "";
}

/**
 * Whether a shortened name still tells one firm from others: not only everyday words, and as one word not a
 * common part of names ("Limited", "United"). Two everyday words do with their legal form ("Diagnostic Products Corp"), one does not ("Medical Inc.").
 */
export function tellsAFirm(name: string, everyday: ReadonlySet<string>): boolean {
  const all = wordsOf(name).map((w) => fold(w).toLowerCase());
  const words = all.filter((w) => !LEGAL_FORM.test(` ${w}`));
  const common = (w: string) => generic(w) || everyday.has(w) || (words.length === 1 && NOT_TELLING.has(w));
  return stillAName(name) && (!words.every(common) || (words.length > 1 && words.length < all.length));
}

/** Short and long ways of writing the same ending. */
const PAIRS = [["corp", "corporation"], ["inc", "incorporated"], ["ltd", "limited"], ["co", "company"]];
function otherLength(name: string): string {
  const last = /([a-z]+)[\s.,)]*$/i.exec(name);
  const pair = last && PAIRS.find((p) => p.includes(last[1].toLowerCase()));
  if (!last || !pair) return name;
  const other = pair[0] === last[1].toLowerCase() ? pair[1] : pair[0];
  return name.slice(0, last.index) + other[0].toUpperCase() + other.slice(1);
}

/** One telling word of a longer name, to suggest after an empty search: "Karl Storz" → "Storz". */
export function shorterName(phrase: string): string | null {
  const words = wordsOf(phrase);
  if (words.length < 2) return null;
  return words.find((w) => w.replace(/[^\p{L}]/gu, "").length > 4 && !generic(w) && !NOT_TELLING.has(fold(w).toLowerCase())) ?? null;
}
