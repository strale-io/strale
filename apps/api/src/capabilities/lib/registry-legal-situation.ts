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
 * liquidation, but the Danish Companies Act requires the registered name to end
 * in "i likvidation", "under tvangsopløsning", "under rekonstruktionsbehandling"
 * or "under konkurs" while such a proceeding runs.
 */
const DK_SUFFIX = /\b(?:i|under)\s+(?:frivillig\s+)?(likvidation|tvangsopl(?:ø|oe?)sning|rekonstruktion(?:sbehandling)?|konkurs)[\s.,)"'”’»]*$/i;

export function danishLegalSituation(data: Record<string, unknown>): LegalSituation {
  const flag = data.creditbankrupt;
  const code = data.creditstatus === null || data.creditstatus === undefined ? null : String(data.creditstatus).trim() || null;
  const suffix = str(data.name)?.match(DK_SUFFIX);
  const term = suffix ? suffix[0].replace(/[\s.,)"'”’»]+$/, "").replace(/\s+/g, " ") : null;
  const kind = suffix?.[1].toLowerCase();

  const saysBankrupt = flag === true || code === "3" || kind === "konkurs";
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
/** Mergers, divisions and conversions: a company in one is still an ordinary going company. */
const PL_NEUTRAL: ReadonlySet<string> = new Set(["polaczeniePodzialPrzeksztalcenie"]);
const PL_READ: ReadonlySet<string> = new Set([
  "postepowanieUpadlosciowe", "likwidacja", "rozwiazanieUniewaznienie", "postepowanieUkladowe", "zawieszenieWznowienie", PL_RESTRUCTURING,
]);
/** Entries whose inner fields were not seen on a live record: described, never decided. */
const PL_DESCRIBED: ReadonlyArray<readonly [prefix: string, description: string, term: string]> = [
  ["likwidacjaPZ", "a liquidation entry whose details this tool does not read", "likwidacja"],
  ["zarzadKomisaryczny", "an entry on compulsory administration of the company", "zarząd komisaryczny"],
];
/** Lower case without accents, so composed, decomposed and unaccented spellings compare equal. */
const plain = (text: string): string => text.toLowerCase().replace(/ł/g, "l").normalize("NFD").replace(/\p{M}/gu, "").normalize("NFC");
const endText = (end: any): string =>
  plain([end?.opisSposobuZakonczeniaPostepowania, end?.opis].filter((t) => typeof t === "string").join(" ; "));

/**
 * What a recorded end says. An end leaves the company trading only when its
 * text states, in so many words, that the arrangement was approved, or that
 * arrangement proceedings under the law before 2016 were completed, and holds no
 * word that puts it in doubt. Every other text settles nothing, a missing one
 * included: a court discontinues a bankruptcy when the assets do not cover its
 * costs (article 361 of the Bankruptcy Law), a completed bankruptcy has
 * distributed the assets (article 368), and a restructuring also ends when the
 * arrangement is refused or none is reached (articles 324 to 326 of the
 * Restructuring Law).
 */
const PL_APPROVED = /\bzatwierdz(?:eni(?:e|u|em)|ajac\w*|ono|il\w*)\s+uklad(?:u|em)?\b|\buklad\s+(?:zostal\s+)?(?:prawomocnie\s+)?zatwierdzony\b/;
const PL_COMPLETED = /\bukonczeni\w+\s+postepowani|\bpostepowani[\s\S]*\bukonczone\b/;
const PL_DOUBT = /\bnie\b|\bnie(?:zatwierdz|ukoncz)|\bbrak|\bbez\b|oddal|niewazn|rozwiaz|zmian|umorz|umarza|uchyl|odmow|odmaw|wygas|odrzuc|cofn|wnios/;
const PL_DISCONTINUED = /umorz|umarza/;
const says = (phrase: RegExp, end: any): boolean => phrase.test(endText(end)) && !PL_DOUBT.test(endText(end));
const isApproved = (end: any): boolean => says(PL_APPROVED, end);
const isCompleted = (end: any): boolean => says(PL_COMPLETED, end);

/** Bankruptcy Law and Restructuring Law: the name carries one of these while the case runs. */
const PL_NAME_SUFFIX = /[\s(]w\s+(?:stanie\s+)?(upadlosci|likwidacji|restrukturyzacji)(?:\s+(?:likwidacyjnej|ukladowej|z mozliwoscia zawarcia ukladu))?[\s.,)"'”]*$/;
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
  const settle = (p: Proceedings, earlier: string, term: string, leavesTrading: (end: any) => boolean) => {
    const unsettled = p.ends.filter((end) => !leavesTrading(end));
    if (unsettled.length > 0) {
      const how = unsettled.some((end) => PL_DISCONTINUED.test(endText(end)))
        ? "discontinued, not completed"
        : unsettled.every(isCompleted)
          ? "recorded as completed, but without an approved arrangement"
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

  // Arrangement proceedings under the law before 2016. The register also files the
  // approval of an arrangement here for a case opened in the restructuring element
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
  settle(arrangement, "earlier arrangement proceedings that were", "postępowanie układowe", (end) => isApproved(end) || isCompleted(end));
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
    if (PL_READ.has(key) || PL_NEUTRAL.has(key) || !hasCurrentContent(value)) continue;
    const known = PL_DESCRIBED.find(([prefix]) => key.startsWith(prefix));
    found.push(known ? { ...UNCLEAR, description: known[1], term: known[2] } : UNCLEAR);
  }

  const inName = PL_NAME_WORDS[plain(str(name) ?? "").match(PL_NAME_SUFFIX)?.[1] ?? ""];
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
  | "dissolved" | "continued" | "ended" | "ended without a going concern" | "ended or opened" | "bankruptcy" | "reorganisation" | "insolvency" | "liquidation" | "unclear" | "unrelated";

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
  const t = text.toLowerCase().replace(/ö/g, "oe").replace(/ä/g, "ae").replace(/ü/g, "ue");
  if (/gesellschaft[^.]*fortgesetzt|fortsetzung der gesellschaft/.test(t)) return "continued";
  if (/aufgeloe?st/.test(t)) return "dissolved";
  if (/aufloesung der gesellschaft/.test(t)) return /widerruf|aufgehoben|aufhebung|antrag|nicht/.test(t) ? "unclear" : "dissolved";
  if (/nichtig(?:erklaerung|keit) der gesellschaft/.test(t)) return "unclear";
  if (/umwandlung[^.]* in (?:ein(?:en)? )?konkurs/.test(t)) return /antrag|aufgehoben|aufhebung|eingestellt|abgewiesen|abweisung/.test(t) ? "unclear" : "bankruptcy";
  // A merger or division names the other company, and that name can hold any of the words below.
  if (/verschmelz|spaltung|umwandlung|einbringung|uebernahmsvertrag|vermoegensuebernahme/.test(t) && !/eroeffn|konkursverf|sanierungsverf|insolvenzverf/.test(t)) return "unrelated";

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
    // Lifted for lack of assets, or after the assets were distributed: over, but nothing to
    // trade with. A bare paragraph number does not say which of the reasons applied.
    return /mangels|verteilung/.test(t) || (/§|paragra/.test(t) && !/plan|ausgleich|einverstaendnis/.test(t)) ? "ended without a going concern" : "ended";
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
  const ends = read.filter((r) => r.kind === "ended" || r.kind === "ended without a going concern" || r.kind === "ended or opened");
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
  const continued = read.some((r) => r.kind === "continued");
  const dissolution = read.find((r) => r.kind === "dissolved")?.fact ?? null;

  for (const { fact, kind } of read) {
    if (kind === "unclear" || kind === "ended without a going concern" || kind === "ended or opened") add(UNCLEAR, fact);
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
