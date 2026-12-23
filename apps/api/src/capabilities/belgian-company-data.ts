import { registerCapability, type CapabilityInput } from "./index.js";
import { deriveVatBE } from "../lib/vat-derivation.js";
import { firstString } from "./lib/input-aliases.js";
import { belgianLegalSituation } from "./lib/belgian-legal-situation.js";

/**
 * Belgian company data via the CBEAPI.be vendor wrapper of KBO/BCE
 * (Crossroads Bank for Enterprises).
 *
 * acquisition_method: vendor_aggregation. CBEAPI is a third-party wrapper
 * over the Belgian KBO open data; underlying records are public-record
 * statutory data published by FPS Economy.
 *
 * The Browserless fallback against kbopub.economie.fgov.be was removed
 * 2026-04-29 per DEC-20260428-A Tier 1 (superseded 2026-10-24 by DEC-20261023-A,
 * under which this vendor path is the "allowed with checks" vendor lane): Strale itself never operates
 * scrapers, even as a fallback.
 *
 * Long-term migration target: direct ingest of FPS Economy's KBO Open
 * Data (registered re-user agreement; daily SFTP CSV). Tracked
 * separately — see handoff/_general/from-code/2026-04-29-be-kbo-open-data-scaffold.md.
 */

// Belgium — KBO/BCE enterprise number: 10 digits, formatted 0xxx.xxx.xxx.
// 9-digit legacy VAT numbers are zero-padded. The BE/VAT prefix is
// recognized explicitly to avoid the prior substring-fallback truncation
// bug (a 10-digit input not starting with 0 was being silently rewritten
// to a different valid KBO).
export function findKbo(input: string): string | null {
  const stripped = input.replace(/^\s*BE\s*/i, "").replace(/[\s.\-]/g, "");
  if (/^\d{10}$/.test(stripped)) return stripped;
  if (/^\d{9}$/.test(stripped)) return `0${stripped}`;
  return null;
}

function formatKbo(number: string): string {
  const padded = number.padStart(10, "0");
  return `${padded.slice(0, 4)}.${padded.slice(4, 7)}.${padded.slice(7)}`;
}

interface CbeAddress {
  street: string | null;
  street_number: string | null;
  box: string | null;
  post_code: string | null;
  city: string | null;
  country_code: string | null;
  full_address: string;
}

interface CbeCompany {
  cbe_number: string;
  cbe_number_formatted: string;
  denomination: string;
  abbreviation: string | null;
  commercial_name: string | null;
  denomination_with_legal_form: string;
  address: CbeAddress;
  establishments: Array<Record<string, unknown>>;
  activities: Array<Record<string, unknown>>;
  juridical_form: string | null;
  /** active | stopped | deleted. "active" includes bankrupt and liquidating companies. */
  status: string | null;
  juridical_situation?: string | null;
  juridical_situation_code?: string | number | null;
  start_date: string | null;
  [key: string]: unknown;
}

