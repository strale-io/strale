import { registerCapability, type CapabilityInput } from "./index.js";

/**
 * UK disqualified director check — Companies House Disqualified Officers
 * register. Official, free API (requires the same COMPANIES_HOUSE_API_KEY
 * already used by insolvency-check.ts, officer-search.ts, and
 * uk-company-data.ts — no new credential to provision).
 *
 * Two modes, deliberately kept separate to avoid misattributing a serious
 * negative finding to the wrong person:
 *
 *  - search mode (`name` given): returns CANDIDATE matches only — name,
 *    date of birth, address snippet. It does NOT auto-fetch full
 *    disqualification detail for a "best guess" match, because disqualified-
 *    officer names are not unique (common-name collision risk is exactly the
 *    failure mode documented in the registry-name-search lesson — taking
 *    result[0] on a name search has produced wrong-entity answers before).
 *    The caller disambiguates using date_of_birth/address, then re-calls in
 *    detail mode with the chosen officer_id.
 *
 *  - detail mode (`officer_id` given): fetches the full disqualification
 *    record for that specific, already-identified person or company.
 *
 * The register keeps people ("natural") and companies ("corporate") at separate
 * addresses and answers 404 at the wrong one. A company's officer_id therefore
 * carries "corporate/", taken from the search result's own link. A bare id may
 * be either, so it has no record only when both addresses say 404.
 *
 * GDPR Art. 22 classification: screening_signal — this returns candidate
 * matches / findings for the customer to evaluate, not a resolved verdict
 * about a specific named individual (per DEC-20260428-B).
 *
 * API docs: https://developer-specs.company-information.service.gov.uk/companies-house-public-data-api
 */

const CH_API = "https://api.company-information.service.gov.uk";

// [link start] [kind/] id. The id is limited to letters, digits, "_" and "-", so
// it needs no encoding and cannot change the address that is asked.
const OFFICER_REF =
  /^(?:(?:https?:\/\/[^/]+\/|\/)?disqualified-officers\/)?(?:(natural|corporate)\/)?(?!(?:natural|corporate|disqualified-officers)\/?$)([\w-]+)\/?$/i;

function authHeader(key: string): string {
  return `Basic ${Buffer.from(`${key}:`).toString("base64")}`;
}

function extractOfficerId(selfLink: string | undefined): string | null {
  if (!selfLink) return null;
  // e.g. /disqualified-officers/natural/AbC123xYZ or .../corporate/AbC123xYZ
  const parts = selfLink.split("/").filter(Boolean);
  const id = parts.pop();
  if (!id) return null;
  return parts.pop() === "corporate" ? `corporate/${id}` : id;
}

