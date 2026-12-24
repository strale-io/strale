import { registerCapability, type CapabilityInput } from "./index.js";
import { classifyNameMatch, nameCandidateRefusal } from "../lib/company-name-match.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";
import { DE_COMPANY_ID_RE, DE_REGISTER_NUMBER_RE, germanNumberIn } from "./lib/register-identifiers.js";
import { meteredVendorFetch } from "../lib/metered-vendor-fetch.js";

// German company data via OpenRegister (https://api.openregister.de).
// Replaces the deactivated northdata.com scraper (DEC-20260427-I) with a
// licensed Tier-2 partner-API path per DEC-20260505-H. Free plan: 500 credits
// per rolling 30 days. A normal name lookup costs 11 credits (1 autocomplete
// + 10 company details); a canonical company-id lookup costs 10.
//
// Inputs accepted (in priority order):
//   - company_id       OpenRegister canonical id, e.g. "DE-HRB-F1103-267645"
//   - hrb_number       Handelsregister number ("HRB 2001"), with court (Registergericht)
//   - company_name     fuzzy text — resolved via /v1/autocomplete/company
//
// Real-time fetches (?realtime=true, +10 credits per call) are intentionally
// NOT exposed — out of scope per DEC-20260506-G. OpenRegister's stored data is
// refreshed every ≤4 weeks with daily updates for financials and new
// incorporations, which is the correct cadence for the Free tier price point.

const API = "https://api.openregister.de";
const TIMEOUT_MS = 10_000;

export interface AutocompleteResult {
  company_id: string;
  name: string;
  country: string;
  register_number: string;
  register_type: string;
  register_court: string;
  active: boolean;
  legal_form: string | null;
}

interface AutocompleteResponse {
  results?: AutocompleteResult[];
}

// OpenRegister CompanyV1 actual response shape (verified against live API
// 2026-05-06 against SAP SE / DE-HRB-B1601-719915). The published OpenAPI
// summary lists field names but not their structure — three were objects
// not strings (name, purpose) and the register sub-object uses register_*
// prefixed keys, not the flat type/number/court shape suggested by the
// autocomplete result.
interface CompanyV1Name {
  name?: string | null;
  legal_form?: string | null;
  start_date?: string | null;
}
interface CompanyV1Purpose {
  purpose?: string | null;
  start_date?: string | null;
}
interface CompanyV1Register {
  company_id?: string | null;
  register_court?: string | null;
  register_number?: string | null;
  register_type?: string | null;
  start_date?: string | null;
}
interface CompanyV1Address {
  street?: string | null;
  postal_code?: string | null;
  city?: string | null;
  country?: string | null;
  formatted_value?: string | null;
  co?: string | null;
}
interface CompanyV1Representative {
  name?: string | null;
  role?: string | null;
  type?: string | null;
  natural_person?: { first_name?: string | null; last_name?: string | null } | null;
  legal_person?: { name?: string | null } | null;
}
interface CompanyV1 {
  id: string;
  register?: CompanyV1Register | null;
  status?: string | null;
  name?: CompanyV1Name | null;
  names?: CompanyV1Name[] | null;
  address?: CompanyV1Address | null;
  purpose?: CompanyV1Purpose | null;
  capital?: { amount?: number | null; currency?: string | null } | null;
  representation?: CompanyV1Representative[] | null;
  legal_form?: string | null;
  lei?: string | null;
  incorporated_at?: string | null;
  terminated_at?: string | null;
  industry_codes?: Array<{ code?: string | null; description?: string | null }> | null;
  sources?: Array<Record<string, unknown>> | null;
}

