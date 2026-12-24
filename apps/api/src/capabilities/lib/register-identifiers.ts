import { TAX_FORMATS } from "../../lib/tax-id-formats.js";
import { LEGAL_FORMS } from "./screening-input.js";

/**
 * The company name in a text that can hold a register or tax number.
 *
 * Several register tools take "company name or number" in one field. When such
 * a register gives no name, a bundle must not screen a number as if it were a
 * name (lib/solution-executor.ts): a list finds nothing for a number, and that
 * reads as clean. So a text with a number in it fails closed. What is left
 * without the number is a name only when it has a legal form with a real word
 * before it ("Novartis AG"); anything else ("Unique Entity Number", "AG Hagen",
 * "Ireland") is not screened, and the answer says so. No list of labels or
 * courts has to be complete for that.
 *
 * A number that nothing marks as one, directly before the words of a name, may
 * be a part of it: "11880 Solutions AG" is checked whole, also when
 * a register number stands elsewhere in the text. Without its number it would be
 * another company's name.
 *
 * A text without a register number, and without five digits in a row, is the
 * name as it stands: "1&1", "Studio 54". The one exception: what the register
 * itself takes as an identifier is never a name (OWN_FORMATS).
 */

/** German register numbers: the id openregister.de gives a company, and the plain number. */
export const DE_COMPANY_ID_RE = /^DE-(HRB|HRA|GnR|PR|VR|GsR)-[A-Z0-9]+-\d+$/i;
export const DE_REGISTER_NUMBER_RE = /^(HRB|HRA|GnR|PR|VR|GsR)\s*\d+$/i;

// CIF/NIF canonical: 1 letter + 7 digits + 1 check char (letter or digit).
const ES_NIF_RE = /^[A-Z]\d{7}[A-Z0-9]$/;

export function normaliseEsIdentifier(raw: string): string | null {
  const cleaned = raw.replace(/[\s.-]/g, "").toUpperCase();
  const stripped = cleaned.startsWith("ES") ? cleaned.slice(2) : cleaned;
  return ES_NIF_RE.test(stripped) ? stripped : null;
}

/** Austrian Firmenbuchnummer: up to 6 digits plus a check letter. */
export function normaliseFnr(raw: string): { fnr: string; formatted: string } | null {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/^fn\s*/, "")
    .replace(/[\s.-]/g, "");
  const m = cleaned.match(/^(\d{1,6})([a-z])$/);
  if (!m) return null;
  const digits = m[1];
  // The registry accepts both padded and unpadded; send zero-padded (the
  // form the search endpoint itself returns, e.g. "093363z").
  return {
    fnr: `${digits.padStart(6, "0")}${m[2]}`,
    formatted: `FN ${String(Number(digits))} ${m[2]}`,
  };
}

/** A longer text with a digit in it is no name with a number beside it. */
const MAX_LENGTH = 200;

/** Without the characters that nobody sees: control and format characters, and the other invisible ones. */
const visible = (typed: string) =>
  typed.replace(/\s+/g, " ").replace(/[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}]/gu, "").trim();

