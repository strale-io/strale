/**
 * Bankruptcy, liquidation and similar proceedings in the Danish, Swedish,
 * Polish and Austrian company registers, and what they mean for `status`.
 *
 * Why this exists: a company in bankruptcy or liquidation stays registered
 * until it is removed, so "still on the register" is not "active". These four
 * tools received the proceeding from the register and still answered "active".
 *
 * Rules, the same for all four:
 *  - only facts the tool already receives are used;
 *  - a proceeding the register shows as ended or struck out is not open;
 *  - a petition, or a proceeding refused or not yet opened, is not a bankruptcy;
 *  - "active" is never the default. It needs every piece of legal content that is
 *    present to be recognised, as harmless or as a proceeding that ended. An
 *    element, key, code or text that is not on a list below gives "unknown";
 *  - texts are recognised as a whole. Words are never searched for to reach
 *    "active": there is no end to the words that can turn a text around.
 *
 * Status words are the ones the Finnish and Greek tools already use.
 */

/** Date the four sets of rules below were last compared with their sources. */
export const REGISTRY_LEGAL_SITUATIONS_AS_OF = "2026-12-23";

export type LegalSituationCategory =
  | "normal" | "bankruptcy" | "liquidation" | "dissolution" | "reorganisation" | "ceased"
  /** The register shows an entry that does not settle whether the company still trades. */
  | "other"
  /** The register gave nothing to read. */
  | "unknown";

export interface LegalSituation {
  category: LegalSituationCategory;
  /** Plain-English meaning, always our own wording. */
  description: string;
  /** The register's own term, when there is one that is safe to pass on. */
  term?: string | null;
  code?: string | null;
}

const STATUS: Readonly<Partial<Record<LegalSituationCategory, string>>> = {
  bankruptcy: "bankrupt",
  liquidation: "liquidation",
  dissolution: "dissolved",
  reorganisation: "restructuring",
};

/**
 * A registration the tool already reported as closed or dissolved keeps that
 * status; a proceeding is then visible in the category only.
 */
export function statusFromSituation(registrationStatus: string, category: LegalSituationCategory): string {
  if (registrationStatus !== "active" && registrationStatus !== "unknown") return registrationStatus;
  return STATUS[category] ?? (category === "normal" ? registrationStatus : "unknown");
}

/** true or false only when the status settles it. */
export function isActiveStatus(status: string): boolean | null {
  return status === "active" ? true : status === "unknown" ? null : false;
}

const NO_PROCEEDINGS: LegalSituation = {
  category: "normal", description: "no open bankruptcy, liquidation or restructuring in the register data",
};
const ENDED: LegalSituation = {
  category: "normal", description: "an earlier proceeding is recorded as ended; none is open in the register data",
};
const UNCLEAR: LegalSituation = {
  category: "other", description: "a register entry that does not settle whether the company still trades",
};
const CEASED: LegalSituation = { category: "ceased", description: "registration ended" };
const DEFINITE: ReadonlySet<LegalSituationCategory> = new Set(["bankruptcy", "liquidation", "dissolution", "reorganisation"]);

/** For a closed registration: keep a definite proceeding, otherwise say it ended. */
export function whenClosed(situation: LegalSituation): LegalSituation {
  return DEFINITE.has(situation.category) ? situation : CEASED;
}

const str = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null;
const isRow = (value: unknown): value is Record<string, any> => typeof value === "object" && value !== null && !Array.isArray(value);
const list = (value: unknown): any[] => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]);

// ─── Denmark (CVR) ───────────────────────────────────────────────────────────

/**
 * The documentation linked in danish-company-data.ts: `creditbankrupt` is a
 * boolean that says whether the company is bankrupt; `creditstatus` is 1 (decree), 2 (decree
 * lifted) or 3 (bankrupt); fields are null when unavailable. No field covers
 * liquidation, but the Danish Companies Act requires the registered name to carry
 * "i likvidation", "under tvangsopløsning", "under rekonstruktionsbehandling"
 * or "under konkurs" while such a proceeding runs. The wording counts at the end
 * of the name, right before the legal form or right after it, whatever
 * punctuation surrounds it. Any other credit field with a value is unclear.
 */
const DK_LEGAL_FORM = "(?:aps|a s|k s|p s|i s|s m b a|smba|a m b a|amba|f m b a|fmba|ivs|anpartsselskab|aktieselskab|iværksætterselskab|kommanditselskab|interessentskab|partnerselskab)";
const DK_PROCEEDING = "(?:i|under) (?:frivillig )?(?:likv(?:idation)?|tvangs(?:likvidation|opl(?:ø|oe?)sning)|rekonstruktion(?:sbehandling)?|konkurs(?:behandling)?)";
const DK_MARKERS: readonly RegExp[] = [
  new RegExp(`(?:^| )(${DK_PROCEEDING})(?: ved skifteretten)?(?=$| ${DK_LEGAL_FORM}(?: |$))`, "i"),
  new RegExp(` ${DK_LEGAL_FORM} (${DK_PROCEEDING})(?= |$)`, "i"),
];
const DK_CREDIT_FIELDS: ReadonlySet<string> = new Set(["creditbankrupt", "creditstatus", "creditstartdate"]);
/** Letters and digits only, one space between words: brackets, quotes and dashes around a marker drop out. */
const wordsOf = (text: string): string => text.normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function danishLegalSituation(data: Record<string, unknown>): LegalSituation {
  const flag = data.creditbankrupt;
  const code = data.creditstatus === null || data.creditstatus === undefined ? null : String(data.creditstatus).trim() || null;
  const name = wordsOf(str(data.name) ?? "");
  const term = DK_MARKERS.map((marker) => name.match(marker)?.[1]).find(Boolean) ?? null;
  const kind = term?.toLowerCase().replace(/^(?:i|under) (?:frivillig )?/, "");
  const present = (value: unknown) => value !== null && value !== undefined && value !== "";

  const saysBankrupt = flag === true || code === "3" || kind?.startsWith("konkurs");
  const saysNotBankrupt = flag === false || code === "2";
  if (saysBankrupt && saysNotBankrupt) return { ...UNCLEAR, term, code };
  if (saysBankrupt) return { category: "bankruptcy", description: "bankruptcy", term, code };
  if (code !== null && code !== "2") return { ...UNCLEAR, term, code };
  if (kind?.startsWith("likv")) return { category: "liquidation", description: "in liquidation", term, code };
  if (kind?.startsWith("tvang")) return { category: "liquidation", description: "in compulsory dissolution", term, code };
  if (kind?.startsWith("rekonstruktion")) return { category: "reorganisation", description: "in reconstruction proceedings", term, code };
  // A start date belongs to a credit status, so without one it says that something is missing.
  if (Object.keys(data).some((key) => key.startsWith("credit") && !DK_CREDIT_FIELDS.has(key) && present(data[key]))
    || (code === null && present(data.creditstartdate))) return { ...UNCLEAR, term, code };
  if (flag !== false) return { category: "unknown", description: "the register data does not say whether the company is bankrupt", term, code };
  return { ...(code === "2" ? ENDED : NO_PROCEEDINGS), term, code };
}

// ─── Sweden (Bolagsverket) ───────────────────────────────────────────────────

/**
 * The API block lists procedures that are "ongoing or [have] not been formally
 * finished" (docs/research/bolagsverket-hvd-swagger.json). Its examples name KK
 * (Konkurs) and LI (Likvidation); no full code list was found, so the Swedish
 * text is read too. Code and text must agree, and only the texts below are read:
 * "Konkurs ej inledd" and every other wording is unclear.
 *
 * The specification's own examples send null for the whole block when nothing is
 * recorded, so a missing block is an ordinary company. A block that is there
 * without a list is not: `fel` marks one that Bolagsverket could not load.
 */