function getApiKey(): string {
  const key = process.env.OPENREGISTER_API_KEY;
  if (!key) {
    throw new Error(
      "OPENREGISTER_API_KEY is required. Register at https://openregister.de/keys (500 free credits per rolling 30 days).",
    );
  }
  return key;
}

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${getApiKey()}`,
    Accept: "application/json",
  };
}

function classifyHttp(status: number, body: unknown): never {
  if (status === 402) {
    throw new Error(
      "capability-unavailable: OpenRegister account credits are exhausted (HTTP 402). " +
      "The Vendor Control Tower has taken this capability off sale until the vendor confirms a reset or refill.",
    );
  }
  if (status === 429) {
    throw new Error(
      "capability-unavailable: OpenRegister rate limit hit (HTTP 429). " +
      "This is a short-term request-rate limit, not an account-balance failure. Retry later.",
    );
  }
  if (status === 401 || status === 403) {
    throw new Error(`OpenRegister rejected the API key (HTTP ${status}).`);
  }
  if (status === 404) {
    throw new Error("OpenRegister returned 404 — company not found.");
  }
  if (status >= 500) {
    throw new Error(`OpenRegister upstream error (HTTP ${status}). Retry advised.`);
  }
  const detail = typeof body === "object" && body !== null && "message" in body
    ? String((body as { message?: unknown }).message)
    : "";
  throw new Error(
    `OpenRegister returned HTTP ${status}${detail ? `: ${detail.slice(0, 160)}` : ""}.`,
  );
}

async function autocomplete(query: string): Promise<AutocompleteResult[]> {
  const url = `${API}/v1/autocomplete/company?query=${encodeURIComponent(query)}`;
  const r = await meteredVendorFetch(
    "openregister",
    url,
    { headers: authHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) },
    1,
  );
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as unknown;
    classifyHttp(r.status, body);
  }
  const data = (await r.json()) as AutocompleteResponse;
  const results = (data.results ?? []).filter((c) => !!c?.company_id);
  if (results.length === 0) {
    throw new Error(`No German company found matching "${query}".`);
  }
  return results;
}

/**
 * Name path: OpenRegister's autocomplete is fuzzy and ordered by its own
 * relevance, which is not ours — the P0 sweep (2026-08-12) observed
 * "HRB 2001 <court>" resolving to a company literally NAMED "HRB TREUHAND
 * GMBH". Taking results[0] on a name hands the caller a different legal
 * entity with no signal that it did (the #161 wrong-company class, fixed for
 * FI/NO/EE/CH — this brings DE in line). Score every candidate and refuse
 * when nothing genuinely matches.
 */
export function pickByName(typed: string, results: AutocompleteResult[]): AutocompleteResult {
  // "HRB 6684 Siemens AG": the name decides, and the number has to agree.
  const beside = germanNumberIn(typed);
  const query = beside?.name ?? typed;
  if (beside?.name) {
    results = results.filter((c) =>
      (c.register_type ?? "").trim().toUpperCase() === beside.kind && (c.register_number ?? "").replace(/\D/g, "") === beside.digits);
    if (results.length === 0) {
      throw new CapabilityRefusalError(
        `No confident German registry match for "${typed}": none of the companies found by that name has the number ` +
          `${beside.kind} ${beside.digits}. Check the number, or send the registered name alone in 'company_name'.`,
      );
    }
  }
  const exact: AutocompleteResult[] = [];
  const high: AutocompleteResult[] = [];
  for (const cand of results) {
    if (typeof cand.name !== "string" || !cand.name) continue;
    const { match_confidence } = classifyNameMatch(query, cand.name);
    if (match_confidence === "exact") exact.push(cand);
    else if (match_confidence === "high") high.push(cand);
  }
  // Suffix stripping makes German SIBLING entities normalize identically —
  // "Otto GmbH" and "Otto GmbH & Co KG" are separate registrations with
  // separate register numbers and separate liability. When more than one
  // distinct entity ties at the same confidence, choosing one silently is the
  // wrong-company class again; refuse and make the caller disambiguate.
  const pickUnambiguous = (bucket: AutocompleteResult[]): AutocompleteResult | null => {
    const ids = new Set(bucket.map((c) => c.company_id));
    if (ids.size === 1) return bucket[0];
    if (ids.size > 1) {
      const listing = bucket
        .slice(0, 4)
        .map((c) => `${c.name} (${c.register_type} ${c.register_number}, ${c.company_id})`)
        .join("; ");
      // Opens with "Ambiguous " and throws the typed error for the same reason
      // the other four registries do (PR #236): every health consumer has to
      // recognise this as a refusal, and two of the three see only the string.
      // The old wording opened with the candidate COUNT, so `isRefusalMessage`
      // — which anchors its fragments at the start — matched nothing, and the
      // taxonomy filed all 15 of these that real customers hit on 2026-08-24
      // as `unclassified`. That bucket happens to be excused today, so nothing
      // was delisted; it is excused as *unattributed*, though, not as a
      // refusal, so the correct-refusal signal was invisible to every consumer
      // and to the demand read that refusals are supposed to feed.
      throw nameCandidateRefusal(
        `Ambiguous German company name "${query}": ${ids.size} distinct German entities match ` +
          `equally well: ${listing}. ` +
          `These are separate legal registrations — pass the intended company_id, or the full ` +
          `registered name including its legal form (GmbH / SE / GmbH & Co. KG / …).`,
        "company_id",
        bucket.map((c) => ({ name: c.name, id: c.company_id, match: bucket === exact ? "exact" : "close" })),
      );
    }
    return null;
  };

  const winner = pickUnambiguous(exact) ?? pickUnambiguous(high);
  if (!winner) {
    const closest = results.slice(0, 3).map((r) => r.name).filter(Boolean).join(", ");
    // Multi-word inputs that score low are usually free-text sentences, not
    // company names — say so instead of blaming the registry.
    const sentenceHint = query.trim().split(/\s+/).length > 6
      ? ` The query looks like free text — pass the company name alone in 'company_name'.`
      : "";
    // Recognised from the string already ("No confident " is a registered
    // fragment); typed as well so the sync path, which still holds the object,
    // does not depend on wording at all.
    throw new CapabilityRefusalError(
      `No confident German registry match for "${query}". OpenRegister's search is fuzzy and ` +
        `returned only unrelated entities${closest ? ` (closest: ${closest})` : ""}.` +
        sentenceHint +
        ` Provide the OpenRegister company_id (e.g. "DE-HRB-F1103-719915" for SAP SE) or the ` +
        `exact registered name, or hrb_number + court for a register-number lookup.`,
    );
  }
  return winner;
}

