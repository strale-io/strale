import { extractCompanyName as extractSharedCompanyName } from "./lib/browserless-extract.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { ORG_NR, REGISTER_CHECKS, registerNumberFrom } from "../lib/register-number.js";
import { deriveVatDK } from "../lib/vat-derivation.js";
import { firstString } from "./lib/input-aliases.js";
import { assertSingleResultMatch } from "../lib/company-name-match.js";
import { danishLegalSituation, statusFromSituation, whenClosed } from "./lib/registry-legal-situation.js";
import { registerIdentifier } from "./lib/register-record.js";

// CVR API — Danish Central Business Register
// NOTE: cvrapi.dk free tier has aggressive quota limits that trigger QUOTA_EXCEEDED
// on moderate usage. Long-term fix: apply for official datacvr.virk.dk API access
// via https://datacvr.virk.dk/artikel/system-til-system-adgang-til-cvr-data
// Contact: cvrselvbetjening@erst.dk
const CVR_API = "https://cvrapi.dk/api";

// Danish CVR numbers: 8 digits

function findCvrNumber(input: string): string | null {
  // A Danish VAT number is DK and the CVR number. The check digit is not tested:
  // no official source says that every new number still follows modulus 11. It
  // only tells phone numbers apart inside a sentence.
  return registerNumberFrom(input, { lengths: [8], names: ["CVR"], labels: ["DK", "VAT", ORG_NR], groups: ["2-2-2-2", "4-4"], usualRule: REGISTER_CHECKS.danish }, "cvr_number", "a Danish CVR number (8 digits)");
}

async function extractCompanyName(naturalLanguage: string): Promise<string> {
  // Shared helper: asks for NONE when no single company is named and refuses
  // (unbilled, not counted by the breaker) when the model answers in prose.
  // It reads ANTHROPIC_API_KEY; named here so check-cost-class-coherence still sees it.
  // cost-class-coherence-exempt: ANTHROPIC_API_KEY (fuzzy-name fallback only)
  return extractSharedCompanyName(naturalLanguage, "Danish");
}

async function fetchCompany(
  query: { cvr?: string; name?: string },
): Promise<Record<string, unknown>> {
  const params = new URLSearchParams({ country: "dk" });
  if (query.cvr) params.set("vat", query.cvr);
  else if (query.name) params.set("search", query.name);

  const url = `${CVR_API}?${params}`;
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Strale/1.0 (hello@strale.io) danish-company-data",
    },
    signal: AbortSignal.timeout(10000),
  });

  if (response.status === 404) {
    throw new Error(`No Danish company found for query: ${JSON.stringify(query)}.`);
  }
  if (response.status === 429) {
    throw new Error("The Danish business registry (cvrapi.dk) is temporarily rate-limiting requests. Please try again in a few minutes.");
  }
  if (response.status === 401 || response.status === 403) {
    throw new Error(`The Danish business registry (cvrapi.dk) denied the request (HTTP ${response.status}). This is an authentication or access-control issue, not a transient error.`);
  }
  if (response.status >= 500) {
    throw new Error(`The Danish business registry (cvrapi.dk) returned a server error (HTTP ${response.status}). This is usually transient — please try again in a few minutes.`);
  }
  if (!response.ok) {
    throw new Error(`The Danish business registry (cvrapi.dk) returned an unexpected response (HTTP ${response.status}).`);
  }

  const data = await response.json() as any;
  if (!data || data.error) {
    const rawErr = data?.error || "";
    if (/quota/i.test(rawErr) || /limit/i.test(rawErr)) {
      throw new Error("The Danish business registry API quota has been temporarily exceeded. Please try again in a few hours.");
    }
    throw new Error(rawErr || `No Danish company found for query: ${JSON.stringify(query)}.`);
  }

  const cvrNumber = registerIdentifier(data.vat, "The Danish business registry (cvrapi.dk)", data.name);

  const address = [data.address, [data.zipcode, data.city].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");

  // A bankrupt or liquidating company has no end date until it is closed, so
  // "no end date" alone never meant active. creditbankrupt and creditstatus are
  // documented at https://cvrapi.dk/documentation (read 2026-12-23).
  const registrationStatus = data.enddate ? "ceased" : "active";
  const found = danishLegalSituation(data);
  const situation = data.enddate ? whenClosed(found) : found;

  return {
    company_name: data.name || null,
    cvr_number: cvrNumber,
    business_type: data.companydesc || "",
    industry_code: data.industrycode?.toString() || null,
    industry_description: data.industrydesc || null,
    address,
    start_date: data.startdate || null,
    employee_range: data.employees || null,
    status: statusFromSituation(registrationStatus, situation.category),
    registration_status: registrationStatus,
    legal_situation: situation.term ?? null,
    legal_situation_code: situation.code ?? null,
    legal_situation_description: situation.description,
    legal_situation_category: situation.category,
    vat_number: cvrNumber ? deriveVatDK(cvrNumber) : null,
  };
}

