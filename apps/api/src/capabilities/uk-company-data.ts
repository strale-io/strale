import { inputRefusal } from "../lib/capability-refusal.js";
import { isPlaceholder, looksLikeNumber } from "../lib/name-in-number-field.js";
import {
  anySent, findUkCompany, firstText, nameAsWritten, numberSent, openRegister, readUkCompanyName, unreadable,
  type UkCompany, type UkCompanyAsked,
} from "../lib/uk-company-lookup.js";
import { ukCompanyNumberFrom } from "../lib/uk-company-number.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { extractCompanyName } from "./lib/browserless-extract.js";

// UK VAT validation is handled by vat-validate.ts (which routes GB → HMRC v2),
// not by this Identity capability. Companies House (the source for this
// capability) does not return VAT data. See DEC-20260513-F + the Active Vendor
// Stack page row split (2026-05-13) for the post-Brexit routing rationale.

/** Pages of 100 officers. Longer lists are cut, and the answer says so. */
const MAX_OFFICER_PAGES = 5;

const canBeName = (text: string) => !isPlaceholder(text) && !looksLikeNumber(text, readUkCompanyName(text).form !== null);

/**
 * The company number in text, or null. Six or seven digits between a word and a
 * legal form belong to a name: "Sample 2010123 Limited" is not company 02010123.
 */
function numberIn(text: string, input: CapabilityInput): string | null {
  // First, since it also refuses a text that is too long to be one of these.
  const number = ukCompanyNumberFrom(text, input);
  const inName = [...text.matchAll(/(?<!\d)\d{6,7}\s+/g)].some((digits) => {
    if (!/\p{L}{3}/u.test(text.slice(0, digits.index))) return false;
    const after = text.slice(digits.index + digits[0].length).split(/\s+/).slice(0, 4);
    return after.some((_, i) => {
      const { base, form } = readUkCompanyName(`x ${after.slice(0, i + 1).join(" ")}`);
      return base === "x" && form !== null;
    });
  });
  return inName ? null : number;
}

/** A company name on its own. A value such as "unknown" is refused before any read: a company can be called so. */
function plainName(name: string): string {
  if (!isPlaceholder(name)) return name;
  throw inputRefusal(
    `'company_name' must be a company name, and it was sent as "${name}". ` +
      "For a company that is really called that, send its full registered name, legal form included.",
    "company_name", "Send 'company_name' as the full registered name, legal form included.",
  );
}

/**
 * The name in company_number, or null when it holds none. The field has always
 * taken a name too, and still does when nothing else names the company.
 */
function nameInNumberField(input: CapabilityInput): string | null {
  const value = input.company_number;
  if (typeof value !== "string" || !value.trim()) return null;
  if (anySent(input.company_name, input.task, input.name, input.company)) return null;
  const text = value.trim();
  if (numberIn(text, input)) return null;
  return canBeName(text) ? text : null;
}

/** The company name in free text, which a model picks out. Only a name that the text really holds is looked up. */
async function nameInText(text: string): Promise<string> {
  if (canBeName(text)) {
    const picked = await extractCompanyName(text, "UK");
    const name = canBeName(picked) ? nameAsWritten(picked, text) : null;
    if (name) return name;
  }
  throw inputRefusal(
    "'company_name' must be sent as the full registered name of a UK company: no company name was found in the text.",
    "company_name", "Send 'company_name' as the full registered name, legal form included.",
  );
}

async function companyAsked(input: CapabilityInput): Promise<UkCompanyAsked> {
  if (anySent(input.company_number)) {
    const name = nameInNumberField(input);
    return name ? { name } : { number: numberSent(input.company_number, input) };
  }
  const name = firstText(input.company_name);
  if (name) return { name: plainName(name) };
  const text = firstText(input.task);
  if (text) {
    const number = numberIn(text, input);
    return number ? { number } : { name: await nameInText(text) };
  }
  throw inputRefusal(
    "'company_number' or 'company_name' is required. Provide a UK Companies House number (8 digits) or company name.",
    "company_number",
    "Send 'company_number' as an 8-character UK Companies House number, or 'company_name' as a company name.",
  );
}