/**
 * Register-number path: the query is an identifier, so the answer must carry
 * that identifier. Fuzzy autocomplete can match the register token as NAME
 * text (see pickByName's incident); accept only candidates whose
 * register_type + digits equal the requested ones, and refuse otherwise —
 * a wrong legal entity from a KYB lookup is strictly worse than an error.
 */
/** Court names compare loosely: case, punctuation, and the "Amtsgericht" prefix vary. */
function normCourt(s: string): string {
  return s.toLowerCase().replace(/amtsgericht/g, "").replace(/[^a-zäöüß0-9]/g, "");
}

export function pickByRegisterNumber(hrbNumber: string, court: string, results: AutocompleteResult[]): AutocompleteResult {
  const m = hrbNumber.match(/^(HRB|HRA|GnR|PR|VR|GsR)\s*(\d+)$/i);
  if (!m) {
    throw new Error(`Unparseable German register number "${hrbNumber}". Expected e.g. "HRB 2001".`);
  }
  const wantType = m[1].toUpperCase();
  const wantNum = m[2];
  // German register numbers are per-COURT, not globally unique (the manifest's
  // own limitation says so) — the same HRB number at a different Amtsgericht
  // is a different company. All three dimensions must match; review caught
  // that the first version checked type+number but only CLAIMED the court.
  const wantCourt = normCourt(court);
  const hit = results.find((c) => {
    const type = (c.register_type ?? "").toUpperCase().trim();
    const num = (c.register_number ?? "").replace(/\D/g, "");
    if (type !== wantType || num !== wantNum) return false;
    const candCourt = normCourt(c.register_court ?? "");
    return !!wantCourt && !!candCourt && (candCourt.includes(wantCourt) || wantCourt.includes(candCourt));
  });
  if (!hit) {
    const closest = results.slice(0, 3).map((r) => `${r.name} (${r.register_type} ${r.register_number}, ${r.register_court})`).join(", ");
    throw new Error(
      `No German company with ${wantType} ${wantNum} at "${court}" in OpenRegister's index. ` +
        `The search returned only entities with other register numbers or courts` +
        `${closest ? ` (closest: ${closest})` : ""}. Check the number and the Registergericht spelling.`,
    );
  }
  return hit;
}

