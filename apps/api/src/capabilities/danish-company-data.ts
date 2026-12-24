import { companyNameInText, plainCompanyName } from "./lib/company-name-input.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { ORG_NR, REGISTER_CHECKS, registerNumberFrom } from "../lib/register-number.js";
import { deriveVatDK } from "../lib/vat-derivation.js";
import { firstString } from "./lib/input-aliases.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { refuseOtherCountry } from "../lib/country-sent.js";
import { canBeName, holdsWords, isMeantAsNumber, nameRules, nameWithoutForm, quoteName, readCompanyName, theCompanyNamed } from "../lib/exact-company-name.js";
import { isSent, shownValue } from "../lib/name-in-number-field.js";
import { unreadable } from "../lib/register-read.js";
import { danishLegalSituation, statusFromSituation, whenClosed } from "./lib/registry-legal-situation.js";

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

/** Legal forms as they end a Danish company name: selskabsloven § 2, https://www.retsinformation.dk/eli/lta/2023/1168. */
const DANISH_NAMES = nameRules([
  { form: "A/S", written: ["a/s", "aktieselskab"] },
  { form: "ApS", written: ["aps", "anpartsselskab"] },
]);
const CVR_LABELS = { names: ["CVR", ORG_NR], words: ["cvr", "cvrnr", "dk", "nummer"], isVatNumber: true };
const DENMARK = { adjective: "Danish", own: ["DK", "DNK", "DENMARK", "DANMARK"], idField: "cvr_number" };

/** The company a call asks for: its CVR number, or a name. */
async function companyAsked(input: CapabilityInput): Promise<{ cvr: string } | { name: string }> {
  refuseOtherCountry(input, DENMARK);
  const nameSent = ["company_name", "name", "query", "task"].some((field) => isSent(input[field]));
  for (const field of ["cvr_number", "org_number", "company_number"]) {
    const sent = input[field];
    if (!isSent(sent)) continue;
    const text = typeof sent === "string" || typeof sent === "number" ? String(sent).trim() : "";
    const isName = canBeName(text, DANISH_NAMES);
    const cvr = isName || /\d/.test(text) ? findCvrNumber(text) : null;
    if (cvr !== null && isMeantAsNumber(text, cvr, CVR_LABELS, DANISH_NAMES)) return { cvr };
    if (isName && !nameSent) return { name: text };
    throw inputRefusal(
      `'cvr_number' must be a Danish CVR number (8 digits), and '${field}' was sent as ${shownValue(sent)}.`,
      "cvr_number", "Send 'cvr_number' as the 8-digit CVR number of the company.",
    );
  }
  const name = firstString(input, "company_name", "name");
  if (name) {
    const cvr = holdsWords(name, DANISH_NAMES) ? null : findCvrNumber(name);
    return cvr ? { cvr } : { name: plainCompanyName(name) };
  }
  const text = firstString(input, "query", "task").trim();
  if (!text) {
    throw new Error(
      "A Danish company identifier or name is required. Provide 'cvr_number' (8 digits) " +
        "or 'company_name'. Aliases accepted: org_number, company_number, name, query, task.",
    );
  }
  const cvr = findCvrNumber(text);
  if (cvr !== null && isMeantAsNumber(text, cvr, CVR_LABELS, DANISH_NAMES, true)) return { cvr };
  // The model that picks the name reads ANTHROPIC_API_KEY; named here so check-cost-class-coherence still sees it.
  // cost-class-coherence-exempt: ANTHROPIC_API_KEY (free text only; a CVR number or a name field skips it)
  return { name: await companyNameInText(text, "Danish", DANISH_NAMES) };
}

/** A company or an association. Anything else, a sole trader for one, can have a person's name. */
const isOrganisation = (name: string, legalForm: unknown) =>
  readCompanyName(name, DANISH_NAMES).form !== null || /selskab|forening|fond/i.test(String(legalForm ?? ""));

/**
 * A name is never answered with a company. cvrapi.dk gives one company for a
 * name and does not say if there are more (https://cvrapi.dk/documentation).
 * The company it gives is a candidate, with its number.
 */
async function refuseName(name: string): Promise<never> {
  const found = await fetchCompany({ name: nameWithoutForm(name, DANISH_NAMES) });
  const company = { id: String(found.cvr_number ?? ""), name: String(found.company_name ?? "") };
  if (!company.id || !company.name) throw unreadable("cvrapi.dk", "the company has no name or no CVR number.");
  if (!isOrganisation(company.name, found.business_type)) {
    throw inputRefusal(
      `No confident Danish registry match for ${quoteName(name)}: the source shows one company for a name and does not say if there are more, so a name is not enough. Send 'cvr_number' with the 8-digit CVR number.`,
      "cvr_number", "Send 'cvr_number' as the 8-digit CVR number of the company.",
    );
  }
  theCompanyNamed(
    name,
    { companies: [{ ...company, organisation: true }], incomplete: "the source shows one company for a name and does not say if there are more" },
    DANISH_NAMES,
    { country: "Danish", register: "cvrapi.dk", idField: "cvr_number", sendId: "Send 'cvr_number' with the 8-digit CVR number of the intended company." },
  );
  throw new Error("A Danish company name was not refused.");
}

function notFound(query: { cvr?: string; name?: string }): Error {
  return inputRefusal(
    `No Danish company found for ${query.cvr ? `CVR number ${query.cvr}` : quoteName(query.name ?? "")}.`,
    "cvr_number", "Send 'cvr_number' as the 8-digit number of a company in the Danish register.",
  );
}

async function fetchCompany(
  query: { cvr?: string; name?: string },
): Promise<Record<string, unknown>> {
  const params = new URLSearchParams({ country: "dk" });
  if (query.cvr) params.set("vat", query.cvr);
  else if (query.name) params.set("name", query.name);

  const url = `${CVR_API}?${params}`;
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": "Strale/1.0 (hello@strale.io) danish-company-data",
    },
    signal: AbortSignal.timeout(10000),
  });

  if (response.status === 404) throw notFound(query);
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
    if (rawErr === "NOT_FOUND") throw notFound(query);
    throw new Error(rawErr || "The Danish business registry (cvrapi.dk) gave an empty answer.");
  }
  if (query.cvr && String(data.vat) !== query.cvr) {
    throw unreadable("cvrapi.dk", "the answer is not the record of the CVR number that was asked for.");
  }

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
    company_name: data.name || "",
    cvr_number: String(data.vat || ""),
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
    vat_number: deriveVatDK(String(data.vat || "")),
  };
}

registerCapability("danish-company-data", async (input: CapabilityInput) => {
  const asked = await companyAsked(input);
  const output = "cvr" in asked ? await fetchCompany({ cvr: asked.cvr }) : await refuseName(asked.name);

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
