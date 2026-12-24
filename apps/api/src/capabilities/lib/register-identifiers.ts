import { TAX_FORMATS } from "../../lib/tax-id-formats.js";

/**
 * Is a text a register or tax number instead of a company name?
 *
 * Several register tools take "company name or number" in one field. When such
 * a register gives no name, a bundle must not screen the number as if it were
 * a name (lib/solution-executor.ts). The number formats of every register are
 * tried for every register: customers also send a German number to a Swiss
 * bundle. A format a register tool uses itself is defined here and imported there.
 *
 * Only a text that is a number as a whole counts, and a doubtful one counts as
 * a name. A false "number" leaves a company unscreened; a false "name" only
 * adds a check whose answer says that the name is unconfirmed. So "3M", "1&1",
 * "4711", "VR 2000" and "1234567 Canada Inc." are names.
 */

/** German register numbers: the id openregister.de gives a company, and the plain number. */
export const DE_COMPANY_ID_RE = /^DE-(HRB|HRA|GnR|PR|VR|GsR)-[A-Z0-9]+-\d+$/i;
export const DE_REGISTER_NUMBER_RE = /^(HRB|HRA|GnR|PR|VR|GsR)\s*\d+$/i;

/** A German number as people write it, with what stands before and after it. */
const DE_NUMBER_IN_TEXT_RE = new RegExp(
  String.raw`^(?:(?<before>.*?)[\s,;:(/-]+)?` +
    String.raw`(?<kind>H\s?R\s?A|H\s?R\s?B|GnR|GsR)(?:[\s-]*(?:Nr|No|Nummer|Number)\b\.?)?\s*[-:.#]?\s*` +
    String.raw`(?<digits>\d{1,3}(?:[.\s]\d{3})+|\d+)(?<letter>\s?[A-Z])?\)?` +
    String.raw`(?:(?<gap>[\s,;:(/-]+)(?<after>.*))?$`,
  "iu",
);
/** The same number in the European register network: "DEK1101R.HRB12345". */
const DE_EUID_RE = /^(?:DE)?[A-Z]\d{4}[A-Z]?[._-](?:HRB|HRA|GnR|PR|VR|GsR)\d+$/i;

/**
 * The towns whose court keeps a commercial register. Left out, because they are
 * surnames as well: Friedberg, Hagen, Hamm, Hof, Landau, Limburg, Oldenburg,
 * Siegen, Stade. With "Amtsgericht" in front any place counts.
 */
const DE_COURT_TOWNS =
  "Aachen|Amberg|Ansbach|Arnsberg|Aschaffenburg|Augsburg|Aurich|Bad Hersfeld|Bad Homburg|Bad Kreuznach|Bad Oeynhausen|" +
  "Bamberg|Bayreuth|Berlin|Bielefeld|Bochum|Bonn|Braunschweig|Bremen|Charlottenburg|Chemnitz|Coburg|Coesfeld|Cottbus|" +
  "Darmstadt|Deggendorf|Dortmund|Dresden|Duisburg|Düren|Düsseldorf|Duesseldorf|Eschwege|Essen|Flensburg|Frankfurt|Freiburg|" +
  "Fritzlar|Fulda|Fürth|Fuerth|Gelsenkirchen|Gießen|Giessen|Göttingen|Goettingen|Gütersloh|Hamburg|Hanau|Hannover|Hildesheim|" +
  "Ingolstadt|Iserlohn|Jena|Kaiserslautern|Kassel|Kempten|Kiel|Kleve|Koblenz|Köln|Koeln|Cologne|Königstein|Korbach|Krefeld|" +
  "Landshut|Leipzig|Lemgo|Lübeck|Luebeck|Ludwigshafen|Lüneburg|Lueneburg|Mainz|Mannheim|Marburg|Memmingen|Mönchengladbach|" +
  "Montabaur|München|Muenchen|Munich|Münster|Muenster|Neubrandenburg|Neuruppin|Neuss|Nürnberg|Nuernberg|Nuremberg|Offenbach|" +
  "Osnabrück|Osnabrueck|Paderborn|Passau|Pinneberg|Potsdam|Recklinghausen|Regensburg|Rostock|Saarbrücken|Saarbruecken|" +
  "Schweinfurt|Schwerin|Siegburg|Steinfurt|Stendal|Straubing|Stralsund|Stuttgart|Tostedt|Traunstein|Ulm|Walsrode|Wetzlar|" +
  "Wiesbaden|Wittlich|Wuppertal|Würzburg|Wuerzburg|Zweibrücken";