async function fetchCompany(companyId: string): Promise<CompanyV1> {
  const url = `${API}/v1/company/${encodeURIComponent(companyId)}`;
  const r = await meteredVendorFetch(
    "openregister",
    url,
    { headers: authHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) },
    10,
  );
  if (!r.ok) {
    const body = (await r.json().catch(() => ({}))) as unknown;
    classifyHttp(r.status, body);
  }
  const data = (await r.json()) as CompanyV1;
  if (!data || !data.id) {
    throw new Error(`OpenRegister returned no record for ${companyId}.`);
  }
  return data;
}

function normaliseStatus(raw: string | null | undefined, terminatedAt: string | null | undefined): {
  status: "active" | "terminated" | "unknown";
  is_active: boolean | null;
} {
  if (terminatedAt) return { status: "terminated", is_active: false };
  const v = (raw ?? "").toLowerCase();
  if (v.includes("active") || v === "ok") return { status: "active", is_active: true };
  if (v.includes("liquidat") || v.includes("terminated") || v.includes("dissolved")) {
    return { status: "terminated", is_active: false };
  }
  if (!v) return { status: "unknown", is_active: null };
  return { status: "unknown", is_active: null };
}

function buildAddress(a: CompanyV1["address"]): Record<string, string | null> | null {
  if (!a) return null;
  const street = a.street?.trim() || null;
  const postal_code = a.postal_code?.trim() || null;
  const city = a.city?.trim() || null;
  const country = a.country?.trim() || "DE";
  const co_address = a.co?.trim() || null;
  if (!street && !postal_code && !city) return null;
  return { street, postal_code, city, country, co_address };
}

function repName(r: CompanyV1Representative): string | null {
  const direct = r.name?.trim();
  if (direct) return direct;
  const np = r.natural_person;
  if (np) {
    const composed = [np.first_name, np.last_name]
      .filter((s): s is string => !!s && s.trim().length > 0)
      .join(" ")
      .trim();
    if (composed) return composed;
  }
  return r.legal_person?.name?.trim() || null;
}

function buildDirectors(reps: CompanyV1["representation"]): Array<{ name: string; role: string | null }> {
  if (!reps) return [];
  return reps
    .map((r) => {
      const name = repName(r);
      if (!name) return null;
      return { name, role: r.role?.trim() || null };
    })
    .filter((x): x is { name: string; role: string | null } => x !== null);
}

function formatRegistrationNumber(reg: CompanyV1["register"]): string | null {
  if (!reg) return null;
  const type = reg.register_type?.trim();
  const num = reg.register_number?.trim();
  if (type && num) return `${type} ${num}`;
  return num ?? type ?? null;
}

function buildSources(sources: CompanyV1["sources"], fetchedAt: string): Array<Record<string, unknown>> {
  if (!Array.isArray(sources) || sources.length === 0) {
    return [{ source: "openregister", fetched_at: fetchedAt }];
  }
  return sources.map((s) => ({ ...(s ?? {}), fetched_at: fetchedAt }));
}