registerCapability("danish-company-data", async (input: CapabilityInput) => {
  // `company_name` is accepted because the error below has always promised it
  // and the name path beneath already works — the field simply was never read,
  // so every {"company_name": "LEGO"} call was rejected by a capability fully
  // able to answer it. Four such calls were lost in the 90 days to 2026-08-09
  // (LEGO, Novo Nordisk x2, Maersk).
  const rawInput = firstString(
    input,
    "cvr_number", "org_number", "company_number",
    "company_name", "name", "query", "task",
  );
  if (!rawInput) {
    throw new Error(
      "A Danish company identifier or name is required. Provide 'cvr_number' (8 digits) " +
        "or 'company_name'. Aliases accepted: org_number, company_number, name, query, task.",
    );
  }

  const trimmed = rawInput.trim();
  const cvrNumber = findCvrNumber(trimmed);

  let output: Record<string, unknown>;
  if (cvrNumber) {
    output = await fetchCompany({ cvr: cvrNumber });
  } else {
    const companyName = await extractCompanyName(trimmed);
    output = await fetchCompany({ name: companyName });

    // Name path: unlike the other registries in this catalog, cvrapi.dk's
    // `search=` parameter returns a single best-guess object, not a ranked
    // candidate list — there is no pool to score. A generic query still
    // returns SOME company with no signal it isn't the intended one
    // (verified live 2026-08-13: "Consulting" resolves to "Redmark
    // Consulting ApS", an arbitrary single hit — the #161 wrong-company
    // class). Classify what came back against what was asked and refuse
    // when it doesn't genuinely match, same discipline as the sibling
    // registries that do get a candidate pool.
    const returnedName = typeof output.company_name === "string" ? output.company_name : "";
    output.match_confidence = assertSingleResultMatch(companyName, returnedName, {
      jurisdictionLabel: "Danish",
      sourceDescription: "cvrapi.dk",
      extraClause: " with no ranked alternatives to fall back on",
      disambiguationHint: "Provide the CVR number (8 digits) for an exact lookup.",
    });
  }

  const cvrForRef = (output.cvr_number as string) || "";
  const primarySourceUrl = cvrForRef
    ? `https://datacvr.virk.dk/enhed/virksomhed/${cvrForRef}`
    : "https://datacvr.virk.dk/";

  // Evidence Tier framework labels + Tier 1 canonical aliases (DEC-20260518-A).
  // Resolves alias keys at runtime; only sets a canonical if not already present.
  {
    const o = output as Record<string, unknown>;
    if (o.legal_name === undefined) o.legal_name = (o.company_name ?? o.name);
    if (o.primary_registration_id === undefined) o.primary_registration_id = (o.company_number ?? o.registration_number ?? o.uen ?? o.fn_number ?? o.ico ?? o.krs_number ?? o.org_number ?? o.cnpj ?? o.reg_number ?? o.cvr_number);
    if (o.status === undefined) {
    if (typeof o.company_status === "string") o.status = o.company_status;
    else if (o.is_active === true || o.active === true) o.status = "active";
    else if (o.is_active === false || o.active === false) o.status = "inactive";
  }
    if (o.legal_form === undefined) o.legal_form = (o.business_type ?? o.company_type ?? o.entity_type ?? o.legal_form_code ?? o.legal_form_id);
    if (o.registered_address === undefined) o.registered_address = (o.address ?? o.office_address);
    if (o.date_incorporated === undefined) o.date_incorporated = (o.incorporation_date ?? o.registered_date ?? o.registration_date ?? o.founded ?? o.uen_issue_date ?? o.registered_at);
    o.tier_2_available = false;
    o.tier_2_available_reason = "cvrapi.dk free tier does not expose directors; Virk system-til-system direct integration tracked separately";
    o.ubo_availability = "unavailable_no_registry";
    o.ubo_availability_reason = "Danish beneficial ownership data integration in progress; coverage in v1.1.";
  }

  return {
    output,
    provenance: {
      source: "cvrapi.dk",
      source_url: "https://cvrapi.dk/",
      fetched_at: new Date().toISOString(),
      acquisition_method: "vendor_aggregation" as const,
      upstream_vendor: "cvrapi.dk",
      primary_source_reference: primarySourceUrl,
      attribution:
        "Data sourced from cvrapi.dk, a third-party JSON wrapper of the Danish Central Business Register (CVR). Underlying records are public-register data from Erhvervsstyrelsen (Danish Business Authority).",
      source_note:
        "Vendor-mediated public records. cvrapi.dk's redistribution terms are not formally published; CVR basic company data is on the EU High-Value Datasets list (Reg. (EU) 2023/138). Migration to direct datacvr.virk.dk system-to-system access is queued.",
    },
  };
});