const SE_LISTS = ["pagaendeAvvecklingsEllerOmstruktureringsforfarandeLista", "pagandeAvvecklingsEllerOmstruktureringsforfarandeLista"]; // The second spelling is in one of the examples.
const SE_KINDS: Readonly<Record<string, LegalSituation>> = {
  konkurs: { category: "bankruptcy", description: "bankruptcy" },
  likvidation: { category: "liquidation", description: "in liquidation" },
  företagsrekonstruktion: { category: "reorganisation", description: "in company reorganisation" },
};
const SE_CODES: Readonly<Record<string, string>> = { KK: "konkurs", LI: "likvidation" };
const SE_TEXT = /^(konkurs|likvidation|företagsrekonstruktion)(?: (?:inledd|beslutad))?$/;

/** The procedures in the block, or null when it has no list. */
export function swedishProcedures(block: unknown): unknown[] | null {
  if (!isRow(block)) return null;
  const lists = SE_LISTS.map((key) => block[key]).filter(Array.isArray);
  return lists.length > 0 ? lists.flat() : null;
}

export function swedishLegalSituation(block: unknown): LegalSituation {
  if (block === null || block === undefined) return NO_PROCEEDINGS;
  const found = (swedishProcedures(block) ?? []).map((p): LegalSituation => {
    if (!isRow(p)) return UNCLEAR;
    const at = { term: str(p.klartext), code: str(p.kod) };
    const unread = Object.entries(p).some(([key, v]) => v !== null && v !== undefined
      && (!["kod", "klartext", "fromDatum"].includes(key) || typeof v !== "string"));
    const byText = at.term === null ? null : (wordsOf(at.term).toLowerCase().match(SE_TEXT)?.[1] ?? "");
    const byCode = at.code === null ? undefined : SE_CODES[at.code.toUpperCase()];
    const kind = SE_KINDS[byText ?? byCode ?? ""];
    return unread || !kind || (byText !== null && byCode !== undefined && byText !== byCode) ? { ...UNCLEAR, ...at } : { ...kind, ...at };
  });
  const extra = !isRow(block) || Object.entries(block).some(([key, v]) => v !== null && v !== undefined
    && !["dataproducent", "fel"].includes(key) && !(SE_LISTS.includes(key) && Array.isArray(v)));
  if (extra) found.push(UNCLEAR);
  const decided = mostSevere(found);
  if (decided) return decided;
  if (isRow(block) && (block.fel ?? null) !== null) return { category: "unknown", description: "Bolagsverket could not load the list of ongoing procedures" };
  if (swedishProcedures(block) === null) return { category: "unknown", description: "Bolagsverket's answer had no list of ongoing procedures" };
  return NO_PROCEEDINGS;
}

// ─── Poland (KRS) ────────────────────────────────────────────────────────────

/**
 * Section 6 ("dzial6") of the full KRS extract. Each entry carries the number of
 * the registry entry that added it (nrWpisuWprow) and, once struck out, the one
 * that removed it (nrWpisuWykr). An ended proceeding is often NOT struck out:
 * its end is a further entry, in the same element (bankruptcy) or in a later one
 * (restructuring). Field names read from live records on the date above.
 *
 * What the two sections may hold is set by articles 41 and 44 of the KRS Act
 * (https://api.sejm.gov.pl/eli/acts/DU/1997/769). Section 4 matters only for a
 * bankruptcy petition refused under article 13 of the Bankruptcy Law, that is,
 * because the company's assets do not cover the costs of the case.
 *
 * Free text in this section can name notaries, trustees and liquidators, so none
 * of it is passed on.
 */
const PL_RESTRUCTURING = "postepowanieRestrukturyzacyjneNaprawczePrzymusowaRestrukturyzacjaUporzadkowanaLikwidacja";
const PL_RESTRUCTURING_OPENED = "otwarciePostepowaniaRestrukturyzacyjnegoNaprawczegoPrzymusowejRestrukturyzacjiUporzadkowanejLikwidacji";
const PL_RESTRUCTURING_CLOSED = "zakonczeniePostepowaniaRestrukturyzacyjnegoNaprawczegoPrzymusowejRestrukturyzacjiUporzadkowanejLikwidacji";
/**
 * The elements of section 6 this tool reads, with the inner keys that change
 * nothing beside the ones it reads. The inner keys are the ones seen on 387 live
 * extracts on the date above. PL_ROWS below does the same for the fields of the
 * rows whose meaning decides. Current content under any other key settles
 * nothing: `uchylenieUkladu`, the revocation of an arrangement, stood in the
 * restructuring element of one company for years before it went bankrupt.
 */
const PL_ELEMENTS: Readonly<Record<string, readonly string[]>> = {
  postepowanieUpadlosciowe: ["informacjaOOgloszeniuUpadlosci", "opisZakonczeniaProcesuUpadlosci", "sposobProwadzeniaPostepowania", "daneSyndyka", "daneOsobyReprezentujacejUpadlego"],
  likwidacja: ["otwarcieLikwidacji", "zakonczenieLikwidacji", "likwidatorzy", "sposobReprezentacjiPodmiotuPrzezLikwidatorow"],
  postepowanieUkladowe: ["otwarciePostepowaniaUkladowego", "zakonczeniePostepowaniaUkladowego"],
  [PL_RESTRUCTURING]: [PL_RESTRUCTURING_OPENED, PL_RESTRUCTURING_CLOSED, "nadzorcaZarzadcaReprezentujacyAdministratorZastepcaPelnomocnikZarzadcaNadzwyczajny"],
  rozwiazanieUniewaznienie: ["okreslenieOkolicznosci", "informacjaORozwiazaniuUniewaznieniu"],
  zawieszenieWznowienie: ["dataZawieszenia", "dataWznowienia"],
  polaczeniePodzialPrzeksztalcenie: ["okreslenieOkolicznosci", "opisPolaczeniaPodzialuPrzeksztalcenia", "podmiotyPrzejmowane", "podmiotyPowstalePrzejmujace"],
};
/** Fields of the rows that are read. An end is not listed: all of its text counts, see endText. */
const PL_CASE = ["data", "dataNadaniaKlauzuliWykonalnosci", "organWydajacy", "sygnatura", "sygnaturaSprawy", "rodzajPostepowania", "sposobProwadzeniaPostepowania"];
const PL_ROWS: Readonly<Record<string, readonly string[]>> = {
  informacjaOOgloszeniuUpadlosci: PL_CASE, otwarciePostepowaniaUkladowego: PL_CASE, [PL_RESTRUCTURING_OPENED]: PL_CASE,
  okreslenieOkolicznosci: ["okreslenieOkolicznosci"], dataZawieszenia: ["dataZawieszenia"], dataWznowienia: ["dataWznowienia"],
};
/**
 * Mergers and divisions of a company that goes on, as named by the register. A
 * company taken over by another ("przejęcie przez inną spółkę") or converted into
 * another is on its way out of the register, so those are not here.
 */