/** One spelling for lines, dashes, quotes, full-width characters, "N°" and a comma inside a number or before a legal form. */
const tidy = (typed: string) => visible(typed.replace(/[\r\n]+/g, "; ")).normalize("NFKC").replace(/[\u2010-\u2015\u2212]/g, "-")
  .replace(/["\u201C-\u201F\u00AB\u00BB]|(?<![\p{L}\d])['\u2018\u2019\u201A\u2039]|['\u2018\u2019\u203A](?![\p{L}\d])/gu, " ")
  .replace(/(?<!\p{L})N\s?°/giu, "No ").replace(/(\d),(?=\d)/g, "$1.")
  .replace(/,\s*(?=([\p{L}.]+)(?![\p{L}\d])(\s*(?:$|[,;(]))?)/gu, (comma, next: string, alone?: string) => (belongsToName(bare(next), alone !== undefined) ? " " : comma))
  .replace(/\s+/g, " ").trim();
/** "Example Foods, Inc." and "Banco Ejemplo, S.A., CIF ..." are one name; "HRB 6684, AG Hagen" is a number and a court. */
const belongsToName = (form: string, alone: boolean) => ONLY_A_FORM.has(form) || (FORMS.has(form) && (alone || form.includes(".")));
/** A word without the punctuation around it. */
const bare = (word: string) => word.replace(/^[^\p{L}\p{N}&]+|[^\p{L}\p{N}&]+$/gu, "");

// ─── Numbers ────────────────────────────────────────────────────────────────

const NOT_IN_A_WORD = String.raw`(?<![\p{L}\p{N}])`;
const NUMBER_SIGN = String.raw`[\s.:#/_-]*(?:(?:number|nummer|num|nr|no|is)(?!\p{L}))?[\s.:#/_-]*`;
const GROUPED_DIGITS = String.raw`(?:\d{1,3}(?:[.\s']\d{3})+(?!\d)|\d+)`;
/** "HRB 6684 B", "HR B 6.684", "HRB-Nr. 6684". */
const DE_NUMBER = String.raw`${NOT_IN_A_WORD}(?<kind>H\.?\s?R\.?[\s-]?[AB]\.?|G[ns]R(?=[^\p{L}]*\d+\s*(?:$|[,;:(/|])))${NUMBER_SIGN}(?<digits>${GROUPED_DIGITS})`;
/** What can follow a number: "93363 z", "197200078 R", "847871746 RC 0001". */
const TAIL = String.raw`(?:\s(?:R[A-Z]|TQ)\s?\d{4}(?![\p{L}\p{N}])|(?<letter>\s?[A-Za-z])(?![\p{L}\p{N}.&'-]))?`;

/** Numbers that a label or their form gives away, also with fewer than five digits. */
const KNOWN_NUMBERS: readonly RegExp[] = [
  DE_NUMBER,
  String.raw`${NOT_IN_A_WORD}FN(?:[\s.:-]*Nr(?!\p{L}))?[\s.:-]*\d{1,6}(?=[\s-]?[a-z](?![\p{L}\p{N}.&'-]))`,
  String.raw`${NOT_IN_A_WORD}[A-Z]\d{2}\s?[A-Z]{2}\s?\d{4}(?=\s?[A-Z](?![\p{L}\p{N}]))`, // Singapore UEN "T09LL0001B"
  // "CRO 3049", "Company No. 5", "Companies House 123"
  String.raw`${NOT_IN_A_WORD}(?:C\.?R\.?O|CIK|UEN|IRS\s+EIN|companies\s+house|(?:company|corporation|corp|co|file|entity|registration|registered|registry|incorporation|reg)[\s.-]+` +
    String.raw`(?:reg(?:istration)?[\s.-]+)?(?:number|num|no|nr|id))(?!\p{L})${NUMBER_SIGN}(?:[A-Z]{1,3}[\s-]?)?\d+(?![\p{L}\p{N}])`,
  String.raw`${NOT_IN_A_WORD}UEI[\s.:#-]*[A-Z\d]{12}(?![\p{L}\p{N}])`,
].map((source) => new RegExp(source + TAIL, "giu"));
/** With a court or a register named in the text, any number is one: "VR 201 Amtsgericht Ulm". */
const REGISTER_WORD_RE = /gericht|regist|firmenbuch|(?<!\p{L})HR\s+\p{L}+\s+[AB]\s/iu;
const ANY_NUMBER_RE = new RegExp(String.raw`${NOT_IN_A_WORD}(?:[A-Z]{1,3}[\s-]?)?\d+(?!\p{N}|\p{L}{2})${TAIL}`, "giu");
/** Digits in groups ("94 2404110"), and one word with its digits ("CHE-105.909.036"). Five digits make either a number. */
const WORD = String.raw`[\p{L}\p{N}][\p{L}\p{N}.\-/_'+]*`;
const DIGIT_RUN_RE = new RegExp(String.raw`(?:(?<=^|\s)(?<prefix>[A-Z]{2})\s)?(?:(?<![\p{L}\p{N}.\-/_'+])\p{N}[\p{N}.\-/']*(?:\s\p{N}[\p{N}.\-/']*)+(?!\p{L})|${WORD})${TAIL}`, "gu");
const digitsIn = (text: string) => text.match(/\p{N}/gu)?.length ?? 0;

/** Legal Entity Identifier: 18 characters and two check digits (ISO 7064, mod 97-10). */
const isLei = (word: string) => /^[A-Z0-9]{18}\d{2}$/.test(word) &&
  BigInt([...word].map((char) => parseInt(char, 36)).join("")) % 97n === 1n;

/** A text without the characters that people put between digits. */
const compact = (text: string) => text.replace(/[\s.-]/g, "");
/**
 * What a register takes as an identifier, however short, is never a name for
 * the bundle that asked that register. register-identifiers.test.ts holds each
 * of these against the rule in the tool itself.
 */
const OWN_FORMATS: Record<string, (text: string) => boolean> = {
  // "VR 201", and "VR 201 Köln" with the town of the court. A legal form after it makes it a name: "VR 2000 Media GmbH".
  "german-company-data": (text) => {
    const beside = /^(?:HR[AB]|[VP]R|G[ns]R)[\s.:-]*(?:Nr\.?\s*)?\d+(?!\p{L}{2})(.*)$/iu.exec(text)?.[1];
    return beside !== undefined && !beside.split(" ").some(isLegalForm);
  },
  "austrian-company-data": (text) => normaliseFnr(text) !== null || /^FN(?:[\s-]*Nr\b\.?)?\s*\d{1,6}$/i.test(text),
  "irish-company-data": (text) => /^\d{3,}$/.test(compact(text)),
  "us-company-data": (text) => /^\d{1,10}$/.test(compact(text)),
  "canadian-company-data": (text) => /^\d{1,9}$/.test(compact(text)),
};

/** Latin and Cyrillic letters in one word: "HRB" typed with a Cyrillic "В" is still a register number. */
const MIXED_LETTERS_RE = /\p{Script=Latin}\p{Script=Cyrillic}|\p{Script=Cyrillic}\p{Script=Latin}/u;

/** Marks where a number stood. */
const GAP = "\u00A6";

/**
 * True when the last digits of a number may start the name after it, and the
 * text has another number: "HRB 12345 11880 Solutions AG", "EIN 12-3456789 360
 * Services LLC". What follows is then not the whole name.
 */
function mayStartName(number: string, before: string, after: string): boolean {
  const words = after.split(/\s+/);
  const nextNumber = words.findIndex((word) => digitsIn(word) >= 5);
  const next = piecesOf(words.slice(0, nextNumber < 0 ? undefined : nextNumber).join(" "))[0];
  if (!/^\s+[\p{L}&]/u.test(after) || nameInPiece(next ?? "") === null) return false;
  const groups = number.trim().split(/\s+/).filter((word) => /\d/.test(word));
  // "11880", "100000er", "9123-4567", but not a tax number: "12-3456789", "DE811123456".
  if (!/^\d[\d.'/-]*(?:\p{Ll}{2,})?$/u.test(groups.at(-1)!) || /^\d\d-\d{7}$/.test(groups.at(-1)!)) return false;
  // "103 867 266" is one number; "12 360" can be two.
  if (groups.length > 1) return !(groups.length > 2 && /^\d{1,3}(?: \d{3})+$/.test(groups.join(" ")));
  // "HRB 12345" and "DE 143454214": a label or a country is part of the number.
  if (!/^\d/.test(number.trim())) return false;
  const others = `${before} ${after}`;
  return !isLabel(before.trim().split(/\s+/).at(-1)!) && (others.includes(GAP) || others.split(/\s+/).some((word) => digitsIn(word) >= 5));
}

/**
 * The text with a mark in place of every number. Null when a letter could belong to the number or to a name: "HRB 12345 B Braun SE".
 * `plain` holds the number when there is one, and it is of digits only.
 * `inName` is true when the last of several numbers may be part of the name.
 */
function withoutNumbers(text: string): { rest: string | null; plain?: string; inName: boolean } {
  let unclear = false;
  let inName = false;
  const numbers: string[] = [];
  const cut = (match: string, ...args: unknown[]) => {
    const { letter, prefix } = args.at(-1) as { letter?: string; prefix?: string };
    const [offset, whole] = args.slice(-3) as [number, string];
    const [before, after] = [whole.slice(0, offset), whole.slice(offset + match.length)];
    if (letter && /^\s+[\p{L}\p{N}]/u.test(after)) unclear = true;
    // "Volvo AB SE 556703748501": the country belongs to the tax number.
    const isTaxPrefix = prefix && TAX_FORMATS[prefix]?.pattern.test(match.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase());
    const number = prefix && !isTaxPrefix ? match.slice(prefix.length).trim() : match;
    numbers.push(number);
    if (mayStartName(number, before, after)) inName = true;
    return `${prefix && !isTaxPrefix ? prefix : ""} ${GAP} `;
  };
  let rest = KNOWN_NUMBERS.reduce((left, number) => left.replace(number, cut), text);
  rest = rest.replace(DIGIT_RUN_RE, (match, ...args) =>
    digitsIn(match) >= 5 || isLei(match) ? cut(match, ...args) : match);
  if (REGISTER_WORD_RE.test(text)) rest = rest.replace(ANY_NUMBER_RE, cut);
  // "2000 2001 Fund LP" is a name; "1234567 90210 Holdings LLC" is a name beside a number.
  const isTwoNumbers = inName && / /.test(numbers[0]!) && numbers[0]!.split(" ").some((group) => digitsIn(group) >= 5);
  const plain = numbers.length === 1 && !isTwoNumbers && /^[\p{N}\s.\-/']+$|^(?:19|20)\d\d-[A-Z]{1,3}\d{0,3}$/u.test(numbers[0]!) ? numbers[0] : undefined;
  return { rest: unclear ? null : rest, plain, inName };
}

// ─── Names ──────────────────────────────────────────────────────────────────

/** Forms the screening tools do not need to know, because a name with them is screened as a person too. */
const MORE_LEGAL_FORMS = ["KGaA", "gGmbH", "mbH", "UG", "OHG", "eG", "e.V", "e.K", "Aktiengesellschaft", "Incorporated", "Company",
  "S.L", "SL", "S.L.U", "SLU", "S.A.U", "SAU", "Ltée", "Limitée", "Sàrl", "Sagl", "LP", "DAC", "CLG", "Aktiebolag"];
const FORMS: ReadonlySet<string> = new Set([...LEGAL_FORMS, ...MORE_LEGAL_FORMS]);
/** Short forms that are no word, no court and no country code. */
const ONLY_A_FORM: ReadonlySet<string> = new Set(["Ltd", "LTD", "LLC", "LLP", "Inc", "PLC", "Plc", "plc", "ApS", "Oyj", "OYJ", "JSC", "OOO"]);
/** The forms that no spelling makes an ordinary word or a country code: "gmbh", "INC". */
const FORMS_IN_ANY_CASE: ReadonlySet<string> = new Set([...FORMS].filter((form) => form.length >= 4 || ONLY_A_FORM.has(form)).map((form) => form.toLowerCase()));
const isLegalForm = (word: string) => FORMS.has(bare(word)) || FORMS_IN_ANY_CASE.has(bare(word).toLowerCase());

/** Words that say what a number is. Before a legal form they make it unclear where a name begins, so there is none. */
const LABEL_RE = new RegExp(String.raw`^(?:\p{L}*(?:gericht|regist|firmenbuch|court|nummer|number|num[eé]ro|número|ident)\p{L}*|nr|no|num|id|\p{L}+-(?:id|nr)|org\p{L}*nr)$`, "iu");
const SHORT_LABEL_RE = /^(?:UEN|CRO|CIK|F?EIN|TIN|BN|UID|UST|MWST|VAT|GST|HST|TVA|IVA|CIF|NIF|LEI|HR|RCS|KRS|NIP|CVR|KVK|ABN|ACN|SIREN|SIRET)$/;
const isLabel = (word: string) => LABEL_RE.test(bare(word)) || bare(word).split(/[-/.]/).some((part) => SHORT_LABEL_RE.test(part));
/** Words that name no company by themselves: "a Delaware corporation", "Swiss AG". */
const FILLER_RE = new RegExp("^(?:" +
  'the|an?|and|und|of|in|at|beim|im|für|for|de|del|der|des|firma|fa|company|co|business|corporate|trade|tax|commercial|legal|entity|federal|provincial|state|sociedad|empresa|société|' +
  'private|public|limited|foreign|domestic|liability|exempt|shares|by|designated|activity|profit|non-?profit|not-for-profit|stock|general|listed|local|active|status|type|name|sole|statutory|holding|' +
  'registered|incorporated|numbered|date|parent|customer|supplier|client|vendor|our|your|my|this|phone|irs|sec|edgar|ticker|employer|identification|taxpayer|umsatzsteuer|steuer|sitz|rechtsform|bezirk|zuständig\\p{L}*|' +
  'eingetragen\\p{L}*|kleine|offene|handelsgesellschaft|kommanditgesellschaft|kapitalgesellschaft|aktiengesellschaft|gesellschaft|einzelfirma|kaufmann|kauffrau|verein|limitada|an[oó]nima|forma|jur[ií]dica|corporations?|trust|' +
  'unlimited|guarantee|professional|dissolved|inactive|societas|europaea|unternehmergesellschaft|mit|beschränkter|haftung|responsabilidad|anonyme|' +
  'german|austrian|irish|spanish|swiss|canadian|american|singapore|deutsche|österreichische|schweizer(?:ische)?|us' + ")$", "iu");

/** Every country's name in the languages customers write in, and the parts of Canada and the United States, which register companies themselves. */
const US_STATES = "alabama,alaska,arizona,arkansas,california,colorado,connecticut,delaware,florida,georgia,hawaii,idaho,illinois,indiana,iowa,kansas,kentucky," +
  "louisiana,maine,maryland,massachusetts,michigan,minnesota,mississippi,missouri,montana,nebraska,nevada,new hampshire,new jersey,new mexico,new york,north carolina," +
  "north dakota,ohio,oklahoma,oregon,pennsylvania,rhode island,south carolina,south dakota,tennessee,texas,utah,vermont,virginia,washington,west virginia,wisconsin,wyoming";
const PLACES: ReadonlySet<string> = new Set(["uk", "usa", "england", "scotland", "wales", "northern ireland",
  "alberta", "british columbia", "bc", "b.c", "manitoba", "new brunswick", "newfoundland", "newfoundland and labrador", "newfoundland & labrador", "nova scotia",
  "northwest territories", "n.w.t", "nunavut", "ontario", "prince edward island", "p.e.i", "quebec", "québec", "saskatchewan", "yukon", ...US_STATES.split(","),
  ...["en", "de", "fr", "es", "it"].flatMap((language) => {
    const names = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
    const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
    return letters.flatMap((a) => letters.flatMap((b) => names.of(a + b)?.toLowerCase() ?? []));
  })]);
const isPlace = (words: string[]) => PLACES.has(words.map(bare).join(" ").toLowerCase());
const isRealWord = (word: string) => /[\p{L}&]/u.test(bare(word)) && (bare(word).length >= 2 || /\p{Lo}/u.test(word)) && !FILLER_RE.test(bare(word)) &&
  !PLACEHOLDER_RE.test(bare(word)) && !isPlace([word]);

/** The company name in one piece of a text beside a number: up to its last legal form, with a real word before that. */
function nameInPiece(piece: string): string | null {
  const words = piece.trim().split(/\s+/).filter((word) => /[\p{L}\p{N}&]/u.test(word));
  if (/^(?:Firma|Fa)$/i.test(bare(words[0] ?? ""))) words.shift();
  for (let at = words.length - 1; at > 0; at--) {
    if (!isLegalForm(words[at]!)) continue;
    const next = words[at + 1];
    const form = bare(words[at]!);
    // "Acme Ltd Co. Reg. No." and "Ontario Corporation Number": part of a label.
    if (next !== undefined && (form === "Co" || (/^corp/i.test(form) && isLabel(next)))) continue;
    // A court is an "AG" too: "München AG Siegburg".
    if (form === "AG" && next !== undefined && !isLabel(next) && !isPlace([next])) return null;
    const before = words.slice(0, at);
    // "AG Hagen" is a court, and "Tax Number Ltd" is no company.
    if (isLegalForm(before[0]!) || before.some(isLabel) || isPlace(before) || !before.some(isRealWord)) return null;
    return words.slice(0, at + 1).join(" ");
  }
  return null;
}

/** True when a legal form follows the name in the same part of the text: "Example GmbH & Co. Objekt 12345 KG" is not "Example GmbH". */
function formFollows(rest: string, name: string): boolean {
  return (rest.match(PART_RE) ?? []).some((part) => {
    const words = part.split(/\s+/).filter((word) => /[\p{L}\p{N}&]/u.test(word));
    const at = words.join(" ").indexOf(name);
    return at >= 0 && words.join(" ").slice(at + name.length).split(" ").some(isLegalForm);
  });
}

/** The pieces of a text: a name does not go on after a comma, a bracket or a number. */
const piecesOf = (text: string) => text.split(new RegExp(String.raw`[,;:|()[\]{}<>\u2022\u00B7*\x60=${GAP}]|(?:^|\s)[-/+]+(?=\s|$)`, "u"))
  .map((piece) => piece.trim()).filter((piece) => /[\p{L}\p{N}]/u.test(piece));

/** Words that make a name of what stands beside them, as a legal form does. */
const ENTITY_WORD_RE = /^(?:trust|fund|fonds|holdings?|group|gruppe|partners|foundation|stiftung|association|ventures)$/iu;
/** "2006-12", "2019/2020", "2007-HE1": the year and series of a fund or trust. */
const SERIES_RE = /^(?:19|20)\d\d\s?[-/]\s?(?:\d{1,4}|[A-Z]{1,3}\d{0,3})$/;

/**
 * True when a number that nothing marks as one may be a part of the name:
 * directly before the words of the name ("11880 Solutions AG", "1234567 Canada
 * Inc.") or inside it ("Studio 54321 GmbH"). A name that is complete without
 * the number ("Example Ltd 249885") does not need it, unless it is a series.
 */
function isPartOfName(rest: string, number: string): boolean {
  const [before, after] = rest.split(GAP).map((side) => side.trim().split(/\s+/).filter(Boolean)) as [string[], string[]];
  if ([...before, ...after].some(isLabel) || /[,;:|]$/.test(before.at(-1) ?? "") || /^[,;:|)\]/-]/.test(after[0] ?? "")) return false;
  // "CHE 103867266 Novartis AG": a tax number with its letters apart is marked as one.
  const withLetters = compact(`${before.at(-1) ?? ""}${number}`).toUpperCase();
  if (/^CHE\d{9}$/.test(withLetters) || TAX_FORMATS[withLetters.slice(0, 2)]?.pattern.test(withLetters)) return false;
  const marks = (word: string) => isLegalForm(word) || ENTITY_WORD_RE.test(bare(word));
  if (SERIES_RE.test(number) && before.some(marks) && before.some((word) => !isLegalForm(word) && isRealWord(word))) return true;
  if (before.some(isLegalForm)) return false;
  const end = after.findIndex(marks);
  if (end < 0) return false;
  if (before.length > 0) return before.some(isRealWord);
  const between = after.slice(0, end);
  return isPlace(between) || between.some(isRealWord) || (ENTITY_WORD_RE.test(bare(after[end]!)) && after.slice(end + 1).some(isLegalForm));
}

/** The parts of a text between commas, brackets and the like. "401(k)" is one word. */
const PART_RE = /(?:[^,;|()[\]]|(?<=[\p{L}\p{N}])\([^()]*\))+/gu;

/**
 * The one name in the text that has a number of its own, with that number:
 * "11880 Solutions AG" in "11880 Solutions AG, HRB 79150 Köln". The text itself
 * when no other number stands in it, null when there is a second name, and
 * undefined when no name has a number.
 */
function nameWithNumber(text: string): string | null | undefined {
  const keepsNumber = (part: string) => {
    const { rest, plain } = withoutNumbers(part);
    return rest !== null && plain !== undefined && isPartOfName(rest, plain);
  };
  const found: string[] = [];
  const others: string[] = [];
  for (const part of (text.match(PART_RE) ?? []).map((piece) => piece.trim()).filter(Boolean)) {
    const words = part.split(" ");
    const end = words.map(isLegalForm).lastIndexOf(true) + 1;
    const [upToForm, after] = [words.slice(0, end).join(" "), words.slice(end).join(" ")];
    if (keepsNumber(part)) found.push(part);
    else if (keepsNumber(upToForm)) { found.push(upToForm); others.push(after); }
    else others.push(part);
  }
  // "249885 Example Ltd (CRO)": the label is the label of that number.
  if (found.length === 0 || others.some((part) => !/\p{N}/u.test(part) && part.split(" ").some(isLabel))) return undefined;
  if (found.length > 1 || others.some((part) => piecesOf(withoutNumbers(part).rest ?? "").some((piece) => nameInPiece(piece) !== null))) return null;
  return others.some((part) => /\p{N}/u.test(part)) ? found[0]! : text;
}

/**
 * The name to screen in a text that was sent as a "name or number".
 *
 * @param register slug of the tool the text was sent to
 * @returns the name, or null when there is a number and no clear name beside
 * it; `cut` when a number was left out of the text
 */
export function nameInText(register: string, typed: string): { name: string | null; cut: boolean } {
  const whole = visible(typed);
  if (!/\p{N}/u.test(whole)) return { name: whole, cut: false };
  if (whole.length > MAX_LENGTH) return { name: null, cut: false };
  const text = tidy(typed);
  if (OWN_FORMATS[register]?.(text) || MIXED_LETTERS_RE.test(text)) return { name: null, cut: false };
  const { rest, inName } = withoutNumbers(text);
  if (rest !== null && !rest.includes(GAP)) return { name: whole, cut: false };
  const numbered = nameWithNumber(text);
  if (numbered !== undefined) return numbered === text ? { name: whole, cut: false } : { name: numbered, cut: numbered !== null };
  const names = new Set(piecesOf(rest ?? "").flatMap((piece) => nameInPiece(piece) ?? []));
  const [name] = names;
  return name !== undefined && names.size === 1 && !inName && !formFollows(rest!, name) ? { name, cut: true } : { name: null, cut: false };
}

/**
 * A German register number with something beside it, for the German register
 * itself: there the number has to agree with the company that the name finds,
 * so a name without a legal form will do.
 */
export function germanNumberIn(typed: string): { kind: string; digits: string; name: string } | null {
  if (typed.length > MAX_LENGTH) return null;
  const text = tidy(typed);
  const groups = new RegExp(DE_NUMBER, "iu").exec(text)?.groups;
  const { name } = nameInText("german-company-data", typed);
  const pieces = piecesOf(withoutNumbers(text).rest ?? "").filter((piece) => !piece.split(" ").some((word) => isLabel(word)));
  const beside = name ?? (pieces.length === 1 && isRealWord(pieces[0]!) && !isLegalForm(pieces[0]!.split(" ")[0]!) ? pieces[0]! : null);
  return groups && beside !== null
    ? { kind: groups.kind!.replace(/[^\p{L}]/gu, "").toUpperCase(), digits: groups.digits!.replace(/\D/g, ""), name: beside }
    : null;
}

/** What people and programs put into a name field when they have no name. None of these is a registered name, which has a legal form. */
const PLACEHOLDER_RE = new RegExp(String.raw`^(?:n\s?[/.]?\s?a|t\s?[/.]?\s?b\s?[/.]?\s?[adc]|k\.?\s?a|s\s?/\s?n|keine(?: angabe)?|undefined|null|none|nil|nan|not a (?:number|name)|` +
  String.raw`(?:not|nicht) (?:available|known|applicable|provided|specified|given|bekannt|vorhanden|angegeben|verfügbar)|to be (?:confirmed|determined|advised|announced)|see (?:attached|attachment|above|below)|` +
  String.raw`(?:(?:unknown|unbekannte?s?|test|your|no|the|my|sample|dummy)\s)?(?:(?:company|legal|entity|business|trade|registered|firm|supplier|customer|vendor|client)[\s_-]?)?names?|` +
  String.raw`(?:unknown|unbekannte?s?|your|no|test|sample|dummy)(?:\s(?:company|entity|business|firma|firm|supplier|customer|vendor|client|unternehmen))?|firmenname|unnamed|` +
  String.raw`string|true|false|object object|xxx+|pending|empty|blank|leer|placeholder|sin (?:datos|nombre)|no (?:disponible|number|data|value)|inconnue?|desconocid[oa]|)$`, "iu");
/** A template that was not filled in: "{{company_name}}", "${name}", "<company name>". */
const TEMPLATE_RE = /^(?:\{\{[^{}]*\}\}|\$\{[^{}]*\}|%[\w.-]+%|[<[{][^<>[\]{}]*(?:name|company|firma|entity)[\w\s.-]*[>\]}])$/iu;
export const isPlaceholderName = (typed: string): boolean => {
  const text = visible(typed.slice(0, 2 * MAX_LENGTH)).slice(0, MAX_LENGTH);
  if (TEMPLATE_RE.test(text)) return !text.split(/[^\p{L}.]+/u).some((word) => word !== "" && !/^(?:company|co)$/i.test(word) && isLegalForm(word));
  return PLACEHOLDER_RE.test(tidy(typed.slice(0, 2 * MAX_LENGTH)).slice(0, MAX_LENGTH).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""));
};