registerCapability("german-company-data", async (input: CapabilityInput) => {
  const companyId = (input.company_id as string)?.trim() ?? "";
  const hrbNumber = (input.hrb_number as string)?.trim() ?? "";
  const companyName = (input.company_name as string)?.trim() ?? "";
  const court = (input.court as string)?.trim() ?? "";
  const task = (input.task as string)?.trim() ?? "";

  let resolvedId = "";

  if (DE_COMPANY_ID_RE.test(companyId)) {
    resolvedId = companyId;
  } else if (DE_REGISTER_NUMBER_RE.test(hrbNumber)) {
    if (!court) {
      throw new Error(
        "German HRB/HRA numbers are not unique across courts. 'court' (Registergericht) is required when providing a registration number. Example: { \"hrb_number\": \"HRB 2001\", \"court\": \"Amtsgericht Landsberg a. Lech\" }",
      );
    }
    const courtName = court.replace(/^Amtsgericht\s+/i, "").trim();
    const results = await autocomplete(`${hrbNumber} ${courtName}`);
    resolvedId = pickByRegisterNumber(hrbNumber, court, results).company_id;
  } else {
    const query = companyName || hrbNumber || task;
    if (!query) {
      throw new Error(
        "'company_id', 'hrb_number' (with 'court'), or 'company_name' is required.",
      );
    }
    const results = await autocomplete(germanNumberIn(query)?.name ?? query);
    resolvedId = pickByName(query, results).company_id;
  }

  const company = await fetchCompany(resolvedId);
  const fetchedAt = new Date().toISOString();
  const status = normaliseStatus(company.status, company.terminated_at);
  const registrationNumber = formatRegistrationNumber(company.register);

  const resolvedName = company.name?.name?.trim() || company.names?.[0]?.name?.trim() || null;
  const businessDescription = company.purpose?.purpose?.trim() || null;

  return {
    output: {
      company_name: resolvedName,
      company_id: company.id,
      registration_number: registrationNumber,
      register_type: company.register?.register_type?.trim() || null,
      court: company.register?.register_court?.trim() || null,
      country_code: "DE",
      legal_form: company.legal_form?.trim() || null,
      status: status.status,
      is_active: status.is_active,
      registered_address: buildAddress(company.address),
      business_description: businessDescription,
      industry_codes: Array.isArray(company.industry_codes)
        ? company.industry_codes
            .map((c) => ({
              code: (c?.code ?? "").trim(),
              description: (c?.description ?? "").trim() || null,
            }))
            .filter((c) => c.code)
        : [],
      directors: Array.isArray(company.representation) ? buildDirectors(company.representation) : [],
      // Capital currency passthrough; do not default to "EUR". A German
      // subsidiary in CHF or USD silently rewriting to EUR is a fabrication
      // (DEC-20260428-B).
      capital: company.capital?.amount != null
        ? { amount: company.capital.amount, currency: company.capital.currency ?? null }
        : null,
      lei: company.lei?.trim() || null,
      incorporated_at: company.incorporated_at ? company.incorporated_at.split("T")[0] : null,
      terminated_at: company.terminated_at ? company.terminated_at.split("T")[0] : null,
      // Evidence Tier 1 canonical aliases (DEC-20260518-A)
      legal_name: resolvedName,
      primary_registration_id: registrationNumber,
      date_incorporated: company.incorporated_at ? company.incorporated_at.split("T")[0] : null,
      // Evidence Tier framework labels (DEC-20260518-A)
      tier_2_available: true,
      tier_2_available_reason: "OpenRegister exposes legal representatives (directors / managing directors) per Handelsregister filing; signing_authority not currently extracted",
      ubo_availability: "restricted",
      ubo_availability_reason: "Transparenzregister access restricted to obliged entities per GwG §23 post-CJEU 2022",
    },
    provenance: {
      source: "OpenRegister",
      source_url: `${API}/v1/company/${company.id}`,
      fetched_at: fetchedAt,
      sources: buildSources(company.sources, fetchedAt),
      attribution: "Source: Handelsregister / Bundesanzeiger via OpenRegister",
      acquisition_method: "vendor_aggregation",
      upstream_vendor: "openregister",
    },
  };
});