const DE_TOWN = String.raw`(?:Berlin[\s-]*\(?Charlottenburg\)?|Charlottenburg\s*\(Berlin\)|` +
  String.raw`Frankfurt\s*(?:am\s+Main|a\.?\s?M\.?|\((?:Main|Oder)\)|an\s+der\s+Oder)|${DE_COURT_TOWNS})`;
/** One place name, such as "Weiden i.d. OPf.", "Mülheim an der Ruhr" or "Landsberg a. Lech". Two names in a row are no place. */
const PLACE = String.raw`(?:(?:Bad|St\.?|Sankt|Berlin)[\s-]+)?\p{L}[\p{L}-]+` +
  String.raw`(?:\s+(?:am|im|an\s+der|in\s+der|a\.|i\.|a\.\s?d\.|i\.\s?d\.)\s*\p{L}+\.?|\s*\(\p{L}[\p{L}\s]*\))?`;
const DE_COURT_RE = new RegExp(String.raw`^(?:(?:Amts|Register)gericht\s+(?:${DE_TOWN}|${PLACE})|(?:AG\s+)?${DE_TOWN})$`, "iu");

const LEGAL_FORMS_ONLY_RE =
  /^(?:\s|[.,&+]|GmbH|gGmbH|mbH|UG|haftungsbeschränkt|\(haftungsbeschränkt\)|AG|KG|OHG|KGaA|SE|eG|e\.?\s?V\.?|e\.?\s?K\.?|Co\b|Ltd|Inc)+$/i;
/** A longer text is not a number with a court or a name beside it. */
const MAX_LENGTH = 200;
const isName = (text: string) => (text.match(/\p{L}/gu)?.length ?? 0) >= 2 && !LEGAL_FORMS_ONLY_RE.test(text) &&
  !/(?:Amts|Register)gericht/i.test(text);

interface GermanNumber {
  /** "HRB", "HRA", "GNR" or "GSR". */
  kind: string;
  digits: string;
  /** The company name beside the number. Null when there is none, or when it is not clear where it begins. */
  name: string | null;
  /** The number, with its court or without, is all the text says. */
  alone: boolean;
}

