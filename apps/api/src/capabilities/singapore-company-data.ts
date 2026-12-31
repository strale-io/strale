import { classifyNameMatch, foldDiacritics, nameCandidateRefusal } from "../lib/company-name-match.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { asUen, uensInText } from "../lib/singapore-uen.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { readsRegisterNumber } from "../lib/typed-register-number.js";
import { registerIdentifier } from "./lib/register-record.js";

/**
 * Singapore company data via the data.gov.sg CKAN datastore_search API.
 *
 * Free, monthly-refresh JSON, no signup required. Data is the
 * "Entities Registered with ACRA" dataset published by Singapore's
 * Accounting and Corporate Regulatory Authority on data.gov.sg under
 * the Singapore Open Data Licence (commercial reuse permitted with
 * attribution). ~2.1M records; covers active and deregistered
 * entities since the UEN was introduced.
 *
 * Replaces the prior Browserless scrape of opencorporates.com which
 * was a Tier-1 violation per DEC-20260428-A (superseded 2026-10-24 by
 * DEC-20261023-A, under which an aggregator is never lane item 5). This implementation is
 * `acquisition_method: direct_api`.
 */

const SG_DATASTORE_API = "https://data.gov.sg/api/action/datastore_search";
// Resource ID for "Entities Registered with ACRA".
const SG_RESOURCE_ID = "d_3f960c10fed6145404ca7b821f263b87";

/** How many companies a name search asks for. The source does not put the best match first. */
const NAME_SEARCH_LIMIT = 500;

interface SgRecord {
  uen: string;
  issuance_agency_desc: string | null;
  uen_status_desc: string | null;
  entity_name: string | null;
  entity_type_desc: string | null;
  uen_issue_date: string | null;
  reg_street_name: string | null;
  reg_postal_code: string | null;
}

interface DatastoreResponse {
  success: boolean;
  result: { records: SgRecord[]; total?: number };
}

async function callDatastore(params: Record<string, string>): Promise<DatastoreResponse["result"]> {
  const qs = new URLSearchParams({ resource_id: SG_RESOURCE_ID, ...params });
  const url = `${SG_DATASTORE_API}?${qs.toString()}`;
  const res = await fetch(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    if (res.status === 429) {
      throw new Error(
        "Singapore registry lookup is currently rate-limited (data.gov.sg). Please retry in a few seconds.",
      );
    }
    throw new Error(`data.gov.sg returned HTTP ${res.status}`);
  }
  const data = (await res.json()) as DatastoreResponse;
  if (!data.success) {
    throw new Error("data.gov.sg returned success=false");
  }
  // An answer without a list is a fault of the source. It does not say that nothing was found.
  if (!Array.isArray(data.result?.records)) {
    throw new Error("data.gov.sg returned an answer without a list of records");
  }
  return data.result;
}

async function lookupByUen(uen: string): Promise<SgRecord> {
  const filters = JSON.stringify({ uen });
  const { records } = await callDatastore({ filters, limit: "1" });
  // Only the record with this UEN is an answer; any other company is not.
  const record = records.find((r) => typeof r.uen === "string" && r.uen.trim().toUpperCase() === uen);
  if (!record) {
    throw new Error(`No Singapore entity found for UEN ${uen}.`);
  }
  return record;
}

/** Far longer than any registered name, and short enough for the patterns below. */
const MAX_INPUT_LENGTH = 300;

/**
 * Where the source reads a sign as part of a word: "/" inside one ("A/S",
 * "24/7"), "-" or "+" before a digit ("TOK3D-1", "N+1"), and "-" in a web
 * address ("MY-SHOP.COM"). It does not find these words without the sign.
 */
const SIGN_IN_WORD_RE = /[\p{L}\p{N}]\/[\p{L}\p{N}]|[-+]\p{N}|-[^.]*\.[\p{L}\p{N}]|\.[\p{L}\p{N}][^-]*-/u;

