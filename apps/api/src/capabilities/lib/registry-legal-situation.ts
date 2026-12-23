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
 *  - after an ended proceeding the answer is "active" only when the text of the
 *    end is, as a whole, one of a short list of known texts. Words are never
 *    searched for in it: there is no end to the words that can undo an approval;
 *  - anything that cannot be read with confidence gives "unknown", never
 *    "active" and never "bankrupt".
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
const list = (value: unknown): any[] => (Array.isArray(value) ? value : value === null || value === undefined ? [] : [value]);

// ─── Denmark (CVR) ───────────────────────────────────────────────────────────

/**
 * The documentation linked in danish-company-data.ts: `creditbankrupt` is a
 * boolean that says whether the company is bankrupt; `creditstatus` is 1 (decree), 2 (decree
 * lifted) or 3 (bankrupt); fields are null when unavailable. No field covers
 * liquidation, but the Danish Companies Act requires the registered name to carry
 * "i likvidation", "under tvangsopløsning", "under rekonstruktionsbehandling"
 * or "under konkurs" while such a proceeding runs. The wording counts at the end
 * of the name or right before the legal form, whatever punctuation surrounds it.
 */
const DK_LEGAL_FORM = "(?:aps|a s|k s|p s|i s|s m b a|smba|a m b a|amba|f m b a|fmba|ivs|anpartsselskab|aktieselskab|iværksætterselskab|kommanditselskab|interessentskab|partnerselskab)";
const DK_MARKER = new RegExp(`(?:^| )((?:i|under) (?:frivillig )?(likvidation|tvangsopl(?:ø|oe?)sning|rekonstruktion(?:sbehandling)?|konkurs(?:behandling)?))(?=$| ${DK_LEGAL_FORM}(?: |$))`, "i");
/** Letters and digits only, one space between words: brackets, quotes and dashes around a marker drop out. */
const wordsOf = (text: string): string => text.normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function danishLegalSituation(data: Record<string, unknown>): LegalSituation {
  const flag = data.creditbankrupt;
  const code = data.creditstatus === null || data.creditstatus === undefined ? null : String(data.creditstatus).trim() || null;
  const marker = wordsOf(str(data.name) ?? "").match(DK_MARKER);
  const term = marker?.[1] ?? null;
  const kind = marker?.[2].toLowerCase();

  const saysBankrupt = flag === true || code === "3" || kind?.startsWith("konkurs");
  const saysNotBankrupt = flag === false || code === "2";
  if (saysBankrupt && saysNotBankrupt) return { ...UNCLEAR, term, code };
  if (saysBankrupt) return { category: "bankruptcy", description: "bankruptcy", term, code };
  if (code !== null && code !== "2") return { ...UNCLEAR, term, code };
  if (kind === "likvidation") return { category: "liquidation", description: "in liquidation", term, code };
  if (kind?.startsWith("tvang")) return { category: "liquidation", description: "in compulsory dissolution", term, code };
  if (kind?.startsWith("rekonstruktion")) return { category: "reorganisation", description: "in reconstruction proceedings", term, code };
  if (flag !== false) return { category: "unknown", description: "the register data does not say whether the company is bankrupt", term, code };
  return { ...(code === "2" ? ENDED : NO_PROCEEDINGS), term, code };
}

// ─── Sweden (Bolagsverket) ───────────────────────────────────────────────────

/**
 * The API block lists procedures that are "ongoing or [have] not been formally
 * finished" (docs/research/bolagsverket-hvd-swagger.json). Its examples name KK
 * (Konkurs) and LI (Likvidation); no full code list was found, so the Swedish
 * text is read too and anything else is unclear. `fel` marks a block that
 * Bolagsverket could not load.
 */