const PL_HARMLESS_MERGERS: ReadonlySet<string> = new Set([
  "przejecie innej spolki", "polaczenie", "przejecie czesci majatku innej spolki w wyniku podzialu", "wydzielenie czesci majatku spolki w wyniku podzialu",
]);
const PL_DISSOLVED: ReadonlySet<string> = new Set(["rozwiazanie", "rozwiazanie bez przeprowadzenia likwidacji"]);
/** Kinds the restructuring element can name; an empty field leaves the element's own meaning. */
const PL_ORDERLY_LIQUIDATION = "uporzadkowana likwidacja";
const PL_RESTRUCTURING_KINDS: ReadonlySet<string> = new Set([
  "", PL_ORDERLY_LIQUIDATION, "postepowanie restrukturyzacyjne", "postepowanie o zatwierdzenie ukladu", "przyspieszone postepowanie ukladowe", "postepowanie ukladowe",
  "postepowanie sanacyjne", "postepowanie naprawcze", "przymusowa restrukturyzacja",
]);
/**
 * Section 4: arrears and discontinued enforcement are debts, not proceedings over
 * the company, so what they say is not judged. Registered claims
 * ("wierzytelnosci") were on none of the live extracts, so their form is not known.
 */
const PL_SECTION4_DEBTS: Readonly<Record<string, readonly string[]>> = {
  zaleglosci: ["charakterZaleglosci", "wysokoscZaleglosci", "wszczecieEgzekucji"], umorzenieEgzekucji: ["daneEgzekucji"],
};
const PL_PETITIONS = "zabezpieczenieMajatkuOddalenieWnioskuOUpadlosc";
/** Entries whose inner fields were not seen on a live record: described, never decided. */
const PL_DESCRIBED: ReadonlyArray<readonly [prefix: string, description: string, term: string]> = [
  ["likwidacjaPZ", "a liquidation entry whose details this tool does not read", "likwidacja"],
  ["zarzadKomisaryczny", "an entry on compulsory administration of the company", "zarząd komisaryczny"],
];
/** Lower case without accents, so composed, decomposed and unaccented spellings compare equal. */
const plain = (text: string): string => text.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
/** The number of the entry that added a row, and of the one that struck it out. */
const PL_NUMBERS = ["nrWpisuWprow", "nrWpisuWykr"];
const PL_END_DATES = ["data", "dataZakonczeniaPostepowania"];
const PL_DATE = /^\d{2}\.\d{2}\.\d{4}$/;
const isEndDate = (key: string, value: unknown): boolean => PL_END_DATES.includes(key) && PL_DATE.test(String(value).trim());
/** All text of an end beyond its date and entry numbers. A date field that holds something else is text too. */
const endText = (end: any): string =>
  plain(Object.entries(Object(end)).filter(([key, value]) => !PL_NUMBERS.includes(key) && !isEndDate(key, value)).map(([, v]) => (typeof v === "string" ? v : v === null ? "" : JSON.stringify(v))).join(" "));

/**
 * What a recorded end says. An end leaves the company trading only when its text
 * is, as a whole, one of the texts below, which are the ones found on companies
 * that are still registered. The ruling's court, case number and date are taken
 * out first, one of each; any other word left over makes the end unclear.
 *
 * Everything else settles nothing, a missing text included: a court discontinues
 * a bankruptcy when the assets do not cover its costs (article 361 of the
 * Bankruptcy Law), a completed bankruptcy has distributed the assets (article
 * 368), and a restructuring also ends when the arrangement is refused or none is
 * reached (articles 324 to 326 of the Restructuring Law). "Postępowanie o
 * zatwierdzenie układu" is the name of a kind of proceeding, not an approval.
 */