interface Officer { name?: string; officer_role?: string; appointed_on?: string; resigned_on?: string }

const answerFor = (o: Officer) => ({
  // Companies House marks corporate officers via the officer_role token
  // (e.g. "corporate-director", "corporate-secretary").
  type: String(o.officer_role ?? "").startsWith("corporate") ? "organisation" as const : "person" as const,
  name: o.name,
  role: o.officer_role ?? "",
  role_code: o.officer_role ?? "",
  start_date: o.appointed_on ?? null,
  // Companies House supplies partial DOB (year+month) for people; we
  // deliberately emit null for canonical-shape parity with NO/CZ/EE and
  // data minimization. The richer uk-companies-house-officers capability
  // carries the partial DOB for callers who need it.
  date_of_birth: null,
});

const statusMap: Record<string, string> = {
  active: "active",
  dissolved: "dissolved",
  liquidation: "in_liquidation",
  receivership: "receivership",
  "converted-closed": "closed",
  "voluntary-arrangement": "voluntary_arrangement",
  "insolvency-proceedings": "insolvency",
  administration: "administration",
  open: "active",
  closed: "closed",
};

function recordFields({ number, name, status, record }: UkCompany) {
  const addr = record.registered_office_address ?? {};
  const address = [addr.address_line_1, addr.address_line_2, addr.locality, addr.postal_code, addr.country].filter(Boolean).join(", ");
  const legalForm = record.type || null;
  const incorporated = record.date_of_creation || null;
  const statusWord = (status && statusMap[status]) || status || "unknown";
  return {
    company_name: name,
    company_number: number,
    business_type: legalForm,
    jurisdiction: record.jurisdiction || null,
    address,
    incorporation_date: incorporated,
    dissolution_date: record.date_of_cessation || null,
    status: statusWord,
    sic_codes: record.sic_codes || [],
    has_charges: record.has_charges || false,
    // Tier 1 names shared by every company register (DEC-20260518-A).
    legal_name: name,
    primary_registration_id: number,
    legal_form: legalForm,
    registered_address: address,
    date_incorporated: incorporated,
  };
}

registerCapability("uk-company-data", async (input: CapabilityInput) => {
  const asked = await companyAsked(input);
  const register = openRegister();
  const company = await findUkCompany(register, asked, input);

  const list = (await register.list<Officer>(`/company/${encodeURIComponent(company.number)}/officers`, "officers", MAX_OFFICER_PAGES))
    ?? { items: [], total: 0, ended: null };
  if (!list.items.every((o) => typeof o.name === "string" && o.name)) throw unreadable("officers", "an entry has no name.");
  const officers = list.items.filter((o) => !o.resigned_on);
  // When the list was cut, only the register's own counts cover all of it.
  const cut = list.items.length < list.total;
  const total = !cut ? officers.length : list.ended === null ? null : list.total - list.ended;
  const complete = officers.length === total;

  return {
    output: {
      ...recordFields(company),
      // How the name resolved. Only a company with exactly this name is answered for.
      ...(company.foundAs ? { match_confidence: "exact", matched_registry_name: company.foundAs } : {}),
      legal_representatives: officers.map(answerFor),
      total_legal_representatives: total,
      legal_representatives_complete: complete,
      // An entity with no active officers in the response must not claim that representative data is available.
      tier_2_available: officers.length > 0,
      tier_2_available_reason:
        (officers.length > 0
          ? "Legal representatives extracted from UK Companies House Officers register."
          : "No active officers returned by Companies House for this company.") +
        (complete ? "" : ` The list is not complete: ${list.items.length} of the register's ${list.total} officer entries were read.`),
      ubo_availability: "available",
      ubo_availability_reason: "Beneficial ownership data available via UK PSC register.",
    },
    provenance: { source: "api.company-information.service.gov.uk", fetched_at: new Date().toISOString() },
  };
});
