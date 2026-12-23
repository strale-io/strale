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
const DK_SUFFIX = /\b(?:i|under(?: frivillig)?) (likvidation|tvangsopløsning|rekonstruktion(?:sbehandling)?|konkurs)[\s.)]*$/i;

export function danishLegalSituation(data: Record<string, unknown>): LegalSituation {
  const flag = data.creditbankrupt;
  const code = data.creditstatus === null || data.creditstatus === undefined ? null : String(data.creditstatus).trim() || null;
  const suffix = str(data.name)?.match(DK_SUFFIX);
  const term = suffix ? suffix[0].trim() : null;
  const kind = suffix?.[1].toLowerCase();

  const saysBankrupt = flag === true || code === "3" || kind === "konkurs";
  const saysNotBankrupt = flag === false || code === "2";
  if (saysBankrupt && saysNotBankrupt) return { ...UNCLEAR, term, code };
  if (saysBankrupt) return { category: "bankruptcy", description: "bankruptcy", term, code };
  if (code !== null && code !== "2") return { ...UNCLEAR, term, code };
  if (kind === "likvidation") return { category: "liquidation", description: "in liquidation", term, code };
  if (kind === "tvangsopløsning") return { category: "liquidation", description: "in compulsory dissolution", term, code };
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
/**
 * An end by discontinuation (umorzenie) or by revoking the arrangement (uchylenie)
 * settles nothing: a court discontinues a bankruptcy when the assets do not cover
 * its costs, and a restructuring when no arrangement was reached (article 361 of
 * the Bankruptcy Law, articles 325 and 326 of the Restructuring Law).
 */
const PL_DISCONTINUED = /umorz|umarza|uchyl/i;
const PL_END_TEXT = ["opisSposobuZakonczeniaPostepowania", "opis"];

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

interface Proceedings { open: any[]; ended: boolean; discontinued: boolean; unclear: boolean; looseEnds: any[] }

/**
 * Openings with no recorded end. An end closes an opening in its own element,
 * else the earliest open one before it. `extraEnds` are ends the register filed
 * under another element.
 */
function openProceedings(section: unknown, openedKey: string, closedKey: string, extraEnds: any[] = []): Proceedings {
  const elements = currentEntries(section);
  let open: any[] = [];
  const looseEnds: any[] = [...extraEnds];
  const ends: any[] = [...extraEnds];
  let unclear = false;
  for (const element of elements) {
    const opened = currentEntries(element?.[openedKey]);
    const closed = currentEntries(element?.[closedKey]);
    ends.push(...closed);
    if (opened.length === 0 && closed.length === 0) unclear = true;
    if (opened.length > closed.length && closed.length > 0) unclear = true;
    if (opened.length > 0 && closed.length === 0) open.push(opened[opened.length - 1]);
    else if (opened.length === 0) looseEnds.push(...closed);
  }
  const entryNumber = (e: any) => Number(e?.nrWpisuWprow);
  open.sort((a, b) => entryNumber(a) - entryNumber(b));
  const unmatched: any[] = [];
  for (const end of looseEnds) {
    const index = open.findIndex((o) => entryNumber(o) <= entryNumber(end));
    if (index >= 0) { open = open.filter((_, i) => i !== index); continue; }
    if (open.length > 0) unclear = true;
    unmatched.push(end);
  }
  const discontinued = ends.some((e) => PL_END_TEXT.some((key) => PL_DISCONTINUED.test(String(e?.[key] ?? ""))));
  return { open, ended: ends.length > 0, discontinued, unclear, looseEnds: unmatched };
}

/** `section4` is read only for a refused bankruptcy petition. */
export function polishLegalSituation(section6: unknown, section4?: unknown): LegalSituation {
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
  const settle = (p: Proceedings, discontinued: string, term: string) => {
    if (p.discontinued) found.push({ ...UNCLEAR, description: discontinued, term });
    if (p.unclear) found.push({ ...UNCLEAR, term });
    ended ||= p.ended;
  };

  const bankruptcy = openProceedings(s.postepowanieUpadlosciowe, "informacjaOOgloszeniuUpadlosci", "opisZakonczeniaProcesuUpadlosci");
  if (bankruptcy.open.length > 0) found.push({ category: "bankruptcy", description: "bankruptcy", term: "postępowanie upadłościowe" });
  settle(bankruptcy, "an earlier bankruptcy case that was discontinued, not completed", "postępowanie upadłościowe");

  const liquidation = openProceedings(s.likwidacja, "otwarcieLikwidacji", "zakonczenieLikwidacji");
  if (liquidation.open.length > 0) found.push({ category: "liquidation", description: "in liquidation", term: "likwidacja" });
  // A finished liquidation is followed by removal, so a company still registered after one is not a going concern.
  if (liquidation.unclear || liquidation.ended) found.push({ ...UNCLEAR, term: "likwidacja" });

  // Arrangement proceedings under the law before 2016. The register also files the
  // approval of an arrangement here for a case opened in the restructuring element
  // (KRS 0000048341: opened as GR 6/2024, approved as GRp 3/2024 by the same court),
  // and approval ends a restructuring (article 324 of the Restructuring Law).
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
  settle(arrangement, "earlier arrangement proceedings that were discontinued or whose arrangement was revoked", "postępowanie układowe");
  settle(restructuring, "earlier restructuring proceedings that were discontinued or whose arrangement was revoked", "postępowanie restrukturyzacyjne");

  for (const entry of currentEntries(s.rozwiazanieUniewaznienie?.okreslenieOkolicznosci)) {
    found.push(/^\s*rozwiązanie(?!.*(?:uchyl|cofn))/i.test(String(entry?.okreslenieOkolicznosci ?? ""))
      ? { category: "dissolution", description: "dissolved, not yet removed from the register", term: "rozwiązanie" }
      : UNCLEAR);
  }

  // Each suspension has its own element, and its resumption date is filed beside it.
  for (const element of currentEntries(s.zawieszenieWznowienie)) {
    if (currentEntries(element?.dataWznowienia).length > 0) continue;
    found.push(currentEntries(element?.dataZawieszenia).length > 0
      ? { ...UNCLEAR, description: "business suspended", term: "zawieszenie działalności" } : UNCLEAR);
  }

  for (const [key, value] of Object.entries(s)) {
    if (PL_READ.has(key) || PL_NEUTRAL.has(key) || !hasCurrentContent(value)) continue;
    const known = PL_DESCRIBED.find(([prefix]) => key.startsWith(prefix));
    found.push(known ? { ...UNCLEAR, description: known[1], term: known[2] } : UNCLEAR);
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
  | "dissolved" | "continued" | "ended" | "bankruptcy" | "reorganisation" | "insolvency" | "liquidation" | "unclear" | "unrelated";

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
  // A merger or division names the other company, and that name can hold any of the words below.
  if (/verschmelz|spaltung|umwandlung|einbringung|uebernahmsvertrag|vermoegensuebernahme/.test(t) && !/eroeffn|konkursverf|sanierungsverf|insolvenzverf/.test(t)) return "unrelated";

  const insolvency = /insolven|konkurs|sanierungs|ausgleichsverf|restrukturierungsverf|zahlungsunfaeh|einstweilige[nr]? vorkehrung/.test(t);
  if (!insolvency) {
    if (!/liquidation|abwicklung/.test(t)) return "unrelated";
    return /beend|widerruf|aufgehoben/.test(t) ? "unclear" : "liquidation";
  }
  // Lifting an interim measure or the debtor's self-administration does not end the case itself.
  if (/einstweilig|vorlaeufig|ueberwach|eigenverwaltung (?:wird |wurde )?(?:entzogen|aufgehoben)|(?:entzug|entziehung|aufhebung) der eigenverwaltung/.test(t)) return "unclear";
  if (/aufgehoben|aufhebung|eingestellt|einstellung/.test(t)) {
    // "Mangels Vermögens" means the assets did not cover the costs. A text that also
    // names an opening may report either, so it settles nothing.
    return /mangels|eroeffn/.test(t) ? "unclear" : "ended";
  }
  if (/nicht ?eroeffn|mangels|abgewiesen|abweisung|zurueckgewiesen|zurueckgezogen|antrag(?:s|es)? auf/.test(t)) return "unclear";
  const bankruptcy = /konkurs/.test(t);
  const reorganisation = /sanierungs|ausgleichsverf|restrukturierungsverf/.test(t);
  if (/geaendert|aenderung/.test(t)) return /in (?:ein(?:en)? )?konkurs/.test(t) ? "bankruptcy" : "unclear";
  if (!/eroeffn/.test(t)) return "unclear";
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
  const ends = read.filter((r) => r.kind === "ended");
  const isEnded = (opening: AustrianLegalFact): boolean | null => {
    if (ends.length === 0) return false;
    const opened = dayKey(opening.date);
    const verdicts = ends.map((e) => {
      const end = dayKey(e.fact.date);
      if (opened === null || end === null) return null;
      if (end < opened) return false;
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
    if (kind === "unclear") add(UNCLEAR, fact);
    if (kind === "liquidation") add({ category: "liquidation", description: "in liquidation" }, fact);
    if (kind !== "bankruptcy" && kind !== "reorganisation" && kind !== "insolvency") continue;
    const over = isEnded(fact);
    if (over === true) { ended ??= fact; continue; }
    // A company that was allowed to continue contradicts an opening with no recorded end.
    if (over === null || continued || kind === "insolvency") add(UNCLEAR, fact);
    else if (kind === "bankruptcy") add({ category: "bankruptcy", description: "bankruptcy proceedings opened" }, fact);
    else add({ category: "reorganisation", description: "in reorganisation proceedings" }, fact);
  }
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
 * answer is medium; an entry that is there but unsettled is high.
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
      severity: "high",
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
