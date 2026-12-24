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

/** How many companies a name search asks for. */
const NAME_SEARCH_LIMIT = 20;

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

/** The best match first, and whether the register has more matches than it returned. */
async function searchByName(name: string): Promise<{ records: SgRecord[]; hasMore: boolean }> {
  const { records, total } = await callDatastore({ q: name, limit: String(NAME_SEARCH_LIMIT) });
  if (!records.length) {
    throw new Error(`No Singapore entity found matching "${name}".`);
  }
  // Full-text search ranks loosely — prefer exact-substring + Registered status.
  const upper = name.toUpperCase();
  records.sort((a, b) => {
    const aSub = (a.entity_name ?? "").toUpperCase().includes(upper) ? 0 : 1;
    const bSub = (b.entity_name ?? "").toUpperCase().includes(upper) ? 0 : 1;
    if (aSub !== bSub) return aSub - bSub;
    const aLive = a.uen_status_desc === "Registered" ? 0 : 1;
    const bLive = b.uen_status_desc === "Registered" ? 0 : 1;
    return aLive - bLive;
  });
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

/**
 * True when a found name is the one sent, give or take a left-out legal form:
 * "DBS Bank" and "DBS BANK LTD.". Stricter than the shared name matcher, which
 * also drops words such as Group and Holdings that tell companies apart.
 */
function isSameName(sent: string, found: string): boolean {
  const name = nameKey(found);
  return nameKey(sent) === name || nameKey(sent) === name.replace(LEGAL_FORM_RE, "");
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
  const record = records[0];
  const entityName = clean(record.entity_name);
  // The bundles screen `company_name`. A UEN identifies the record, so its
  // registered name is the one to screen. The name search is loose: it can pick
  // another company, or one of several that share the name (an LLP and a Pte
  // Ltd). Then the field is left out and the bundles screen the name the caller
  // sent. When there are matches we did not see, one of them can share a name
  // that was sent without its legal form.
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