/**
 * The words to search for: without the legal form, which the register writes in
 * several ways ("LIMITED" does not find "LTD."), without accents, and without
 * the signs that only separate words, some of which the search does not accept.
 * "And" and "Company" go too, as the register may have "&" and "CO.". Dots
 * stay: "J.D." is one word there.
 */
function searchWords(name: string): string {
  const words = foldDiacritics(name.toLowerCase())
    .replace(/\b(pte|private)\.(?=(?:ltd|limited)\b)/g, "$1 ")
    .split(/[^\p{L}\p{N}.\/+-]+/u)
    .flatMap((part) => (SIGN_IN_WORD_RE.test(part) ? [part] : part.split(/[\/+-]+/)))
    .filter(Boolean);
  while (words.length > 1 && /^(pte|private|ltd|limited|llp|lp)\.?$/.test(words.at(-1)!)) words.pop();
  const telling = words.filter((word) => !/^(and|co\.?|company)$/.test(word));
  return (telling.length > 0 ? telling : words).join(" ");
}

/** The ways the register writes a legal form at the end of a name. */
const LEGAL_FORM_SPELLINGS = [
  "", " PTE. LTD.", " PTE LTD", " PTE LTD.", " PTE. LTD", " PTE. LIMITED", " PTE LIMITED", " PRIVATE LIMITED", " PRIVATE LTD.", " PRIVATE LTD",
  " (PTE) LTD", " (PTE) LTD.", " (PTE.) LTD.", " (PTE) LIMITED", " (PRIVATE) LIMITED", " LTD.", " LTD", " LIMITED", " LLP", " LP",
];