/** Reads a German register number that has a court, a company name or nothing beside it. */
export function germanNumberIn(typed: string): GermanNumber | null {
  if (typed.length > MAX_LENGTH) return null;
  const groups = DE_NUMBER_IN_TEXT_RE.exec(tidy(typed))?.groups;
  if (!groups) return null;
  const { before = "", letter = "", gap = "" } = groups;
  // The bracket in "HRB 12345 (Amtsgericht München)" was opened in the gap.
  const after = gap.includes("(") ? (groups.after ?? "").replace(/\)$/, "") : groups.after ?? "";
  const names = [before, after].filter((text) => text && !DE_COURT_RE.test(text));
  const digits = groups.digits!.replace(/\D/g, "");
  // "HRB 12345 B Braun": the letter belongs to the number or to the name.
  // "GSR 2000 Beteiligungs GmbH": three letters that few people know as a register, and a round number.
  const unclear = names.length !== 1 || (names[0] === after && /^G/i.test(groups.kind!) && !/[,;:(/]/.test(gap)) || !isName(names[0]!) || digits.length < 3 || (names[0] === after && letter !== "" && !/[,;:(/]/.test(gap));
  return { kind: groups.kind!.replace(/\s/g, "").toUpperCase(), digits, name: unclear ? null : names[0]!, alone: names.length === 0 };
}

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

/** With its letter and court: "FN 93363 z, Handelsgericht Wien". Bare, it needs five digits: "3M" fits too. */
const AT_NUMBER_RE = new RegExp(
  String.raw`^(?:FN(?:[\s-]*Nr\b\.?)?\s*[-:.]?\s*\d{1,6}|\d{5,6})\s?[a-z](?:[\s,(]+(?:(?:Handels|Landes)gericht|HG|LG)\s+` +
    String.raw`(?:Wien|Graz|Linz|Salzburg|Innsbruck|Klagenfurt|St\.?\s?Pölten|Wels|Steyr|Ried(?:\s+im\s+Innkreis)?|` +
    String.raw`Krems(?:\s+an\s+der\s+Donau)?|Korneuburg|Wiener\s+Neustadt|Eisenstadt|Leoben|Feldkirch)\)?)?$`, "i");

const digitsIn = (text: string) => text.replace(/\D/g, "").length;
const compact = (text: string) => text.replace(/[\s.-]/g, "").toUpperCase();

/** Formats that are ordinary words elsewhere, so only the register's own country has them. */
const OWN_FORMATS: Record<string, RegExp> = {
  DE: /^[VP]R\s*\d{4,}(?:\s?[A-Z])?$/i,
  AT: /^FN(?:[\s-]*Nr\b\.?)?\s*\d{1,6}$/i,
};

/** Written without spaces, dots and dashes. */
const PACKED_FORMATS = [
  /^CH(?:E\d{9}(?:\/?(?:MWST|TVA|IVA|HR|RC))?|\d{11})$/, // Swiss UID and the older CH number
  /^\d{9}R[A-Z]\d{4}$/, // Canadian business number with its account
  /^(?:\d{8,9}|[A-Z]\d{2}[A-Z]{2}\d{4}|[A-Z]\d{8})[A-Z]$/, // Singapore UEN
  /^(?!THE|CO\d)[A-Z]{1,3}\d{6,}$/, // "SC123456", "IE249885", "KRS 0000019193"
];

/** Legal Entity Identifier: 18 characters and two check digits (ISO 7064, mod 97-10). "Kulturhauptstadt2025" only has its form. */
const isLei = (packed: string) => /^[A-Z0-9]{18}\d{2}$/.test(packed) &&
  BigInt([...packed].map((char) => parseInt(char, 36)).join("")) % 97n === 1n;

const SHORT_LABELS = "UEN|CRO|CIK|F?EIN|TIN|BN|UID|IDE|IDI|EHRAID|CIF|NIF|LEI|ACRA|ROC|UST|MWST|TVA|IVA|BTW|VAT|GST|KRS|NIP|IČO|ICO|CVR|KvK|ABN|ACN|SIREN|SIRET";
/** Words that say that a number follows: "Nr.", "ID", "Umsatzsteuer-Identifikationsnummer", and the usual short names. */
const NUMBER_WORD_RE = new RegExp(
  String.raw`^(?:\p{L}*(?:nummer|number|num[eé]ro|número)|(?:\p{L}*(?:id|ident))?nr|no|num|id|ident|identifier|identifikation|identification|${SHORT_LABELS})$`, "iu");
/** Words that can stand around such a word or a number and name no company by themselves. */
const FILLER_WORD_RE = new RegExp(
  String.raw`^(?:\p{L}*(?:steuer|register|registration|registrierung)|registered|registry|reg|company|companies|house|file|irs|state|incorporation|st|co|corporation|corp|firmen|firmenbuch|business|trade|` +
    String.raw`employer|entity|legal|commercial|tax|org|organisation|organization|HR|RC|and|und|of|in|at|beim|im|für|for|de|del|der|des)$`, "iu");
/** "UEN197200078R" */
const GLUED_LABEL_RE = new RegExp(String.raw`(?<![\p{L}\d])(${SHORT_LABELS})(?=\d)`, "giu");
/**
 * Words in front of a number that say which register it is from, so that a
 * short one is a number too: "CRO 3049", "Company no. 123", "IRS EIN 12-3456789".
 * "Nr. 5", "No. 5" and "VAT 69" say too little.
 */
const SPECIFIC_LABEL_RE = new RegExp(
  String.raw`(?<!\p{L})(?:CRO|CIK|UEN|IRS\s+EIN|companies\s+house|` +
    String.raw`(?:company|corporation|corp|co|file|entity|registration|registered|registry|reg|\p{L}*register)[\s.-]+(?:reg(?:istration)?[\s.-]+)?(?:number|num|no|nr|id))$`, "iu");
const REGISTERED_IN_RE = /^(?:registered|incorporated|registriert|eingetragen) in (.+)$/i;
/** Do these words in front of a number leave no doubt that it is one, however short? */
function isSpecificLabel(tokens: string[]): boolean {
  const text = tokens.join(" ").replace(/[.\s-]+$/, "");
  const country = REGISTERED_IN_RE.exec(text)?.[1]?.replace(/[\s.,]+(?:number|num|no|nr)$/i, "");
  return SPECIFIC_LABEL_RE.test(text) || (country !== undefined && country.split(/ and /i).every((name) => COUNTRY_NAMES.has(name.toLowerCase())));
}
const words = (token: string) => token.split(/[-./]+/).filter(Boolean);
const isNumberWord = (token: string) => words(token).some((word) => NUMBER_WORD_RE.test(word)) && isFillerWord(token);
const isFillerWord = (token: string) => words(token).every((word) => NUMBER_WORD_RE.test(word) || FILLER_WORD_RE.test(word));

/** Every country's name in the languages customers write in, and the names for (parts of) a country that are no official ones. */
const COUNTRY_NAMES: ReadonlySet<string> = new Set(["uk", "usa", "england", "scotland", "wales", "northern ireland", ...["en", "de", "fr", "es", "it"].flatMap((language) => {
  const names = new Intl.DisplayNames([language], { type: "region", fallback: "none" });
  const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];
  return letters.flatMap((a) => letters.flatMap((b) => names.of(a + b)?.toLowerCase() ?? []));
})]);
/** A court of any country with its place: "Handelsgericht Wien". */
const COURT_RE = new RegExp(String.raw`^(?:\p{L}+gericht|HG|LG)\s+${PLACE}$`, "iu");
const isPlace = (text: string) => COUNTRY_NAMES.has(text.toLowerCase()) || DE_COURT_RE.test(text) || COURT_RE.test(text);