export function swedishLegalSituation(block: unknown): LegalSituation {
  if (block === null || block === undefined) return NO_PROCEEDINGS;
  const b = block as Record<string, unknown>;
  // One of Bolagsverket's own examples spells the key "pagande...".
  const entries = list(
    b.pagaendeAvvecklingsEllerOmstruktureringsforfarandeLista ?? b.pagandeAvvecklingsEllerOmstruktureringsforfarandeLista,
  ).filter((p) => p !== null && p !== undefined);

  const found = entries.map((p): LegalSituation => {
    const code = str(p.kod);
    const term = str(p.klartext);
    const text = term?.toLowerCase() ?? "";
    const at = { term, code };
    // A petition, a lifted or a finished procedure is not an open one.
    if (/ansök|häv[dt]|avsluta|avskriv|upphör|återkall|avslag|ogilla/.test(text)) return { ...UNCLEAR, ...at };
    if (code?.toUpperCase() === "KK" || /konkurs/.test(text)) return { category: "bankruptcy", description: "bankruptcy", ...at };
    if (code?.toUpperCase() === "LI" || /likvidation/.test(text)) return { category: "liquidation", description: "in liquidation", ...at };
    if (/rekonstruktion/.test(text)) return { category: "reorganisation", description: "in company reorganisation", ...at };
    return { ...UNCLEAR, ...at };
  });
  const decided = mostSevere(found);
  if (decided) return decided;
  if (b.fel) return { category: "unknown", description: "Bolagsverket could not load the list of ongoing procedures" };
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
 * extracts on the date above. Current content under any other inner key settles
 * nothing: `uchylenieUkladu`, the revocation of an arrangement, stood in the
 * restructuring element for two years before the company went bankrupt (KRS
 * 0000305753). Mergers, divisions and conversions are entries of an ordinary
 * going company.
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
/** Entries whose inner fields were not seen on a live record: described, never decided. */
const PL_DESCRIBED: ReadonlyArray<readonly [prefix: string, description: string, term: string]> = [
  ["likwidacjaPZ", "a liquidation entry whose details this tool does not read", "likwidacja"],
  ["zarzadKomisaryczny", "an entry on compulsory administration of the company", "zarząd komisaryczny"],
];
/** Lower case without accents, so composed, decomposed and unaccented spellings compare equal. */
const plain = (text: string): string => text.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
/** All text of an end beyond its dates and entry numbers. */
const endText = (end: any): string =>
  plain(Object.entries(end ?? {}).filter(([key]) => !/^(?:nrWpisu|data)/.test(key)).map(([, v]) => (typeof v === "string" ? v : v === null ? "" : JSON.stringify(v))).join(" "));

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
  "zakonczenie przez zatwierdzenie ukladu", // KRS 0000413997, 0000305753
  "postanowienie o zatwierdzeniu ukladu", // KRS 0000048341
  "postanowienie zakonczenie postepowania upadlosciowego w zwiazku z prawomocnym zatwierdzeniem ukladu", // KRS 0000184276
]);
/** Arrangement proceedings under the law before 2016 that a court declared completed (KRS 0000047877). */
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
/** The Restructuring Law applies from 2016-01-01, and its cases are filed in the arrangement element too (KRS 0000013785, 0000053415). */
const openedBefore2016 = (section: unknown): boolean => {
  const openings = list(section).flatMap((element) => list(element?.otwarciePostepowaniaUkladowego));
  return openings.length > 0 && openings.every((o) => Number(String(o?.dataNadaniaKlauzuliWykonalnosci ?? "").match(/^\d{2}\.\d{2}\.(\d{4})$/)?.[1] ?? 9999) < 2016);
};
/** Picks the wording of the description only; the status is unknown either way. */
const PL_DISCONTINUED = /umorz|umarza/;

/**
 * Bankruptcy Law and Restructuring Law: the name carries one of these while the
 * case runs. It counts at the end of the name or right before the legal form;
 * "poradnictwo w likwidacji szkód" is a line of business.
 */
const PL_NAME_MARKER = /(?:^| )w (?:stanie )?(upadlosci|likwidacji|restrukturyzacji)(?: (?:likwidacyjnej|ukladowej|z mozliwoscia zawarcia ukladu))?(?=$| (?:spolka|spoldzielnia|fundacja|stowarzyszenie|s a|sa|sp|s k a|ska|p s a|psa|spzoo)(?: |$))/;
const PL_NAME_WORDS: Readonly<Record<string, readonly [polish: string, english: string]>> = {
  upadlosci: ["upadłości", "bankruptcy"], likwidacji: ["likwidacji", "liquidation"], restrukturyzacji: ["restrukturyzacji", "restructuring"],
};
const PL_SUSPENDED = "business suspended";