/** The sent name as the register can have it, for a lookup that needs the exact spelling. */
function registerSpellings(sent: string): string[] {
  const name = sent.toUpperCase().replace(/\s+/g, " ");
  const stem = name.replace(/\b(PTE|PRIVATE)\.(?=(?:LTD|LIMITED)\b)/g, "$1 ").replace(/(?<![ ,(])(?:[ ,(]+(?:PTE|PRIVATE|LTD|LIMITED|LLP|LP)\b[.)]*)+$/, "");
  const stems = [stem, stem.replace(/ AND /g, " & "), stem.replace(/ & /g, " AND ")];
  const spellings = stems.flatMap((s) => LEGAL_FORM_SPELLINGS.map((form) => s + form)).filter((s) => isSameName(sent, s));
  return [...new Set([name, ...spellings])];
}

/** The companies found. `hasMore`: the register has more than it returned. `sawNamesakes`: every one with exactly the sent name is here. */
type Found = { records: SgRecord[]; hasMore: boolean; sawNamesakes: boolean };

/** The companies whose name has all the words. */
async function searchByName(name: string): Promise<Found> {
  const words = searchWords(name);
  if (!/[\p{L}\p{N}]/u.test(words)) return { records: [], hasMore: false, sawNamesakes: true };
  // A plain `q` finds every record with any of the words in any field, in no useful order.
  const limit = String(NAME_SEARCH_LIMIT);
  const { records, total } = await callDatastore({ q: JSON.stringify({ entity_name: words }), limit });
  const hasMore = typeof total === "number" ? total > records.length : records.length >= NAME_SEARCH_LIMIT;
  if (!hasMore) return { records, hasMore, sawNamesakes: true };
  // The source answers 403 to a filter with an apostrophe, so the first answer has to do.
  if (/['\u2018\u2019]/.test(name)) return { records, hasMore, sawNamesakes: false };
  // The company can be among the records that were not returned, so ask for its name itself.
  const named = await callDatastore({ filters: JSON.stringify({ entity_name: registerSpellings(name) }), limit });
  const uens = new Set(named.records.map((r) => r.uen));
  return {
    records: [...named.records, ...records.filter((r) => !uens.has(r.uen))],
    hasMore,
    // A name sent without its legal form can be registered with any of them.
    sawNamesakes: LEGAL_FORM_RE.test(nameKey(name)),
  };
}

function clean(s: string | null | undefined): string | null {
  if (typeof s !== "string") return null;
  const trimmed = s.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** Punctuation that only separates words. Any other sign can be part of a name: "C++" is not "C". */
const SEPARATORS_RE = /[\s.,'"()\-\u2010-\u2015\u2018-\u201F]+/g;
const LEGAL_FORM_RE = /( (PTE|LTD|LLP|LP))+$/;
const nameKey = (s: string) =>
  s.normalize("NFC").toUpperCase().replace(/&/g, " & ").replace(SEPARATORS_RE, " ").trim().replace(/(?<= )AND(?= )/g, "&")
    .replace(/\bLIMITED\b/g, "LTD").replace(/\bPRIVATE\b/g, "PTE").replace(/\bCOMPANY\b/g, "CO");
const bareName = (s: string) => nameKey(s).replace(LEGAL_FORM_RE, "");

/**
 * True when a found name is the one sent, give or take a left-out legal form:
 * "DBS Bank" and "DBS BANK LTD.". "And" is "&", and "Company" is "Co". Stricter than the shared name matcher, which
 * also drops words such as Group and Holdings that tell companies apart.
 */
function isSameName(sent: string, found: string): boolean {
  const name = nameKey(found);
  return nameKey(sent) === name || nameKey(sent) === bareName(found);
}

const nameOf = (r: SgRecord) => r.entity_name ?? "";
const isLive = (r: SgRecord) => r.uen_status_desc === "Registered";
const legalForm = (name: string) => LEGAL_FORM_RE.exec(nameKey(name))?.[2]?.replace("PTE", "LTD");
/** The words of a name without its legal form. "(S)" stands for Singapore in the names here. */
const nameWords = (name: string) => bareName(name.replace(/\(s\)/gi, " Singapore ")).split(" ").filter((word) => word !== "&");
/** The place does not count, as many companies here have it in their name: "Maersk (S)" and "Nestle Asia Pacific" are names of one word. */
const isPlace = (word: string, i: number, words: string[]) => word === "SINGAPORE" || word === "ASIA" || word === "ASIA/PACIFIC" || (word === "PACIFIC" && words[i - 1] === "ASIA");
const isOneWord = (words: string[]) => words.filter((word, i) => word.length > 1 && !isPlace(word, i, words)).length < 2;
/** Initials and numbers, "II" among them: they tell companies with the same words apart. */
const marks = (words: string[]) => words.filter((word) => /^\p{L}$|\p{N}|^[IVX]+$/u.test(word)).join(" ");

/**
 * How well a found name fits one that is not the same. The shared matcher drops
 * single letters and digits and words such as Holdings. In a name of one word
 * that leaves too little ("Microsoft", MICROSOFT HOLDINGS PTE. LTD.), and
 * another initial or number is another company ("Tan & Sons", K.H. TAN & SONS).
 */
function matchOf(sent: string, found: string): "exact" | "close" | null {
  const [sentWords, foundWords] = [nameWords(sent), nameWords(found)];
  if (isOneWord(sentWords) || isOneWord(foundWords)) return null;
  if (legalForm(sent) && legalForm(sent) !== legalForm(found)) return null;
  if (marks(sentWords) !== marks(foundWords)) return null;
  // The search leaves this word out, so it did not check it.
  if (sentWords.includes("CO") && !foundWords.includes("CO")) return null;
  const { match_confidence } = classifyNameMatch(sentWords.join(" "), foundWords.join(" "));
  if (match_confidence === "low") return null;
  return match_confidence === "exact" ? "exact" : "close";
}

/**
 * The one record that answers a name search, or a refusal, as in the other
 * register tools: any other company would be sold as the one that was asked for.
 * A company with exactly the name that was sent goes first. Closed businesses
 * often share a name, so among those the only registered one is the answer. A
 * closed company, or a name that only comes near, counts when we saw every
 * record it can be: otherwise the registered one can be among the rest.
 */
function pickByName(sent: string, records: SgRecord[], hasMore: boolean): SgRecord {
  const same = records.filter((r) => isSameName(sent, nameOf(r))).map((record) => ({ record, match: "exact" as const }));
  const live = same.filter((c) => isLive(c.record));
  const near = records.flatMap((record) => { const match = matchOf(sent, nameOf(record)); return match ? [{ record, match }] : []; });
  const nearest = near.filter((c) => c.match === "exact");
  let found: typeof near = live;
  if (live.length === 0 && !hasMore) {
    // A closed company does not win from others that come near.
    found = same.length > 0 ? same : nearest.some((c) => isLive(c.record)) ? nearest : near;
  }
  if (found.length === 1) return found[0]!.record;

  const hint = "Provide the UEN for an exact lookup.";
  if (found.length === 0) {
    const closest = records.slice(0, 3).map(nameOf).filter(Boolean).join(", ");
    const reason = records.length === 0
      ? "The search found no name in the monthly ACRA data with all of its words, which does not show that the company is not registered."
      : hasMore
        ? "The register has more names with these words than one search returns, and no Registered company with exactly this name was found."
        : `The search returned only other entities${closest && ` (such as: ${closest})`}.`;
    throw nameCandidateRefusal(`No confident Singapore registry match for "${sent}". ${reason} ${hint}`, undefined, []);
  }
  const match = found.every((c) => c.match === "exact") ? "exact" : "close";
  const listing = found.slice(0, 5).map(({ record: r }) => `${nameOf(r)} (${r.uen})`).join("; ");
  throw nameCandidateRefusal(
    `Ambiguous Singapore company name "${sent}": ${found.length} entities are ${match} matches — ${listing}. ${hint}`,
    "uen", found.map(({ record: r, match }) => ({ name: r.entity_name, id: r.uen, match })),
  );
}

function formatAddress(record: SgRecord): string | null {
  const street = clean(record.reg_street_name);
  const postal = clean(record.reg_postal_code);
  if (!street && !postal) return null;
  return [street, postal && `Singapore ${postal}`].filter(Boolean).join(", ");
}

readsRegisterNumber("singapore-company-data", asUen);

registerCapability("singapore-company-data", async (input: CapabilityInput) => {
  const raw =
    (input.uen as string) ??
    (input.company_name as string) ??
    (input.task as string) ??
    "";
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error(
      "'uen' or 'company_name' is required. Provide a Singapore UEN (9-10 alphanumeric) or entity name.",
    );
  }

  if (raw.trim().length > MAX_INPUT_LENGTH) {
    if (input.uen != null) throw inputRefusal("'uen' must be at most 300 characters.", "uen", "Send 'uen' as one Singapore UEN, such as 197200078R.");
    if (input.company_name != null) throw inputRefusal("'company_name' must be at most 300 characters.", "company_name", "Send 'company_name' as one company name or UEN of at most 300 characters.");
    throw inputRefusal("'task' must be at most 300 characters.", "task", "Send 'task' as one company name or a text with a UEN, of at most 300 characters.");
  }
  const trimmed = raw.trim().normalize("NFC");
  if (trimmed.length < 2) {
    throw new Error("Input must be at least 2 characters.");
  }

  // `uen` is only ever looked up as a UEN: whoever sends a number must not get a
  // company with a similar name. "UEN: 197200078R" holds one; two are no answer.
  let uen = asUen(trimmed);
  if (input.uen != null && uen === null) {
    const found = uensInText(trimmed);
    if (found.length !== 1) throw new Error(`No Singapore entity found for UEN ${trimmed}.`);
    uen = found[0]!;
  }
  // In `company_name`, a UEN beside a name may be another company's, so that
  // text is searched for as a name. Free text (`task`) can hold a UEN among
  // other words.
  const uenInTask = uen === null && input.company_name == null ? (uensInText(trimmed)[0] ?? null) : null;
  const lookedUp = uen ?? uenInTask;
  const { records, hasMore, sawNamesakes }: Found = lookedUp
    ? { records: [await lookupByUen(lookedUp)], hasMore: false, sawNamesakes: true }
    : await searchByName(trimmed);
  const record = lookedUp ? records[0]! : pickByName(trimmed, records, hasMore);
  const entityName = clean(record.entity_name);
  // The bundles screen `company_name`. A UEN identifies the record, so its
  // registered name is the one to screen. A name search can find a company with
  // a slightly different name ("DBS Group", DBS GROUP HOLDINGS LTD), or one of
  // several with the same name. Then the field is left out and the bundles
  // screen the name the caller sent. So it is when a company we did not see can
  // have that name too.
  const sameName = records.filter((r) => isSameName(trimmed, nameOf(r)));
  const certain = uen !== null || (sameName.length === 1 && sameName[0] === record && sawNamesakes);
  const registeredName = certain ? entityName : null;
  // As in the other register tools: only for a name search, and "high" when the
  // found name is not the one that was sent.
  const matchConfidence = lookedUp ? null : isSameName(trimmed, nameOf(record)) ? "exact" : "high";

  const output = {
    entity_name: entityName,
    ...(registeredName && { company_name: registeredName }),
    ...(matchConfidence && { match_confidence: matchConfidence }),
    uen: registerIdentifier(record.uen, "The Singapore company register (ACRA)", entityName),
    entity_type: clean(record.entity_type_desc),
    status: clean(record.uen_status_desc),
    is_active: record.uen_status_desc === "Registered",
    issuance_agency: clean(record.issuance_agency_desc),
    uen_issue_date: clean(record.uen_issue_date),
    registered_street: clean(record.reg_street_name),
    registered_postal_code: clean(record.reg_postal_code),
    registered_address: formatAddress(record),
    jurisdiction: "SG",
  };

  const filterRef = encodeURIComponent(JSON.stringify({ uen: record.uen }));
  const primarySourceUrl = `${SG_DATASTORE_API}?resource_id=${SG_RESOURCE_ID}&filters=${filterRef}`;

  // Evidence Tier framework labels + Tier 1 canonical aliases (DEC-20260518-A).
  // Resolves alias keys at runtime; only sets a canonical if not already present.
  {
    const o = output as Record<string, unknown>;
    if (o.legal_name === undefined) o.legal_name = (o.company_name ?? o.entity_name ?? o.name);
    if (o.primary_registration_id === undefined) o.primary_registration_id = (o.company_number ?? o.registration_number ?? o.uen ?? o.fn_number ?? o.ico ?? o.krs_number ?? o.org_number ?? o.cnpj ?? o.reg_number);
    if (o.status === undefined) {
    if (typeof o.company_status === "string") o.status = o.company_status;
    else if (o.is_active === true || o.active === true) o.status = "active";
    else if (o.is_active === false || o.active === false) o.status = "inactive";
  }
    if (o.legal_form === undefined) o.legal_form = (o.business_type ?? o.company_type ?? o.entity_type ?? o.legal_form_code ?? o.legal_form_id);
    if (o.registered_address === undefined) o.registered_address = (o.address ?? o.office_address);
    if (o.date_incorporated === undefined) o.date_incorporated = (o.incorporation_date ?? o.registered_date ?? o.registration_date ?? o.founded ?? o.uen_issue_date ?? o.registered_at);
    o.tier_2_available = false;
    o.tier_2_available_reason = "ACRA data.gov.sg snapshot does not expose directors";
    o.ubo_availability = "unavailable_no_registry";
    o.ubo_availability_reason = "UBO data not exposed in ACRA data.gov.sg public dataset";
  }

  return {
    output,
    provenance: {
      source: "data.gov.sg",
      source_url:
        "https://data.gov.sg/datasets/d_3f960c10fed6145404ca7b821f263b87/view",
      fetched_at: new Date().toISOString(),
      acquisition_method: "direct_api" as const,
      primary_source_reference: primarySourceUrl,
      license: "Singapore Open Data Licence v1.0",
      license_url: "https://data.gov.sg/open-data-licence",
      attribution:
        "Accounting and Corporate Regulatory Authority (ACRA) — Entities Registered with ACRA, via data.gov.sg",
      source_note:
        "Monthly snapshot from the data.gov.sg ACRA Entities dataset. Real-time API via CKAN datastore_search.",
    },
  };
});