const PL_CITY = "w(?:e)? (?:warszawie|krakowie|lodzi|wroclawiu|poznaniu|gdansku|gdyni|szczecinie|bydgoszczy|lublinie|bialymstoku|katowicach|gliwicach|czestochowie|bielsku-bialej|rzeszowie|kielcach|olsztynie|opolu|toruniu|wloclawku|radomiu|plocku|kaliszu|koszalinie|legnicy|walbrzychu|jeleniej gorze|zielonej gorze|gorzowie wielkopolskim|tarnowie|nowym saczu|przemyslu|krosnie|zamosciu|siedlcach|elblagu|piotrkowie trybunalskim)";
const PL_DISTRICT = "(?:dla lodzi-srodmiescia|gdansk-polnoc|dla m st warszawy|dla krakowa-srodmiescia|dla wroclawia-fabrycznej|poznan-stare miasto|katowice-wschod|szczecin-centrum|lublin-wschod)";
const PL_RULING_DETAILS: readonly RegExp[] = [
  new RegExp(`\\b(?:sr|sadu? rejonow(?:y|ego)) (?:${PL_DISTRICT} )?${PL_CITY}(?: z siedziba w swidniku)?(?: (?:wydzial [ivxl]+|[ivxl]+ wydzial) gospodarczy(?: (?:sekcja ds|dla spraw) upadlosciowych i (?:restrukturyzacyjnych|naprawczych))?)?(?= |$)`),
  /(?:^| )(?:sygn(?:atura)? akt )?(?:(?:[ivxl]+|[a-z]{2}\d[a-z])[ /])?g(?:up|uu|rp|ru|rs)[ /]\d+\/\d{2,4}(?= |$)/,
  /(?:^| )z dnia \d{1,2} \d{1,2} \d{4}(?: ?r(?:oku)?)?(?= |$)/,
];
const PL_APPROVED: ReadonlySet<string> = new Set([
  "zakonczenie przez zatwierdzenie ukladu",
  "postanowienie o zatwierdzeniu ukladu",
  "postanowienie zakonczenie postepowania upadlosciowego w zwiazku z prawomocnym zatwierdzeniem ukladu",
]);
/** Arrangement proceedings under the law before 2016 that a court declared completed. */
const PL_COMPLETED = "postanowienie o uznanie postepowania ukladowego za ukonczone";
const PL_LEGAL_FORM = "(?:s a|spolka akcyjna|sp z o o|spolka z ograniczona odpowiedzialnoscia)";
const flat = (text: string): string => plain(text).replace(/[\s.,;:"'„”“«»]+/g, " ").replace(/ ?- ?/g, "-").trim();
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wholeEndText = (end: any): string =>
  PL_RULING_DETAILS.reduce((text, detail) => text.replace(detail, " "), flat(endText(end))).replace(/\s+/g, " ").trim();
const isApproved = (end: any): boolean => PL_APPROVED.has(wholeEndText(end));
/** The ruling may name the company itself, with its legal form and seat, before "za ukończone". */
const isCompleted = (end: any, name: string | null): boolean => {
  const text = wholeEndText(end);
  const own = flat(name ?? "").replace(new RegExp(` ${PL_LEGAL_FORM}$`), "");
  if (text === PL_COMPLETED) return true;
  return own !== "" && text.replace(new RegExp(` ${escaped(own)}(?: ${PL_LEGAL_FORM})?(?: z siedziba ${PL_CITY})?(?= za ukonczone$)`), "") === PL_COMPLETED;
};
/** The Restructuring Law applies from 2016-01-01, and its cases are filed in the arrangement element too. */
const openedBefore2016 = (section: unknown): boolean => {
  const openings = list(section).flatMap((element) => list(element?.otwarciePostepowaniaUkladowego));
  return openings.length > 0 && openings.every((o) => Number(String(o?.dataNadaniaKlauzuliWykonalnosci ?? "").match(/^\d{2}\.\d{2}\.(\d{4})$/)?.[1] ?? 9999) < 2016);
};
/** Picks the wording of the description only; the status is unknown either way. */
const PL_DISCONTINUED = /umorz|umarza/;

/**
 * Bankruptcy Law and Restructuring Law: the name carries one of these while the
 * case runs. It counts at the end of the name, right before the legal form or
 * right after it; "poradnictwo w likwidacji szkód" is a line of business.
 */
const PL_NAME_FORM = "(?:(?:prosta )?spolka(?: akcyjna| z ograniczona odpowiedzialnoscia| jawna| komandytowa| partnerska)?|spoldzielnia|fundacja|stowarzyszenie|s a|sa|sp(?: z o o| j| k| p)?|s k a|ska|p s a|psa|spzoo)";
const PL_NAME_PROCEEDING = "w (?:stanie )?(upadlosci|likwidacji|restrukturyzacji)";
const PL_NAME_MARKERS: readonly RegExp[] = [
  new RegExp(`(?:^| )${PL_NAME_PROCEEDING}(?: (?:likwidacyjnej|ukladowej|z mozliwoscia zawarcia ukladu|obejmujacej likwidacje majatku(?: (?:upadlego|dluznika))?))?(?=$| ${PL_NAME_FORM}(?: |$))`),
  new RegExp(`(?:^| )${PL_NAME_FORM} ${PL_NAME_PROCEEDING}(?= |$)`),
];
const PL_NAME_WORDS: Readonly<Record<string, readonly [polish: string, english: string]>> = {
  upadlosci: ["upadłości", "bankruptcy"], likwidacji: ["likwidacji", "liquidation"], restrukturyzacji: ["restrukturyzacji", "restructuring"],
};
const PL_SUSPENDED = "business suspended";

/** NaN when the number is missing, empty or not above zero. */
const positive = (value: unknown): number => {
  const n = Number(value);
  return n > 0 && Number.isFinite(n) ? n : Number.NaN;
};
const entryNumber = (e: any): number => positive(e?.nrWpisuWprow);
/** The entry that struck the row out; Infinity while the row is in force. */
const struckBy = (e: any): number => positive(e?.nrWpisuWykr) || Number.POSITIVE_INFINITY;
const inForce = (e: any): boolean => struckBy(e) === Number.POSITIVE_INFINITY;

/** Does a value hold anything beyond entry numbers that is not struck out? */
function hasCurrentContent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.some(hasCurrentContent);
  if (typeof value === "object") {
    return inForce(value) && Object.entries(value).some(([key, v]) => !PL_NUMBERS.includes(key) && hasCurrentContent(v));
  }
  return String(value).trim() !== "";
}
const currentEntries = (value: unknown): any[] => list(value).filter(hasCurrentContent);
/** The current keys of a block that are not on the list. */
const otherKeys = (block: object, known: readonly string[]): string[] =>
  Object.entries(block).filter(([key, v]) => !PL_NUMBERS.includes(key) && !known.includes(key) && hasCurrentContent(v)).map(([key]) => key);

/**
 * Pairs ends with openings. Entries are numbered in the order they were made, so
 * the numbers decide and the order of the list never does. An end closes the last
 * opening before it that was in force when it was entered, struck out later or not:
 * the end of a first case can be the entry right before the opening of a second.
 *
 * When several openings were in force at an end and one of them never gets an end
 * of its own, the register does not say which of them ended, and all of them are
 * `undecided`. An opening entered together with the end is one of them (62 struck
 * out by 64, opening 64, end 64).
 */
function pair(openings: readonly any[], ends: readonly any[]): { rest: any[]; undecided: Set<any>; loose: any[] } {
  const closed = new Set<any>(), undecided = new Set<any>();
  const groups: any[][] = [], loose: any[] = [];
  for (const end of [...ends].sort((a, b) => entryNumber(a) - entryNumber(b))) {
    const at = entryNumber(end);
    const before = openings.filter((o) => !closed.has(o) && entryNumber(o) <= at && struckBy(o) >= at)
      .sort((a, b) => Number(entryNumber(a) === at) - Number(entryNumber(b) === at) || entryNumber(b) - entryNumber(a));
    if (before.length === 0) loose.push(end);
    else { closed.add(before[0]); groups.push(before); }
  }
  for (const group of groups) if (group.some((o) => !closed.has(o))) group.forEach((o) => undecided.add(o));
  return { rest: openings.filter((o) => !closed.has(o) && !undecided.has(o)), undecided, loose };
}

interface Proceedings { open: any[]; ends: any[]; unclear: boolean; looseEnds: any[] }

/**
 * Openings with no recorded end. An end belongs to an opening in its own element;
 * when that holds none before it, to one in another element. `extraEnds` are ends
 * the register filed under another kind of element.
 *
 * An end that holds only entry numbers is an empty form field, not an end: it
 * stands beside open bankruptcies on live extracts.
 */
function openProceedings(section: unknown, openedKey: string, closedKey: string, extraEnds: any[] = []): Proceedings {
  const waiting: any[] = [], ends: any[] = [], loose: any[] = [];
  let unclear = false;
  for (const element of list(section)) {
    if (!hasCurrentContent(element)) {
      // All of it is struck out. An opening here can still be the one a later end is about.
      const struck = isRow(element) ? element : {};
      if (list(struck[closedKey]).length === 0) waiting.push(...list(struck[openedKey]).filter((o) => isRow(o) && !inForce(o)));
      continue;
    }
    const all = list(element?.[openedKey]).filter((o) => hasCurrentContent(isRow(o) ? { ...o, nrWpisuWykr: null } : o));
    const openings = all.filter(isRow);
    const closings = currentEntries(element?.[closedKey]);
    ends.push(...closings);
    if (openings.length < all.length || (closings.length === 0 && !openings.some(inForce))) unclear = true;
    if (closings.length > 0 && [...openings, ...closings].some((e) => !Number.isFinite(entryNumber(e)))) { unclear = true; continue; }
    const own = pair(openings, closings);
    waiting.push(...own.rest);
    for (const end of own.loose) {
      if (openings.some((o) => entryNumber(o) <= entryNumber(end))) unclear = true;
      else loose.push(end);
    }
    if (own.undecided.size > 0) unclear = true;
  }
  const elsewhere = pair(waiting, [...loose, ...extraEnds]);
  return {
    open: elsewhere.rest.filter(inForce), ends: [...ends, ...extraEnds],
    unclear: unclear || elsewhere.undecided.size > 0, looseEnds: elsewhere.loose,
  };
}

/**
 * `section4` is read only for a refused bankruptcy petition. `name` is the
 * current registered name: when it still says that a case runs and no entry
 * does, the answer is unclear.
 */
export function polishLegalSituation(section6: unknown, section4?: unknown, name?: string | null): LegalSituation {
  const found: LegalSituation[] = [];
  const petitions = currentEntries(isRow(section4) ? section4[PL_PETITIONS] : null);
  const refusals = petitions.filter((e) => hasCurrentContent(e?.oddalenieWnioskuOUpadlosc));
  if (refusals.length > 0) {
    found.push({
      ...UNCLEAR, term: "oddalenie wniosku o ogłoszenie upadłości",
      description: "a bankruptcy petition refused because the assets do not cover the costs of the case",
    });
  }
  // A temporary administrator appointed on a petition, for one, or a kind of entry this tool does not know.
  if (petitions.some((e) => !isRow(e) || otherKeys(e, ["oddalenieWnioskuOUpadlosc"]).length > 0)
    || (isRow(section4) ? otherKeys(section4, [...Object.keys(PL_SECTION4_DEBTS), PL_PETITIONS]).length > 0 : hasCurrentContent(section4))
    || Object.entries(PL_SECTION4_DEBTS).some(([key, known]) =>
      currentEntries(isRow(section4) ? section4[key] : null).some((debt) => !isRow(debt) || otherKeys(debt, known).length > 0))) found.push(UNCLEAR);
  if (!isRow(section6)) {
    if (hasCurrentContent(section6)) found.push(UNCLEAR);
    return mostSevere(found) ?? { category: "unknown", description: "the register extract had no section on liquidation and bankruptcy" };
  }
  const s = section6;
  let ended = false;
  for (const [element, known] of Object.entries(PL_ELEMENTS)) {
    for (const block of currentEntries(s[element])) {
      if (!isRow(block)) { found.push(UNCLEAR); continue; }
      const other = otherKeys(block, known);
      if (other.includes("uchylenieUkladu")) {
        found.push({ ...UNCLEAR, description: "an entry on the revocation of an arrangement with creditors", term: "uchylenie układu" });
      } else if (other.length > 0) found.push(UNCLEAR);
      for (const key of known.filter((k) => Object.hasOwn(PL_ROWS, k))) {
        if (currentEntries(block[key]).some((row) => !isRow(row) || otherKeys(row, PL_ROWS[key]).length > 0)) found.push(UNCLEAR);
      }
    }
  }
  const settle = (p: Proceedings, earlier: string, term: string, leavesTrading: (end: any) => boolean) => {
    const unsettled = p.ends.filter((end) => !leavesTrading(end));
    if (unsettled.length > 0) {
      const how = unsettled.some((end) => PL_DISCONTINUED.test(endText(end)))
        ? "discontinued, not completed"
        : "recorded as ended, but not in a way that settles whether the company still trades";
      found.push({ ...UNCLEAR, description: `${earlier} ${how}`, term });
    }
    if (p.unclear) found.push({ ...UNCLEAR, term });
    ended ||= p.ends.length > 0;
  };

  const bankruptcy = openProceedings(s.postepowanieUpadlosciowe, "informacjaOOgloszeniuUpadlosci", "opisZakonczeniaProcesuUpadlosci");
  if (bankruptcy.open.length > 0) found.push({ category: "bankruptcy", description: "bankruptcy", term: "postępowanie upadłościowe" });
  settle(bankruptcy, "an earlier bankruptcy case that was", "postępowanie upadłościowe", isApproved);

  const liquidation = openProceedings(s.likwidacja, "otwarcieLikwidacji", "zakonczenieLikwidacji");
  if (liquidation.open.length > 0) found.push({ category: "liquidation", description: "in liquidation", term: "likwidacja" });
  // A finished liquidation is followed by removal, so a company still registered after one is not a going concern.
  if (liquidation.unclear || liquidation.ends.length > 0) found.push({ ...UNCLEAR, term: "likwidacja" });

  // The register files arrangement proceedings of both the old and the new law here, and
  // also the approval of an arrangement for a case opened in the restructuring element
  // (seen on a live extract, by the same court under another case number), and approval
  // ends a restructuring (article 324 of the Restructuring Law).
  const arrangement = openProceedings(s.postepowanieUkladowe, "otwarciePostepowaniaUkladowego", "zakonczeniePostepowaniaUkladowego");
  const restructuring = openProceedings(s[PL_RESTRUCTURING], PL_RESTRUCTURING_OPENED, PL_RESTRUCTURING_CLOSED, arrangement.looseEnds);
  if (arrangement.open.length > 0) {
    found.push({ category: "reorganisation", description: "in arrangement proceedings with creditors", term: "postępowanie układowe" });
  }
  const kindOf = (opening: any): string => flat(String(opening?.rodzajPostepowania ?? ""));
  const knownKind = (opening: any): boolean => PL_RESTRUCTURING_KINDS.has(kindOf(opening));
  for (const opening of restructuring.open.filter(knownKind)) {
    found.push(kindOf(opening) === PL_ORDERLY_LIQUIDATION
      ? { category: "liquidation", description: "in orderly liquidation", term: "uporządkowana likwidacja" }
      : { category: "reorganisation", description: "in restructuring proceedings", term: "postępowanie restrukturyzacyjne" });
  }
  if (currentEntries(s[PL_RESTRUCTURING]).some((block) => !currentEntries(block?.[PL_RESTRUCTURING_OPENED]).every(knownKind))) {
    found.push({ ...UNCLEAR, term: "postępowanie restrukturyzacyjne" });
  }
  settle(arrangement, "earlier arrangement proceedings that were", "postępowanie układowe", (end) =>
    isApproved(end) || (openedBefore2016(s.postepowanieUkladowe) && isCompleted(end, str(name))));
  settle(restructuring, "earlier restructuring proceedings that were", "postępowanie restrukturyzacyjne", isApproved);
  if (bankruptcy.looseEnds.length > 0 || restructuring.looseEnds.length > 0) found.push(UNCLEAR);

  for (const block of currentEntries(s.rozwiazanieUniewaznienie)) {
    const entries = currentEntries(block?.okreslenieOkolicznosci);
    if (entries.length === 0) found.push({ ...UNCLEAR, term: "rozwiązanie lub unieważnienie" });
    for (const entry of entries) {
      found.push(PL_DISSOLVED.has(flat(String(entry?.okreslenieOkolicznosci ?? "")))
        ? { category: "dissolution", description: "dissolved, not yet removed from the register", term: "rozwiązanie" }
        : UNCLEAR);
    }
  }

  for (const block of currentEntries(s.polaczeniePodzialPrzeksztalcenie)) {
    // The free text beside the kind names other companies and is not read, so the kind must be there.
    const kinds = currentEntries(block?.okreslenieOkolicznosci);
    if (kinds.length === 0 || kinds.some((e) => !PL_HARMLESS_MERGERS.has(flat(String(e?.okreslenieOkolicznosci ?? ""))))) {
      found.push({ ...UNCLEAR, term: "połączenie, podział lub przekształcenie" });
    }
  }

  for (const [key, value] of Object.entries(s)) {
    if (Object.hasOwn(PL_ELEMENTS, key) || !hasCurrentContent(value)) continue;
    const known = PL_DESCRIBED.find(([prefix]) => key.startsWith(prefix));
    found.push(known ? { ...UNCLEAR, description: known[1], term: known[2] } : UNCLEAR);
  }

  const nameWords = wordsOf(plain(name ?? ""));
  const inName = PL_NAME_WORDS[PL_NAME_MARKERS.map((marker) => nameWords.match(marker)?.[1]).find(Boolean) ?? ""];
  if (inName) {
    found.push({
      ...UNCLEAR, term: `w ${inName[0]}`,
      description: `the registered name still says "w ${inName[0]}" (in ${inName[1]}), but the register data shows no open proceeding`,
    });
  }

  // A resumption ends a suspension as an end does a case, and only when it gives a date.
  // Read last: a suspension is milder than every other unsettled entry.
  const suspension = openProceedings(s.zawieszenieWznowienie, "dataZawieszenia", "dataWznowienia");
  if (suspension.unclear || suspension.looseEnds.length > 0
    || suspension.ends.some((e) => !PL_DATE.test(String(e?.dataWznowienia ?? "").trim()))) {
    found.push({ ...UNCLEAR, term: "zawieszenie działalności" });
  }
  if (suspension.open.length > 0) found.push({ ...UNCLEAR, description: PL_SUSPENDED, term: "zawieszenie działalności" });
  return mostSevere(found) ?? (ended ? ENDED : NO_PROCEEDINGS);
}

// ─── Austria (Firmenbuch) ────────────────────────────────────────────────────

export interface AustrianLegalFact {
  code: string | null;
  date: string | null;
  reference: string | null;
  text: string | null;
}

type AustrianProceeding = "bankruptcy" | "reorganisation" | "insolvency";
type AustrianKind =
  | AustrianProceeding | "dissolved" | "liquidation"
  /** Recognised, and they leave the company trading. */
  | "harmless" | "continued" | `${AustrianProceeding} ended`
  /** They may undo another entry. They never lead to "active". */
  | "perhaps ended" | "perhaps continued"
  | "unclear";

/**
 * Texts are compared as a whole, piece by piece between semicolons, after the
 * wording is made plain: lower case, "ae" for "ä", no punctuation. A real entry
 * starts with the court's decision (as in the recorded extract: "Beschluss des Gerichtes  vom
 * 28.12.2022 36 S 5/18d", then the court's name); exactly that header is taken
 * off, then one more date and the paragraph of one of the two reasons below.
 *
 * The harmless texts were written from entries quoted in Austrian court decisions
 * (OGH 6 Ob 226/09y, 5 Ob 124/03, 6 Ob 242/11; OLG Wien 6 R 273/23, 6 R 244/23),
 * the ministry's sample extract and its list of kinds of legal facts. A company that
 * was merged into another ("als übertragende Gesellschaft") or converted into its
 * shareholder is not here: it is on its way out of the register.
 */
const AT_DAY = "\\d{1,2} \\d{1,2} \\d{4}";
const AT_COURT = "(?:(?:landes|handels)gericht (?:wien|korneuburg|krems an der donau|st poelten|wiener neustadt|eisenstadt|linz|wels|steyr|ried im innkreis|salzburg|innsbruck|feldkirch|klagenfurt|leoben)|landesgericht fuer zivilrechtssachen graz)";
const AT_HEADER = new RegExp(`^(?:beschluss des gerichtes vom ${AT_DAY} \\d{1,3} s \\d{1,5}/\\d{2}[a-z] )?(?:${AT_COURT} )?`);
const AT_RULING_DETAILS: readonly RegExp[] = [
  new RegExp(` (?:mit beschluss vom|am|vom) ${AT_DAY}(?= |$)`),
  / (?:gemaess|gem|nach) § ?(?:123b|152b)(?: abs \d)? io(?= |$)/,
];

const AT_FORM = "(?:gmbh(?: & co (?:kg|og))?|(?:ges|[a-z-]*gesellschaft) (?:m b h|mbh)|mbh|gesellschaft mit beschraenkter haftung|ag|aktiengesellschaft|kg|kommanditgesellschaft|og|offene gesellschaft|flexco|se|e gen|genossenschaft|privatstiftung)";
/**
 * Words that cannot be part of another company's name here, so that no statement
 * can pass as one. A name also ends at its first legal form; without that, a long
 * text could be split in too many ways to try.
 */
const AT_NOT_A_NAME = "(?:der|die|das|den|dem|des|diese[rnsm]?|eine?[rnsm]?|mit|von|vom|zu[rm]?|unter|durch|infolge|wegen|nach|gemaess|aufgrund|beschluss|insolvent[a-z]*|schuldner[a-z]*|pleite|nichtig[a-z]*|abgelehnt|abgewiesen|ist|sind|wird|wurden?|hat|nicht|aufgeloest|aufgehoben|eroeffnet|angeordnet|bestellt|eingeleitet|eingestellt|abgewickelt|liquidiert|geloescht|loeschung|aufloesung|liqu?|liquidation|abwicklung|konkurs(?:verfahrens?|es)?|insolvenz(?:verfahrens?)?|(?:sanierungs|ausgleichs|reorganisations|restrukturierungs)verfahrens?|geschaeftsaufsicht|scheinunternehmen)";
const AT_NAME = `(?:(?!(?:${AT_NOT_A_NAME}|${AT_FORM}) )[^ ]+ ){1,12}${AT_FORM}(?= |$)`;
const AT_TOWN = "(?:wien|graz|linz|salzburg|innsbruck|klagenfurt(?: am woerthersee)?|villach|wels|st poelten|dornbirn|wiener neustadt|steyr|feldkirch|bregenz|leoben|krems(?: an der donau)?|eisenstadt|korneuburg|ried im innkreis)";
const AT_CONTRACT = "(?:gesellschaftsvertrag|satzung|erklaerung ueber die errichtung der gesellschaft|verschmelzungsvertrag|einbringungsvertrag|zusammenschlussvertrag|spaltungs- und uebernahmsvertrag|spaltungsplan)";
/** A resolution on its own does not say what was resolved: it can be the dissolution. */
const AT_RESOLUTION = `(?:(?:generalversammlungs|hauptversammlungs|gesellschafter|verschmelzungs)beschluss vom ${AT_DAY})`;
const AT_HARMLESS = `(?:${[
  `(?:nachtrag vom ${AT_DAY} zum )?${AT_CONTRACT}(?: vom ${AT_DAY})?(?: mit der ${AT_NAME})?`,
  `diese gesellschaft wurde als uebernehmende gesellschaft mit der ${AT_NAME}(?: fn \\d{1,6} ?[a-z])?(?: als uebertragende(?: ?[rn])? gesellschaft)? verschmolzen`,
  `sitz der uebertragenden gesellschaft (?:ist )?in ${AT_TOWN}`,
  `verschmelzung mit der ${AT_NAME}`,
  "aenderung (?:des gesellschaftsvertrage?s|der satzung) in (?:den |dem )?(?:punkt(?:en?)?|§§?) (?:\\d+|[ivxl]+)(?: (?:und )?(?:\\d+|[ivxl]+))*",
  `(?:firma|firmenwortlaut) geaendert in ${AT_NAME}`,
  "umwandlung in eine (?:aktiengesellschaft|gesellschaft mit beschraenkter haftung|flexible kapitalgesellschaft)",
  "haftungsausschluss gemaess § 38 abs 4 ugb",
].join("|")})`;
const AT_HARMLESS_WHOLE = new RegExp(`^(?:${AT_RESOLUTION} )*${AT_HARMLESS}(?: (?:${AT_RESOLUTION}|${AT_HARMLESS}))*$`);

/**
 * When a lifted case leaves the company trading. A Konkurs (or a case of an
 * unnamed kind) is lifted when the assets have been distributed or do not cover
 * the costs, as well as after an accepted plan or with the creditors' consent
 * (§§ 123a, 123b, 139 and 152b Insolvenzordnung), so the text must name one of
 * the last two. A lifted Sanierungsverfahren needs no reason.
 */
const AT_REASON = " (?:(?:nach|infolge|wegen|aufgrund|auf grund|durch) (?:(?:der |des |eines )?(?:rechtskraeftige[rnsm]? )?(?:bestaetigung (?:des |eines )?|bestaetigte[rnsm]? |angenommene[rnsm]? )?)(?:sanierungsplan|zwangsausgleich|ausgleich)(?:e?s)?|(?:nach|infolge|wegen|aufgrund|mit) (?:der )?(?:zustimmung|einverstaendnis) (?:der|aller) (?:konkurs|insolvenz)?glaeubiger)";
const AT_IS = "(?: (?:ist|wird|wurde))?";
const AT_RESCUE = "(?:sanierungs|ausgleichs|reorganisations|restrukturierungs)verfahren";
const lifted = (name: string, genitive: string, reason: string): RegExp =>
  new RegExp(`^(?:(?:(?:der|das) )?${name}${AT_IS}(?:${AT_REASON} aufgehoben| aufgehoben${AT_REASON}${reason ? "" : "| aufgehoben"})|aufhebung des ${genitive}(?:${AT_REASON})${reason ? "" : "?"})$`);
const AT_BODY = "(?:gesellschaft|genossenschaft|privatstiftung)";

/** Why a company is dissolved. Listed, not free words, so that no negation or lifting can hide between "ist" and "aufgelöst". */
const AT_CASE = "(?:konkurs|insolvenz|sanierungs)verfahrens";
const AT_WHY = `(?:${[
  "gemaess §§? ?\\d+[a-z]?(?: abs \\d+)?(?: (?:z|ziffer) \\d+)? (?:fbg|amtslg|gmbhg|aktg|ugb|geng|psg|io|ko)",
  `(?:infolge|durch|wegen|aufgrund|auf grund|nach|mit) (?:der |des |dem )?(?:rechtskraeftige[rnsm]? )?(?:${[
    `eroeffnung (?:des|eines) (?:${AT_CASE}|konkurses)`,
    `abweisung (?:des|eines) (?:(?:konkurs|insolvenz)?antrag(?:e?s)(?: auf eroeffnung (?:des|eines) (?:${AT_CASE}|konkurses))?|${AT_CASE}|konkurses)(?: mangels (?:(?:kostendeckenden|hinreichenden) )?vermoegens)?`,
    "gesellschafterbeschluss(?:es)?", "(?:general|haupt)versammlungsbeschluss(?:es)?", "beschluss(?:es)? der (?:gesellschafter|generalversammlung|hauptversammlung)",
    "kuendigung(?: (?:des|eines) gesellschafters)?", "tod(?:es)? (?:des|eines) gesellschafters", "zeitablaufs?", "ablaufs? der zeit",
  ].join("|")})`,
].join("|")})`;

const AT_SHAPES: ReadonlyArray<readonly [AustrianKind, RegExp]> = [
  ["harmless", AT_HARMLESS_WHOLE],
  ["bankruptcy", new RegExp(`^(?:(?:(?:der|das) )?konkurs(?:verfahren)?${AT_IS} eroeffnet|eroeffnung des konkurs(?:es|verfahrens)|bezeichnung des ${AT_RESCUE}s in (?:ein )?konkursverfahren geaendert|umwandlung (?:des ${AT_RESCUE}s )?in (?:ein(?:en)? )?konkurs(?:verfahren)?)$`)],
  ["reorganisation", new RegExp(`^(?:das )?${AT_RESCUE}(?: (?:mit|ohne) eigenverwaltung)?${AT_IS} (?:eroeffnet|eingeleitet)$`)],
  ["insolvency", new RegExp(`^(?:das )?insolvenzverfahren${AT_IS} eroeffnet$`)],
  ["bankruptcy ended", lifted("konkurs(?:verfahren)?", "konkurs(?:es|verfahrens)", "required")],
  ["insolvency ended", lifted("insolvenzverfahren", "insolvenzverfahrens", "required")],
  ["reorganisation ended", lifted(`${AT_RESCUE}(?: (?:mit|ohne) eigenverwaltung)?`, `${AT_RESCUE}s`, "")],
  ["continued", new RegExp(`^(?:die ${AT_BODY} (?:ist|wird|wurde) fortgesetzt|fortsetzung der ${AT_BODY})$`)],
  ["dissolved", new RegExp(`^(?:(?:(?:die |diese )?${AT_BODY} (?:ist |wurde )?)?(?:${AT_WHY} ){0,2}aufgeloest(?: ${AT_WHY}){0,2}(?: und (?:(?:befindet sich|ist) in (?:liquidation|abwicklung)|wird (?:abgewickelt|liquidiert)))?|aufloesung (?:der ${AT_BODY}|der ${AT_BODY} durch gesellschafterbeschluss|durch gesellschafterbeschluss))$`)],
  ["liquidation", new RegExp(`^(?:(?:(?:die|diese) ${AT_BODY} (?:befindet sich|ist) )?in (?:liquidation|abwicklung)|liquidation|abwicklung|die ${AT_BODY} wird (?:abgewickelt|liquidiert)|(?:abwickler|liquidator)(?:in)? bestellt)$`)],
];
const AT_DISSOLUTION_DOUBT = /(?:^| )(?:nicht|kein|nie)|aufgehoben|aufhebung|behoben|behebung|widerruf|unwirksam|rueckgaengig/;
/** An entry about a dissolution that may say it was denied or lifted. It says nothing about an insolvency case. */
const doubtsDissolution = (text: string): boolean =>
  germanPlain(text).split(";").some((piece) => /aufloesung|aufgeloest/.test(piece) && AT_DISSOLUTION_DOUBT.test(piece));
/** Nothing was lifted or continued yet, so an opening beside such an entry still runs. */
const AT_NOT_DONE = /\bnicht|\bkein|antrag|rekurs|rechtsmittel|abgelehnt|abgewiesen|abweisung|einstweilig|vorlaeufig|ueberwach|eigenverwaltung/;

const germanPlain = (text: string): string =>
  text.normalize("NFC").toLowerCase().replace(/ö/g, "oe").replace(/ä/g, "ae").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[\s.,:()"'„“”»«]+/g, " ").trim();

/**
 * § 77a Insolvenzordnung lists what the court enters in the Firmenbuch: the
 * opening, a change from Sanierungs- to Konkursverfahren, the lifting, interim
 * measures before an opening, and a refusal to open. Entries stay current after
 * the lifting (they are deleted on request after five years), so an opening on
 * its own does not prove an open case. No public code table was reachable, so
 * the German text is read, not the code.
 * https://www.jusline.at/gesetz/io/paragraf/77a
 */
function austrianKinds(text: string): AustrianKind[] {
  const pieces = germanPlain(text).replace(AT_HEADER, "").split(";").map((piece) => piece.trim()).filter(Boolean);
  const kinds = pieces.map((piece): AustrianKind => {
    const said = piece.replace(new RegExp(`^${AT_RESOLUTION} `), "");
    const bare = AT_RULING_DETAILS.reduce((rest, detail) => rest.replace(detail, ""), ` ${said}`).trim();
    const shape = AT_SHAPES.find(([kind, whole]) => whole.test(kind === "harmless" ? piece : bare));
    if (shape) return shape[0];
    // An entry that is not recognised can still cast doubt on an opening or a dissolution.
    if (AT_NOT_DONE.test(piece)) return "unclear";
    if (/fortgesetzt|fortsetzung der/.test(piece)) return "perhaps continued";
    return /aufgehoben|aufhebung|eingestellt|einstellung/.test(piece) ? "perhaps ended" : "unclear";
  });
  if (kinds.length === 0) return ["unclear"];
  // One piece that is not recognised, and the others no longer settle that something is over.
  if (!kinds.some((kind) => kind === "unclear" || kind.startsWith("perhaps"))) return kinds;
  return kinds.map((kind) => (kind === "continued" ? "perhaps continued" : kind.endsWith(" ended") ? "perhaps ended" : kind));
}

/** "2018-01-12" and "20180112" both occur; null when there is no usable date. */
const dayKey = (date: string | null): string | null => {
  const digits = date?.replace(/\D/g, "") ?? "";
  return digits.length === 8 ? digits : null;
};

/** The company's own name while it is wound up, as "Muster GmbH in Liqu.": at the end, or beside the legal form. */
const AT_NAME_PROCEEDING = "((?:in|im) (?:liqu?|liquidation|abw|abwicklung|konkurs|insolvenz)|i l)";
const AT_NAME_MARKERS: readonly RegExp[] = [
  new RegExp(` ${AT_NAME_PROCEEDING}(?=$| ${AT_FORM}(?: |$))`), new RegExp(` ${AT_FORM} ${AT_NAME_PROCEEDING}(?= |$)`),
];

export interface AustrianContext {
  /** The STATUS text of a name-search hit; it is empty for an ordinary company. */
  searchMarker?: string | null;
  name?: string | null;
  /** The current officers' roles: a liquidator or an insolvency administrator is one too. */
  roles?: ReadonlyArray<{ role: string | null; start_date: string | null }>;
}

export function austrianLegalSituation(facts: readonly AustrianLegalFact[], context: AustrianContext = {}): {
  situation: LegalSituation;
  dissolved: boolean;
  /** Text of the register entry that decided the answer. */
  note: string | null;
} {
  const read = facts.filter((f) => f.text).flatMap((fact) => austrianKinds(fact.text as string).map((kind) => ({ fact, kind })));
  const ends = read.filter((r) => r.kind === "perhaps ended" || r.kind.endsWith(" ended"));
  /** Only a later end of the same kind in the same case closes an opening; any other later or same-day end leaves it unclear. */
  const isEnded = (opening: AustrianLegalFact, kind: AustrianProceeding): boolean | null => {
    const opened = dayKey(opening.date);
    const verdicts = ends.map((e) => {
      const end = dayKey(e.fact.date);
      if (opened !== null && end !== null && end < opened) return false;
      const settled = opened !== null && end !== null && end > opened && e.kind === `${kind} ended`
        && opening.reference !== null && opening.reference === e.fact.reference;
      return settled ? true : null;
    });
    return verdicts.includes(true) ? true : verdicts.includes(null) ? null : false;
  };

  const found: Array<LegalSituation & { note: string | null }> = [];
  const add = (situation: LegalSituation, fact: AustrianLegalFact) =>
    found.push({ ...situation, term: fact.text, code: fact.code, note: fact.text });
  const ended: AustrianLegalFact | null = ends[0]?.fact ?? null;
  const continued = read.some((r) => r.kind === "continued" || r.kind === "perhaps continued");
  const dissolution = read.find((r) => r.kind === "dissolved")?.fact ?? null;
  const undone = continued || facts.some((f) => f.text && doubtsDissolution(f.text));

  for (const { fact, kind } of read) {
    if (kind === "unclear" || kind.startsWith("perhaps")) add(UNCLEAR, fact);
    if (kind === "liquidation") add({ category: "liquidation", description: "in liquidation" }, fact);
    if (kind !== "bankruptcy" && kind !== "reorganisation" && kind !== "insolvency") continue;
    const over = isEnded(fact, kind);
    if (over === true) continue;
    // A company that was allowed to continue contradicts an opening with no recorded end.
    if (over === null || continued || kind === "insolvency") add(UNCLEAR, fact);
    else if (kind === "bankruptcy") add({ category: "bankruptcy", description: "bankruptcy proceedings opened" }, fact);
    else add({ category: "reorganisation", description: "in reorganisation proceedings" }, fact);
  }
  // A coded entry whose text is missing cannot be read, and it may be an insolvency.
  for (const fact of facts) if (!fact.text) add({ ...UNCLEAR, description: "a register entry with no text that can be read" }, fact);

  const said = (text: string): AustrianLegalFact => ({ code: null, date: null, reference: null, text });
  const WOUND_UP: LegalSituation = { category: "liquidation", description: "in liquidation" };
  if (context.searchMarker) {
    const kinds = austrianKinds(context.searchMarker);
    add(kinds.every((kind) => kind === "liquidation") ? WOUND_UP : UNCLEAR, said(context.searchMarker));
  }
  const nameWords = wordsOf(germanPlain(context.name ?? ""));
  const inName = AT_NAME_MARKERS.map((marker) => nameWords.match(marker)?.[1]).find(Boolean);
  // "I. L." can be initials; only at the end, after the legal form, is it the winding-up.
  const initials = inName === "i l" && !new RegExp(` ${AT_FORM} i l$`).test(nameWords);
  if (inName) add(initials || /konkurs|insolvenz/.test(inName) || continued ? UNCLEAR : WOUND_UP, said(context.name as string));
  for (const { role, start_date } of context.roles ?? []) {
    const plainRole = germanPlain(role ?? "");
    const administrator = /verwalter|reorganisationspruefer|restrukturierungsbeauftragt/.test(plainRole);
    if (!administrator && !/liquidator|abwickler/.test(plainRole)) continue;
    // The administrator of a lifted case stays listed, as the recorded extract shows.
    const since = dayKey(start_date);
    if (administrator && since !== null && ends.some((e) => e.kind.endsWith(" ended") && !e.kind.startsWith("perhaps") && (dayKey(e.fact.date) ?? "") >= since)) continue;
    add({ ...UNCLEAR, description: administrator ? "a current insolvency administrator, with no open proceeding on record" : "a current liquidator, with no liquidation on record" }, said(role as string));
  }
  if (dissolution) {
    add(undone ? UNCLEAR : { category: "dissolution", description: "dissolved, still registered while it is wound up" }, dissolution);
  }

  const decided = mostSevere(found);
  if (dissolution && !undone) return { situation: decided ?? UNCLEAR, dissolved: true, note: dissolution.text };
  if (decided) return { situation: decided, dissolved: false, note: found.find((f) => f.category === decided.category)?.note ?? null };
  if (ended) return { situation: { ...ENDED, term: ended.text, code: ended.code }, dissolved: false, note: ended.text };
  return { situation: NO_PROCEEDINGS, dissolved: false, note: null };
}

// ─── Risk narrative ──────────────────────────────────────────────────────────

const REGISTERS: Readonly<Record<string, string>> = {
  "danish-company-data": "Danish",
  "swedish-company-data": "Swedish",
  "polish-company-data": "Polish",
  "austrian-company-data": "Austrian",
  // Read through a data provider (lib/provider-company-status.ts), with the same output fields.
  "german-company-data": "German",
  "dutch-company-data": "Dutch",
  "portuguese-company-data": "Portuguese",
  "hungarian-company-data": "Hungarian",
  "luxembourgish-company-data": "Luxembourgish",
  "maltese-company-data": "Maltese",
  "romanian-company-data": "Romanian",
  "bulgarian-company-data": "Bulgarian",
  "cypriot-company-data": "Cypriot",
  "italian-company-data": "Italian",
};

export interface UnsettledFinding { severity: "high" | "medium"; finding: string; recommendation: string }

/**
 * What a risk narrative says when one of these tools answers "unknown"; null
 * for every other answer. It states what the register does list, so a company
 * registered as active is never called "not active". A gap in the source's
 * answer is medium, and so is a suspended business; any other entry that is
 * there but unsettled is high.
 */
export function unsettledRegisterFinding(checkName: string, result: any): UnsettledFinding | null {
  if (!Object.hasOwn(REGISTERS, checkName) || result?.status !== "unknown") return null;
  const register = `The ${REGISTERS[checkName]} register`;
  const registration = str(result.registration_status);
  const noRegistration = registration === null || registration === "unknown";
  const recommendation = "Review the official registry record before proceeding, to confirm that the company still trades.";

  if (result.legal_situation_category === "other") {
    const shown = str(result.legal_situation);
    const meaning = str(result.legal_situation_description);
    const entry = `an entry${shown ? ` ("${shown.slice(0, 200)}")` : ""}${
      meaning && meaning !== UNCLEAR.description ? `: ${meaning}` : " that does not settle whether the company still trades"}`;
    return {
      severity: meaning === PL_SUSPENDED ? "medium" : "high",
      finding: noRegistration ? `${register} shows ${entry}.` : `${register} lists the registration as ${registration}, with ${entry}.`,
      recommendation,
    };
  }
  return {
    severity: "medium",
    finding: noRegistration
      ? `${register} record does not say whether the company is still registered.`
      : `${register} lists the registration as ${registration}, but the record does not say whether the company is in bankruptcy or liquidation.`,
    recommendation,
  };
}

// ─── Shared ──────────────────────────────────────────────────────────────────

const SEVERITY: readonly LegalSituationCategory[] = ["bankruptcy", "liquidation", "dissolution", "reorganisation", "other"];

/** The entry that decides when a register shows several. */
function mostSevere(found: readonly LegalSituation[]): LegalSituation | null {
  for (const category of SEVERITY) {
    const hit = found.find((f) => f.category === category);
    if (hit) return { category: hit.category, description: hit.description, term: hit.term ?? null, code: hit.code ?? null };
  }
  return null;
}
