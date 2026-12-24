import { classifyNameMatch, foldDiacritics, nameCandidateRefusal } from "../lib/company-name-match.js";
import { asUen, uensInText } from "../lib/singapore-uen.js";
import { registerCapability, type CapabilityInput } from "./index.js";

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
  return { ...data.result, records: data.result.records ?? [] };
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

/**
 * The words to search for: without the legal form, which the register writes in
 * several ways ("LIMITED" does not find "LTD."), without accents, and without
 * signs, some of which the search does not accept. Dots stay: "J.D." is one
 * word there.
 */
function searchWords(name: string): string {
  const words = foldDiacritics(name.toLowerCase()).replace(/[^\p{L}\p{N}.]+/gu, " ").trim();
  return words.replace(/( (pte|private|ltd|limited|llp|lp)\b\.?)+$/, "");
}

/** The companies whose name has all the words, and whether the register has more of them than it returned. */
async function searchByName(name: string): Promise<{ records: SgRecord[]; hasMore: boolean }> {
  // A plain `q` finds every record with any of the words in any field, in no useful order.
  const q = JSON.stringify({ entity_name: searchWords(name) });
  const { records, total } = await callDatastore({ q, limit: String(NAME_SEARCH_LIMIT) });
  if (!records.length) {
    throw new Error(`No Singapore entity found matching "${name}".`);
  }
  return { records, hasMore: typeof total === "number" ? total > records.length : records.length >= NAME_SEARCH_LIMIT };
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
  s.normalize("NFC").toUpperCase().replace(SEPARATORS_RE, " ").trim().replace(/\bLIMITED\b/g, "LTD").replace(/\bPRIVATE\b/g, "PTE");
const bareName = (s: string) => nameKey(s).replace(LEGAL_FORM_RE, "");

/**
 * True when a found name is the one sent, give or take a left-out legal form:
 * "DBS Bank" and "DBS BANK LTD.". Stricter than the shared name matcher, which
 * also drops words such as Group and Holdings that tell companies apart.
 */
function isSameName(sent: string, found: string): boolean {
  const name = nameKey(found);
  return nameKey(sent) === name || nameKey(sent) === bareName(found);
}

const nameOf = (r: SgRecord) => r.entity_name ?? "";
const isOneWord = (name: string) => !bareName(name).includes(" ");
const legalForm = (name: string) => LEGAL_FORM_RE.exec(nameKey(name))?.[2]?.replace("PTE", "LTD");
const initials = (name: string) => (bareName(name).match(/(?<![\p{L}\p{N}])\p{L}(?![\p{L}\p{N}])/gu) ?? []).join("");

/**
 * How well a found name fits one that is not the same. The shared matcher drops
 * initials and words such as Holdings. In a name of one word that leaves too
 * little ("Microsoft", MICROSOFT HOLDINGS PTE. LTD.), and another initial is
 * another company more often than not ("Tan & Sons", K.H. TAN & SONS).
 */
function matchOf(sent: string, found: string): "exact" | "close" | null {
  if (isOneWord(sent) || isOneWord(found)) return null;
  if (legalForm(sent) && legalForm(sent) !== legalForm(found)) return null;
  const { match_confidence } = classifyNameMatch(bareName(sent), bareName(found));
  if (match_confidence === "low") return null;
  return match_confidence === "exact" && initials(sent) === initials(found) ? "exact" : "close";
}

/**
 * The one record that answers a name search, or a refusal, as in the other
 * register tools: any other company would be sold as the one that was asked for.
 * A company with exactly the name that was sent goes first. Closed businesses
 * often share a name, so among those the only registered one is the answer. A
 * name that only comes near counts when we saw every record it can be.
 */
function pickByName(sent: string, records: SgRecord[], hasMore: boolean): SgRecord {
  const same = records.filter((r) => isSameName(sent, nameOf(r)));
  const live = same.filter((r) => r.uen_status_desc === "Registered");
  const near = (wanted: "exact" | "close") => hasMore ? [] : records.filter((r) => matchOf(sent, nameOf(r)) === wanted);
  const exact = same.length > 0 ? (live.length > 0 ? live : same) : near("exact");
  const found = exact.length > 0 ? exact : near("close");
  if (found.length === 1) return found[0]!;

  const hint = "Provide the UEN for an exact lookup.";
  if (found.length === 0) {
    const closest = records.slice(0, 3).map(nameOf).filter(Boolean).join(", ");
    throw nameCandidateRefusal(`No confident Singapore registry match for "${sent}". The search returned only other entities${closest && ` (such as: ${closest})`}. ${hint}`, undefined, []);
  }
  const match = exact.length > 0 ? "exact" as const : "close" as const;
  const listing = found.slice(0, 5).map((r) => `${nameOf(r)} (${r.uen})`).join("; ");
  throw nameCandidateRefusal(
    `Ambiguous Singapore company name "${sent}": ${found.length} entities are ${match} matches — ${listing}. ${hint}`,
    "uen", found.map((r) => ({ name: r.entity_name, id: r.uen, match })),
  );
}

function formatAddress(record: SgRecord): string | null {
  const street = clean(record.reg_street_name);
  const postal = clean(record.reg_postal_code);
  if (!street && !postal) return null;
  return [street, postal && `Singapore ${postal}`].filter(Boolean).join(", ");
}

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
  const { records, hasMore } = lookedUp ? { records: [await lookupByUen(lookedUp)], hasMore: false } : await searchByName(trimmed);
  const record = lookedUp ? records[0]! : pickByName(trimmed, records, hasMore);
  const entityName = clean(record.entity_name);
  // The bundles screen `company_name`. A UEN identifies the record, so its
  // registered name is the one to screen. A name search can find a company with
  // a slightly different name ("DBS Group", DBS GROUP HOLDINGS LTD), or one of
  // several with the same name. Then the field is left out and the bundles
  // screen the name the caller sent. When there are matches we did not see, one
  // of them can share a name that was sent without its legal form.
  const sameName = records.filter((r) => isSameName(trimmed, r.entity_name ?? ""));
  const sawEveryNamesake = !hasMore || LEGAL_FORM_RE.test(nameKey(trimmed));
  const certain = uen !== null || (sameName.length === 1 && sameName[0] === record && sawEveryNamesake);
  const registeredName = certain ? entityName : null;

  const output = {
    entity_name: entityName,
    ...(registeredName && { company_name: registeredName }),
    uen: clean(record.uen) ?? record.uen,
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