registerCapability("uk-disqualified-director-check", async (input: CapabilityInput) => {
  const apiKey = process.env.COMPANIES_HOUSE_API_KEY;
  if (!apiKey) {
    throw new Error("COMPANIES_HOUSE_API_KEY is required for UK disqualified-director checks.");
  }

  const name = ((input.name as string) ?? (input.task as string) ?? "").trim();
  const officerId = ((input.officer_id as string) ?? "").trim();

  if (!officerId && name.length < 2) {
    throw new Error("Provide 'name' (minimum 2 characters) to search, or 'officer_id' to fetch a specific disqualification record.");
  }

  if (officerId) {
    // ─── Detail mode ──────────────────────────────────────────────────────
    // Takes a search result's officer_id or the register's link to a record,
    // with or without "https://host" in front. Anything else is refused: asked
    // as a bare id it would 404 at both addresses and read as "no record".
    const ref = officerId.length > 300 ? null : OFFICER_REF.exec(officerId);
    if (!ref) {
      throw new Error("'officer_id' must be an officer_id from search, or the register's link to a disqualification record.");
    }
    const statedKind = ref[1]?.toLowerCase();
    const bareId = ref[2];
    const lookUp = (kind: string) =>
      fetch(`${CH_API}/disqualified-officers/${kind}/${bareId}`, {
        headers: { Authorization: authHeader(apiKey), Accept: "application/json" },
        signal: AbortSignal.timeout(10000),
      });

    let kind = statedKind ?? "natural";
    let response = await lookUp(kind);
    if (response.status === 404 && !statedKind) {
      kind = "corporate";
      response = await lookUp(kind);
    }
    const cleanId = statedKind === "corporate" || (kind === "corporate" && response.ok) ? `corporate/${bareId}` : bareId;

    if (response.status === 404) {
      return {
        output: {
          mode: "detail",
          officer_id: cleanId,
          found: false,
          message: "No disqualification record found for this officer_id.",
        },
        provenance: { source: "companies-house-uk", fetched_at: new Date().toISOString() },
      };
    }
    if (!response.ok) {
      throw new Error(`Companies House disqualified-officers API returned HTTP ${response.status}.`);
    }

    const data = (await response.json()) as any;
    const disqualifications = Array.isArray(data.disqualifications) ? data.disqualifications : [];

    return {
      output: {
        mode: "detail",
        officer_id: cleanId,
        found: true,
        // A company record has one `name`; a person's comes in parts.
        name: data.name ?? ([data.title, data.forename, data.other_forenames, data.surname].filter(Boolean).join(" ") || null),
        date_of_birth: data.date_of_birth ?? null,
        nationality: data.nationality ?? null,
        // On a company record only. A name alone does not say which company it is.
        company_number: data.company_number ?? null,
        country_of_registration: data.country_of_registration ?? null,
        disqualification_count: disqualifications.length,
        disqualifications: disqualifications.map((d: any) => ({
          case_identifier: d.case_identifier ?? null,
          court_name: d.court_name ?? null,
          disqualification_type: d.disqualification_type ?? null,
          disqualified_from: d.disqualified_from ?? null,
          disqualified_until: d.disqualified_until ?? null,
          heard_on: d.heard_on ?? null,
          undertaken_on: d.undertaken_on ?? null,
          company_names: Array.isArray(d.company_names) ? d.company_names : [],
          reason: d.reason
            ? {
                act: d.reason.act ?? null,
                section: d.reason.section ?? null,
                description_identifier: d.reason.description_identifier ?? null,
              }
            : null,
        })),
      },
      provenance: {
        source: "companies-house-uk",
        fetched_at: new Date().toISOString(),
        upstream_vendor: "UK Companies House (Insolvency Service disqualification data)",
        acquisition_method: "direct_api",
        primary_source_reference: "https://www.gov.uk/government/publications/disqualified-director-searches",
      },
    };
  }

  // ─── Search mode ──────────────────────────────────────────────────────
  const searchUrl = `${CH_API}/search/disqualified-officers?q=${encodeURIComponent(name)}&items_per_page=10`;
  const response = await fetch(searchUrl, {
    headers: { Authorization: authHeader(apiKey), Accept: "application/json" },
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) {
    throw new Error(`Companies House disqualified-officers search returned HTTP ${response.status}.`);
  }

  const data = (await response.json()) as any;
  const items: any[] = Array.isArray(data.items) ? data.items : [];

  return {
    output: {
      mode: "search",
      query: name,
      total_results: Number(data.total_results) || items.length,
      candidates: items.map((item) => ({
        officer_id: extractOfficerId(item.links?.self),
        name: item.title ?? null,
        date_of_birth: item.date_of_birth ?? null,
        address_snippet: item.address_snippet ?? null,
        snippet: item.snippet ?? null,
      })),
    },
    provenance: {
      source: "companies-house-uk",
      fetched_at: new Date().toISOString(),
      upstream_vendor: "UK Companies House (Insolvency Service disqualification data)",
      acquisition_method: "direct_api",
      primary_source_reference: "https://www.gov.uk/government/publications/disqualified-director-searches",
    },
  };
});