async function lookupViaCbeApi(
  query: string,
  isKbo: boolean,
): Promise<Record<string, unknown>> {
  const key = process.env.CBEAPI_KEY;
  if (!key) {
    throw new Error(
      "Belgian company data lookup is currently unavailable: CBEAPI_KEY is not configured.",
    );
  }

  const url = isKbo
    ? `https://cbeapi.be/api/v1/company/${query}`
    : `https://cbeapi.be/api/v1/company/search?name=${encodeURIComponent(query)}`;

  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });

  if (!resp.ok) {
    throw new Error(`CBEAPI returned HTTP ${resp.status}.`);
  }

  const data = (await resp.json()) as Record<string, unknown>;

  let company: CbeCompany | null = null;

  if (isKbo) {
    company = (data.data ?? data) as CbeCompany;
  } else {
    const results = (data.enterprises ?? data.results ?? data.data ?? []) as CbeCompany[];
    if (Array.isArray(results) && results.length > 0) {
      company = results[0];
    }
  }

  if (!company?.cbe_number) {
    throw new Error(`No Belgian company found matching "${query}".`);
  }

  const addr = company.address;
  const activities = Array.isArray(company.activities) ? company.activities : [];
  const nace =
    activities.length > 0
      ? (activities[0] as Record<string, unknown>).nace_code ??
        (activities[0] as Record<string, unknown>).code ??
        null
      : null;

  // CBEAPI does not expose officer/director data; do not fabricate (DEC-20260428-B). Queued behind FPS Economy KBO Open Data SFTP migration.
  return {
    company_name: company.denomination ?? company.denomination_with_legal_form,
    registration_number: company.cbe_number_formatted ?? formatKbo(company.cbe_number),
    ...belgianLegalSituation(company),
    business_type: company.juridical_form ?? null,
    address:
      addr?.full_address ||
      [addr?.street, addr?.street_number, addr?.post_code, addr?.city]
        .filter(Boolean)
        .join(", ") ||
      null,
    registration_date: company.start_date ?? null,
    industry: nace ? String(nace) : null,
    establishments_count: Array.isArray(company.establishments)
      ? company.establishments.length
      : 0,
    abbreviation: company.abbreviation,
    commercial_name: company.commercial_name,
    jurisdiction: "BE",
    // The provider serves a monthly snapshot or daily data, depending on the plan.
    data_as_of: /^\d{4}-\d{2}-\d{2}/.exec(resp.headers?.get("X-Data-As-Of") ?? "")?.[0] ?? null,
  };
}

registerCapability("belgian-company-data", async (input: CapabilityInput) => {
  // firstString skips blank strings, so {"enterprise_number": "", "company_name": "X"}
  // resolves via the name instead of dying on the empty field the route's anyOf
  // already accepted. Alias surface matches the danish/finnish/norwegian siblings.
  const raw = firstString(
    input,
    "enterprise_number", "company_name", "name", "query", "task",
  );
  if (!raw) {
    throw new Error(
      "'enterprise_number' or 'company_name' is required. Provide a KBO/BCE number (e.g. 0404.616.494) " +
        "or company name. Aliases accepted: name, query, task.",
    );
  }

  const trimmed = raw.trim();
  const kbo = findKbo(trimmed);
  const searchQuery = kbo ?? trimmed;
  const isKbo = !!kbo;

  const output = await lookupViaCbeApi(searchQuery, isKbo);

  // Derive VAT from enterprise number (BE VAT == BE + KBO digits).
  const regNum = (output.registration_number as string) ?? kbo ?? "";
  const vat = deriveVatBE(regNum.replace(/\./g, ""));
  if (vat) output.vat_number = vat;

  const cbeNumber = String(output.registration_number ?? "").replace(/\./g, "");
  const primarySourceUrl = cbeNumber
    ? `https://kbopub.economie.fgov.be/kbopub/toonondernemingps.html?ondernemingsnummer=${cbeNumber}`
    : "https://kbopub.economie.fgov.be/kbopub/zoekofficielenummerform.html";

  // Evidence Tier framework labels + Tier 1 canonical aliases (DEC-20260518-A).
  // Resolves alias keys at runtime; only sets a canonical if not already present.
  {
    const o = output as Record<string, unknown>;
    if (o.legal_name === undefined) o.legal_name = (o.company_name ?? o.name);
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
    o.tier_2_available_reason = "handler does not currently extract legal representatives from upstream registry; follow-up extraction task tracked";
    o.ubo_availability = "restricted";
    o.ubo_availability_reason = "UBO register (FPS Finance) access restricted post-CJEU 2022 ruling";
  }

  return {
    output,
    provenance: {
      source: "cbeapi.be",
      source_url: "https://cbeapi.be/",
      fetched_at: new Date().toISOString(),
      acquisition_method: "vendor_aggregation" as const,
      upstream_vendor: "cbeapi.be",
      primary_source_reference: primarySourceUrl,
      attribution:
        "Data sourced from CBEAPI.be, a third-party JSON wrapper of the Belgian KBO/BCE Crossroads Bank for Enterprises. Underlying records are public-register data published by FPS Economy under Belgian re-use law.",
      source_note:
        "Vendor-mediated public records. CBEAPI.be's resale terms are not yet recorded by Strale. Migration to first-party ingest of FPS Economy KBO Open Data is queued.",
    },
  };
});