/** Does a value hold anything beyond entry numbers that is not struck out? */
function hasCurrentContent(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (Array.isArray(value)) return value.some(hasCurrentContent);
  if (typeof value === "object") {
    if ((value as any).nrWpisuWykr) return false;
    return Object.entries(value).some(([key, v]) => !key.startsWith("nrWpisu") && hasCurrentContent(v));
  }
  return String(value).trim() !== "";
}
const currentEntries = (value: unknown): any[] => list(value).filter(hasCurrentContent);

interface Proceedings { open: any[]; ends: any[]; unclear: boolean; looseEnds: any[] }

/** NaN when the number is missing, empty or not above zero. */
const entryNumber = (e: any): number => {
  const n = Number(e?.nrWpisuWprow);
  return n > 0 && Number.isFinite(n) ? n : Number.NaN;
};

/**
 * Openings with no recorded end. Entries are numbered in the order they were
 * made, so an end closes an opening only when its number is the same or higher
 * (KRS 0000053415: the end of a first case is entry 63, the opening of the
 * bankruptcy that still runs is entry 64). An end belongs to the last opening
 * in its own element that was in force when it was entered, struck out later or
 * not. When its element holds no earlier opening, it belongs to the earliest
 * open one elsewhere. `extraEnds` are ends the register filed under another
 * element.
 *
 * An end that holds only entry numbers is an empty form field, not an end: it
 * stands beside open bankruptcies (KRS 0000034143).
 */
function openProceedings(section: unknown, openedKey: string, closedKey: string, extraEnds: any[] = []): Proceedings {
  let open: any[] = [];
  let unclear = false;
  const ends: any[] = [];
  const loose: any[] = [];
  for (const element of currentEntries(section)) {
    const openings = list(element?.[openedKey]).filter((o) => hasCurrentContent({ ...o, nrWpisuWykr: null }));
    const closings = currentEntries(element?.[closedKey]).sort((a, b) => entryNumber(a) - entryNumber(b));
    ends.push(...closings);
    if (closings.length === 0 && openings.every((o) => o.nrWpisuWykr)) unclear = true;
    if (closings.length > 0 && [...openings, ...closings].some((e) => !Number.isFinite(entryNumber(e)))) { unclear = true; continue; }
    const closed = new Set<any>();
    for (const end of closings) {
      const earlier = openings.filter((o) => entryNumber(o) <= entryNumber(end));
      if (earlier.length === 0) { loose.push(end); continue; }
      const last = earlier
        .filter((o) => !closed.has(o) && (!o.nrWpisuWykr || Number(o.nrWpisuWykr) >= entryNumber(end)))
        .sort((a, b) => entryNumber(b) - entryNumber(a))[0];
      if (last) closed.add(last);
    }
    const running = openings.filter((o) => !o.nrWpisuWykr && !closed.has(o));
    // Fewer ends than openings before them: the register does not say which one ended.
    const undecided = running.filter((o) => closings.some((end) => entryNumber(end) >= entryNumber(o)));
    if (undecided.length > 0) unclear = true;
    const after = running.filter((o) => !undecided.includes(o));
    if (after.length > 0) open.push(after[after.length - 1]);
  }
  open.sort((a, b) => entryNumber(a) - entryNumber(b));
  const looseEnds: any[] = [];
  for (const end of [...loose, ...extraEnds]) {
    const hit = open.find((o) => entryNumber(o) <= entryNumber(end));
    if (hit) open = open.filter((o) => o !== hit);
    else looseEnds.push(end);
  }
  return { open, ends: [...ends, ...extraEnds], unclear, looseEnds };
}

/**
 * `section4` is read only for a refused bankruptcy petition. `name` is the
 * current registered name: when it still says that a case runs and no entry
 * does, the answer is unclear (KRS 0000048341).
 */