/** Do these words, all of them, only describe a number: what it is, its country, its court? */
function onlyDescribes(tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  for (let size = Math.min(MAX_PLACE_WORDS, tokens.length); size > 0; size--) {
    if (isPlace(tokens.slice(0, size).join(" ")) && onlyDescribes(tokens.slice(size))) return true;
  }
  return isFillerWord(tokens[0]!) && onlyDescribes(tokens.slice(1));
}
const MAX_PLACE_WORDS = 5;
/** A number with its label and court is short. */
const MAX_WORDS = 14;

/** One spelling for dashes, full-width characters, quotes, "N°", "Handelsregister B", initials ("C.I.F.") and a bracket around it all. */
const tidy = (typed: string) => typed.normalize("NFKC").replace(/[\u00AD\u200B-\u200F\u2060\uFEFF]/g, "")
  .replace(/[\u2010-\u2015\u2212]/g, "-").replace(/["\u201C-\u201F\u00AB\u00BB=]|(?<![\p{L}\d])['\u2018\u2019\u201A\u2039]|['\u2018\u2019\u203A](?![\p{L}\d])/gu, " ")
  .replace(/(?<!\p{L})N\s?°/giu, "No ").replace(/(?<!\p{L})Handelsregister\s+(?:Abteilung\s+)?([AB])(?=[\s:.-]*\d)/giu, "HR$1").replace(/\s+/g, " ").trim()
  .replace(/^\(([^()]*)\)$/, "$1").replace(/^(?:[A-Z]\.\s?){2,}(?=\s?[:\dA-Z])/i, (initials) => `${initials.replace(/[.\s]/g, "")} `);

/** Digits alone: a CRO, CIK, EHRAID, corporation or tax number. A short one ("4711"), or short groups ("24/7/365"), can as well be a name. */
const isPlainNumber = (text: string) => /^[\d\s.\-/]+$/.test(text) && digitsIn(text) >= (text.includes("/") ? 10 : /\D/.test(text) ? 7 : 5);

/** A number that is written in the form of some register or tax office, and nothing else. */
function hasNumberFormat(country: string, text: string): boolean {
  if (DE_COMPANY_ID_RE.test(text) || DE_EUID_RE.test(text) || germanNumberIn(text)?.alone) return true;
  if (AT_NUMBER_RE.test(text) || OWN_FORMATS[country]?.test(text) || normaliseEsIdentifier(text) !== null) return true;
  const packed = compact(text);
  if (PACKED_FORMATS.some((format) => format.test(packed)) || isLei(packed)) return true;
  // A tax number of any country, or of the register's own without its prefix.
  return digitsIn(packed) >= 7 && (Object.values(TAX_FORMATS).some(({ pattern }) => pattern.test(packed)) ||
    (TAX_FORMATS[country]?.pattern.test(country + packed) ?? false));
}

/**
 * The rule: one number, and beside it only words that say what the number is,
 * its country or its court. Any other word ("Beratung", "Inc.") makes the text
 * a name. Digits alone have no form of their own, so with words beside them
 * they need a word in front that says a number follows: "1234567 Canada" is a name.
 *
 * @param register slug of the tool the text was sent to
 */
export function isRegisterOrTaxNumber(register: string, typed: string): boolean {
  if (typed.length > MAX_LENGTH) return false;
  const whole = tidy(typed);
  // "VR 4711 Amtsgericht Köln": with a German court beside it, it is a German number for every register.
  const country = /(?:Amts|Register)gericht/i.test(whole) ? "DE" : COUNTRY_OF[register] ?? "";
  if (isPlainNumber(whole) || hasNumberFormat(country, whole)) return true;
  const tokens = whole.replace(/#/g, " No ").replace(GLUED_LABEL_RE, "$1 ").split(/[\s()[\],;:|_]+/).map((token) => token.replace(/^[-/]+|[-/]+$/g, "")).filter(Boolean);
  if (tokens.length > MAX_WORDS) return false;
  return tokens.some((_, start) => tokens.some((__, end) => {
    if (end < start) return false;
    const [before, number, after] = [tokens.slice(0, start), tokens.slice(start, end + 1).join(" "), tokens.slice(end + 1)];
    if (!/\d/.test(number) || !onlyDescribes(before) || !onlyDescribes(after)) return false;
    return (/\p{L}/u.test(number) && hasNumberFormat(country, number)) || (before.some(isNumberWord) && isPlainNumber(number)) ||
      (/^\d[\d\s.\-/]*$/.test(number) && isSpecificLabel(before));
  }));
}

/** What people type into a name field when they have no name. */
const PLACEHOLDER_RE = /^(?:n\s?[/.]\s?a\.?|unknown|undefined|null|none|not (?:available|known|applicable)|unbekannt|[^\p{L}\p{N}]*)$/iu;
export const isPlaceholderName = (typed: string): boolean => PLACEHOLDER_RE.test(tidy(typed));

/**
 * The company name in a text that can hold a number too, with several numbers
 * as well: "HRB 6684 Siemens AG" gives "Siemens AG". Null when the text is only
 * numbers, such as "HRB 12345 / HRA 54321". A text without a number, or where
 * it is not clear where the name begins, comes back as it is.
 */
export function nameWithoutNumbers(register: string, typed: string): string | null {
  if (isRegisterOrTaxNumber(register, typed)) return null;
  const name = germanNumberIn(typed)?.name ?? null;
  return name === null ? typed : nameWithoutNumbers(register, name);
}

/** The registers that take a name or a number in one field. */
const COUNTRY_OF: Record<string, string> = {
  "german-company-data": "DE", "austrian-company-data": "AT", "irish-company-data": "IE", "spanish-company-data": "ES",
  "swiss-company-data": "CH", "us-company-data": "US", "canadian-company-data": "CA", "singapore-company-data": "SG",
};