export function polishLegalSituation(section6: unknown, section4?: unknown, name?: string | null): LegalSituation {
  const found: LegalSituation[] = [];
  const refusals = list((section4 as any)?.zabezpieczenieMajatkuOddalenieWnioskuOUpadlosc)
    .filter((e) => hasCurrentContent(e?.oddalenieWnioskuOUpadlosc));
  if (refusals.length > 0) {
    found.push({
      ...UNCLEAR, term: "oddalenie wniosku o ogłoszenie upadłości",
      description: "a bankruptcy petition refused because the assets do not cover the costs of the case",
    });
  }
  if (section6 === null || typeof section6 !== "object" || Array.isArray(section6)) {
    return mostSevere(found) ?? { category: "unknown", description: "the register extract had no section on liquidation and bankruptcy" };
  }
  const s = section6 as Record<string, any>;
  let ended = false;
  for (const [element, known] of Object.entries(PL_ELEMENTS)) {
    for (const block of currentEntries(s[element])) {
      const other = Object.keys(Object(block)).filter((key) => !key.startsWith("nrWpisu") && !known.includes(key) && hasCurrentContent(block[key]));
      if (other.includes("uchylenieUkladu")) {
        found.push({ ...UNCLEAR, description: "an entry on the revocation of an arrangement with creditors", term: "uchylenie układu" });
      } else if (other.length > 0 || typeof block !== "object") found.push(UNCLEAR);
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
  // (KRS 0000048341: opened as GR 6/2024, approved as GRp 3/2024 by the same court),
  // and approval ends a restructuring (article 324 of the Restructuring Law). That
  // company's name still says "w restrukturyzacji", so the name check above applies.
  const arrangement = openProceedings(s.postepowanieUkladowe, "otwarciePostepowaniaUkladowego", "zakonczeniePostepowaniaUkladowego");
  const restructuring = openProceedings(s[PL_RESTRUCTURING], PL_RESTRUCTURING_OPENED, PL_RESTRUCTURING_CLOSED, arrangement.looseEnds);
  if (arrangement.open.length > 0) {
    found.push({ category: "reorganisation", description: "in arrangement proceedings with creditors", term: "postępowanie układowe" });
  }
  for (const opening of restructuring.open) {
    found.push(/likwidacj/i.test(String(opening?.rodzajPostepowania ?? ""))
      ? { category: "liquidation", description: "in orderly liquidation", term: "uporządkowana likwidacja" }
      : { category: "reorganisation", description: "in restructuring proceedings", term: "postępowanie restrukturyzacyjne" });
  }
  settle(arrangement, "earlier arrangement proceedings that were", "postępowanie układowe", (end) =>
    isApproved(end) || (openedBefore2016(s.postepowanieUkladowe) && isCompleted(end, str(name))));
  settle(restructuring, "earlier restructuring proceedings that were", "postępowanie restrukturyzacyjne", isApproved);

  for (const block of currentEntries(s.rozwiazanieUniewaznienie)) {
    const entries = currentEntries(block?.okreslenieOkolicznosci);
    if (entries.length === 0) found.push({ ...UNCLEAR, term: "rozwiązanie lub unieważnienie" });
    for (const entry of entries) {
      found.push(/^\s*rozwiązanie(?![\s\S]*(?:uchyl|cofn))/i.test(String(entry?.okreslenieOkolicznosci ?? ""))
        ? { category: "dissolution", description: "dissolved, not yet removed from the register", term: "rozwiązanie" }
        : UNCLEAR);
    }
  }

  for (const [key, value] of Object.entries(s)) {
    if (Object.hasOwn(PL_ELEMENTS, key) || !hasCurrentContent(value)) continue;
    const known = PL_DESCRIBED.find(([prefix]) => key.startsWith(prefix));
    found.push(known ? { ...UNCLEAR, description: known[1], term: known[2] } : UNCLEAR);
  }

  const inName = PL_NAME_WORDS[wordsOf(plain(name ?? "")).match(PL_NAME_MARKER)?.[1] ?? ""];
  if (inName) {
    found.push({
      ...UNCLEAR, term: `w ${inName[0]}`,
      description: `the registered name still says "w ${inName[0]}" (in ${inName[1]}), but the register data shows no open proceeding`,
    });
  }

  // Each suspension has its own element, and its resumption date is filed beside it.
  // Read last: a suspension is milder than every other unsettled entry.
  const suspensions = currentEntries(s.zawieszenieWznowienie).filter((e) => currentEntries(e?.dataWznowienia).length === 0);
  if (suspensions.some((e) => currentEntries(e?.dataZawieszenia).length === 0)) found.push(UNCLEAR);
  if (suspensions.some((e) => currentEntries(e?.dataZawieszenia).length > 0)) {
    found.push({ ...UNCLEAR, description: PL_SUSPENDED, term: "zawieszenie działalności" });
  }
  return mostSevere(found) ?? (ended ? ENDED : NO_PROCEEDINGS);
}

// ─── Austria (Firmenbuch) ────────────────────────────────────────────────────

export interface AustrianLegalFact {
  code: string | null;
  date: string | null;
  reference: string | null;
  text: string | null;
}

type AustrianKind =
  | "dissolved" | "continued" | "perhaps continued" | "ended" | "ended, reason unclear" | "ended or opened" | "bankruptcy" | "reorganisation" | "insolvency" | "liquidation" | "unclear" | "unrelated";

/**
 * When a lifted case leaves the company trading. A Konkurs (or a case of an
 * unnamed kind) is lifted when the assets have been distributed or do not cover
 * the costs, as well as after an accepted plan or with the creditors' consent
 * (§§ 123a, 123b, 139 and 152b Insolvenzordnung), so the text must name one of
 * the last two. The text must match as a whole once the court, one date and the
 * paragraph of those two reasons are taken out; every other text is unclear.
 */
const AT_RULING_DETAILS: readonly RegExp[] = [
  /^(?:(?:landes|handels)gericht (?:wien|korneuburg|krems an der donau|st poelten|wiener neustadt|eisenstadt|linz|wels|steyr|ried im innkreis|salzburg|innsbruck|feldkirch|klagenfurt|leoben)|landesgericht fuer zivilrechtssachen graz) /,
  / (?:mit beschluss vom|am|vom) \d{1,2} \d{1,2} \d{4}(?= |$)/,
  / (?:gemaess|gem|nach) § ?(?:123b|152b)(?: abs \d)? io(?= |$)/,
];
const AT_REASON = " (?:(?:nach|infolge|wegen|aufgrund|auf grund|durch) (?:(?:der |des |eines )?(?:rechtskraeftige[rnsm]? )?(?:bestaetigung (?:des |eines )?|bestaetigte[rnsm]? |angenommene[rnsm]? )?)(?:sanierungsplan|zwangsausgleich|ausgleich)(?:e?s)?|(?:nach|infolge|wegen|aufgrund|mit) (?:der )?(?:zustimmung|einverstaendnis) (?:der|aller) (?:konkurs|insolvenz)?glaeubiger)";
const AT_LIFTED = "(?: (?:ist|wird|wurde))?";
const AT_UNNAMED = "(?:konkurs|konkursverfahren|insolvenzverfahren)", AT_RESCUE = "(?:sanierungs|ausgleichs|reorganisations|restrukturierungs)verfahren(?: (?:mit|ohne) eigenverwaltung)?";
const AT_ENDED: readonly RegExp[] = [
  new RegExp(`^(?:(?:der|das) )?${AT_UNNAMED}${AT_LIFTED}${AT_REASON} aufgehoben$`),
  new RegExp(`^(?:(?:der|das) )?${AT_UNNAMED}${AT_LIFTED} aufgehoben${AT_REASON}$`),
  new RegExp(`^aufhebung des (?:konkurses|konkursverfahrens|insolvenzverfahrens)${AT_REASON}$`),
  new RegExp(`^(?:das )?${AT_RESCUE}${AT_LIFTED}(?:${AT_REASON})? aufgehoben$`),
  new RegExp(`^(?:das )?${AT_RESCUE}${AT_LIFTED} aufgehoben${AT_REASON}$`),
  new RegExp(`^aufhebung des (?:sanierungs|ausgleichs|reorganisations|restrukturierungs)verfahrens(?:${AT_REASON})?$`),
];
const AT_CONTINUED = /^(?:die gesellschaft (?:ist|wird|wurde) fortgesetzt|fortsetzung der gesellschaft)$/;
/** Nothing was lifted or continued yet, so an opening beside such an entry still runs. Never a reason for "active". */
const AT_NOT_DONE = /\bnicht|\bkein|antrag|rekurs|rechtsmittel|abgelehnt|abgewiesen|abweisung/;

/**
 * § 77a Insolvenzordnung lists what the court enters in the Firmenbuch: the
 * opening, a change from Sanierungs- to Konkursverfahren, the lifting, interim
 * measures before an opening, and a refusal to open. Entries stay current after
 * the lifting (they are deleted on request after five years), so an opening on
 * its own does not prove an open case. No public code table was reachable, so
 * the German text is read, not the code.
 * https://www.jusline.at/gesetz/io/paragraf/77a
 */
function austrianKind(text: string): AustrianKind {
  const t = text.normalize("NFC").toLowerCase().replace(/ö/g, "oe").replace(/ä/g, "ae").replace(/ü/g, "ue").replace(/ß/g, "ss");
  const whole = AT_RULING_DETAILS.reduce((rest, detail) => rest.replace(detail, " "), t.replace(/[\s.,;:]+/g, " ").trim()).replace(/\s+/g, " ").trim();
  if (/gesellschaft[^.]*fortgesetzt|fortsetzung der gesellschaft/.test(t)) {
    return AT_CONTINUED.test(whole) ? "continued" : AT_NOT_DONE.test(t) ? "unclear" : "perhaps continued";
  }
  if (/aufgeloe?st/.test(t)) return "dissolved";
  if (/aufloesung der gesellschaft/.test(t)) return /widerruf|aufgehoben|aufhebung|antrag|nicht/.test(t) ? "unclear" : "dissolved";
  if (/nichtig(?:erklaerung|keit) der gesellschaft/.test(t)) return "unclear";
  if (/umwandlung[^.]* in (?:ein(?:en)? )?konkurs/.test(t)) return /antrag|aufgehoben|aufhebung|eingestellt|abgewiesen|abweisung/.test(t) ? "unclear" : "bankruptcy";
  // A merger or division names the other company, and that name can hold any of the words below.
  if (/verschmelz|spaltung|umwandlung|einbringung|uebernahmsvertrag|vermoegensuebernahme/.test(t) && !/eroeffn|konkursverf|sanierungsverf|insolvenzverf|konkurs[^.]*(?:aufgehoben|eingestellt)|aufhebung des konkurs/.test(t)) return "unrelated";

  const insolvency = /insolven|konkurs|sanierungs|ausgleichsverf|restrukturierungsverf|reorganisationsverf|zahlungsunfaeh|einstweilige[nr]? vorkehrung/.test(t);
  if (!insolvency) {
    if (!/liquidat|abwickl(?!ungsgesellschaft)/.test(t)) return "unrelated";
    return /beend|widerruf|aufgehoben|geloescht|abberufen/.test(t) ? "unclear" : "liquidation";
  }
  // The insolvency of a partner is not the company's own, though it can end a partnership.
  if (/gesellschafters|gesellschafterin|komplementaer|kommanditist/.test(t)) return "unclear";
  // Lifting an interim measure or the debtor's self-administration does not end the case itself.
  if (/einstweilig|vorlaeufig|ueberwach|eigenverwaltung (?:wird |wurde )?(?:entzogen|aufgehoben)|(?:entzug|entziehung|aufhebung) der eigenverwaltung/.test(t)) return "unclear";
  if (/aufgehoben|aufhebung|eingestellt|einstellung/.test(t)) {
    // A text that also names an opening may report either.
    if (/eroeffn|eingeleitet/.test(t)) return "ended or opened";
    if (AT_NOT_DONE.test(t)) return "unclear";
    return AT_ENDED.some((shape) => shape.test(whole)) ? "ended" : "ended, reason unclear";
  }
  if (/nicht ?eroeffn|mangels|abgewiesen|abweisung|zurueckgewiesen|zurueckgezogen|antrag(?:s|es)? auf/.test(t)) return "unclear";
  const bankruptcy = /konkurs/.test(t);
  const reorganisation = /sanierungs|ausgleichsverf|restrukturierungsverf|reorganisationsverf/.test(t);
  if (/geaendert|aenderung/.test(t)) return /in (?:ein(?:en)? )?konkurs/.test(t) ? "bankruptcy" : "unclear";
  if (!/eroeffn|eingeleitet/.test(t)) return "unclear";
  if (bankruptcy && reorganisation) return "unclear";
  return bankruptcy ? "bankruptcy" : reorganisation ? "reorganisation" : "insolvency";
}

/** "2018-01-12" and "20180112" both occur; null when there is no usable date. */
const dayKey = (date: string | null): string | null => {
  const digits = date?.replace(/\D/g, "") ?? "";
  return digits.length === 8 ? digits : null;
};

/** `searchMarker` is the STATUS text of a name-search hit; it is empty for an ordinary company. */
export function austrianLegalSituation(facts: readonly AustrianLegalFact[], searchMarker: string | null = null): {
  situation: LegalSituation;
  dissolved: boolean;
  /** Text of the register entry that decided the answer. */
  note: string | null;
} {
  const read = facts.filter((f) => f.text).map((f) => ({ fact: f, kind: austrianKind(f.text as string) }));
  const ends = read.filter((r) => r.kind === "ended" || r.kind === "ended, reason unclear" || r.kind === "ended or opened");
  const isEnded = (opening: AustrianLegalFact): boolean | null => {
    if (ends.length === 0) return false;
    const opened = dayKey(opening.date);
    const verdicts = ends.map((e) => {
      const end = dayKey(e.fact.date);
      if (opened === null || end === null) return null;
      if (end < opened) return false;
      if (e.kind === "ended or opened") return null;
      return opening.reference && e.fact.reference && opening.reference !== e.fact.reference ? null : true;
    });
    return verdicts.includes(true) ? true : verdicts.includes(null) ? null : false;
  };

  const found: Array<LegalSituation & { note: string | null }> = [];
  const add = (situation: LegalSituation, fact: AustrianLegalFact) =>
    found.push({ ...situation, term: fact.text, code: fact.code, note: fact.text });
  let ended: AustrianLegalFact | null = ends[0]?.fact ?? null;
  const continued = read.some((r) => r.kind === "continued" || r.kind === "perhaps continued");
  const dissolution = read.find((r) => r.kind === "dissolved")?.fact ?? null;

  for (const { fact, kind } of read) {
    if (kind === "unclear" || kind === "perhaps continued" || kind === "ended, reason unclear" || kind === "ended or opened") add(UNCLEAR, fact);
    if (kind === "liquidation") add({ category: "liquidation", description: "in liquidation" }, fact);
    if (kind !== "bankruptcy" && kind !== "reorganisation" && kind !== "insolvency") continue;
    const over = isEnded(fact);
    if (over === true) { ended ??= fact; continue; }
    // A company that was allowed to continue contradicts an opening with no recorded end.
    if (over === null || continued || kind === "insolvency") add(UNCLEAR, fact);
    else if (kind === "bankruptcy") add({ category: "bankruptcy", description: "bankruptcy proceedings opened" }, fact);
    else add({ category: "reorganisation", description: "in reorganisation proceedings" }, fact);
  }
  // A coded entry whose text is missing cannot be read, and it may be an insolvency.
  for (const fact of facts) if (!fact.text) add({ ...UNCLEAR, description: "a register entry with no text that can be read" }, fact);
  if (searchMarker) {
    const kind = austrianKind(searchMarker);
    const marker: AustrianLegalFact = { code: null, date: null, reference: null, text: searchMarker };
    add(kind === "liquidation" ? { category: "liquidation", description: "in liquidation" } : UNCLEAR, marker);
  }
  if (dissolution) {
    add(continued ? UNCLEAR : { category: "dissolution", description: "dissolved, still registered while it is wound up" }, dissolution);
  }

  const decided = mostSevere(found);
  if (dissolution && !continued) return { situation: decided ?? UNCLEAR, dissolved: true, note: dissolution.text };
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
