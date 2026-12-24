import { registerCapability, type CapabilityInput } from "./index.js";
import { anySent, findUkCompany, firstText, isObject, openRegister, unreadable, type Register, type UkCompany } from "../lib/uk-company-lookup.js";
import { isUkOrEmpty } from "../lib/uk-company-number.js";
import { PSC_EXEMPTIONS, PSC_STATEMENTS, PSC_STATEMENTS_OF_MISSING_OWNERS, PSC_WITHHELD } from "../lib/uk-psc-texts.js";

/** Pages of 100. Longer lists are cut, and the answer says so. */
const MAX_PAGES = 5;

interface Psc {
  /** Absent for a person whose details the register withholds ("super-secure"). */
  name?: string;
  kind?: string;
  nationality?: string;
  country_of_residence?: string;
  date_of_birth?: { month: number; year: number };
  natures_of_control?: string[];
  notified_on?: string;
  ceased?: boolean;
  ceased_on?: string;
}
interface Statement { statement?: string; linked_psc_name?: string; notified_on?: string; ceased_on?: string }
interface ExemptionGroup { exemption_type?: string; items?: Array<{ exempt_from?: string; exempt_to?: string }> }

const isFormer = (item: Psc) => Boolean(item.ceased_on) || item.ceased === true;

const BANDS: ReadonlyArray<[string, string]> = [
  ["75-to-100", "75-100%"], ["50-to-75", "50-75%"], ["25-to-50", "25-50%"], ["more-than-25", "more than 25%"],
];

/** The highest band of shares held, or of voting rights or surplus assets when no band of shares is filed. */
function parseOwnershipLevel(natures: string[]): string {
  const shares = natures.filter((n) => n.includes("ownership-of-shares"));
  for (const filed of [shares, natures]) {
    const highest = BANDS.find(([code]) => filed.some((n) => n.includes(code)));
    if (highest) return highest[1];
  }
  if (natures.some((n) => n.includes("significant-influence") || n.includes("right-to-appoint"))) {
    return "significant-influence";
  }
  return "unknown";
}

function pscKindToType(kind: string): "individual" | "corporate" | "legal_person" {
  if (kind.startsWith("corporate-entity")) return "corporate";
  if (kind.startsWith("legal-person")) return "legal_person";
  return "individual";
}

registerCapability("beneficial-ownership-lookup", async (input: CapabilityInput) => {
  const companyName = firstText(input.company_name, input.name);
  const companyNumber = firstText(input.company_number);
  const jurisdiction = isUkOrEmpty(input.jurisdiction) ? "gb" : String(input.jurisdiction).trim().toLowerCase();

  if (!companyName && !anySent(input.company_number)) {
    throw new Error("At least one of 'company_name' or 'company_number' is required.");
  }

  if (jurisdiction !== "gb") {
    // Unsupported-jurisdiction envelope: `supported_jurisdiction: false`
    // discriminator; data fields dropped per discriminated-runtime-shape
    // pattern (PR #75/#76, DEC-20260428-B). `total_beneficial_owners: 0`
    // and `beneficial_owners: []` would falsely claim "this company has no
    // UBO" when the truth is "we don't support this jurisdiction yet."
    return {
      output: {
        company_name: companyName || null,
        company_number: companyNumber || null,
        jurisdiction,
        supported_jurisdiction: false,
        message: "Beneficial ownership lookup is currently available for UK companies only. More jurisdictions coming soon.",
        supported_jurisdictions: ["gb"],
      },
      provenance: { source: "none", fetched_at: new Date().toISOString() },
    };
  }

  const register = openRegister();
  const company = await findUkCompany(register, { number: input.company_number, name: companyName }, input);
  const base = `/company/${encodeURIComponent(company.number)}`;
  const [list, statementList] = await Promise.all([
    register.list<Psc>(`${base}/persons-with-significant-control`, "register of people with significant control", MAX_PAGES),
    // An array in the API's answers, though its reference page shows an object:
    // https://forum.companieshouse.gov.uk/t/sample-data-of-person-with-significant-control-statement-and-secure-person/1581
    register.list<Statement>(`${base}/persons-with-significant-control-statements`, "statements on people with significant control", MAX_PAGES),
  ]);
  const items = list?.items ?? [];
  const current = items.filter((item) => !isFormer(item));
  const complete = items.length >= (list?.total ?? 0);
  const statements = (statementList?.items ?? []).filter((item) => !item.ceased_on).map((item) => ({
    type: item.statement ?? null,
    description: PSC_STATEMENTS[item.statement ?? ""]?.replace("{linked_psc_name}", item.linked_psc_name ?? "A person with significant control") ?? null,
    notified_on: item.notified_on ?? null,
  }));
  // Unknown when a statement was not read, or has a code this tool does not know.
  const statementsKnown = (statementList?.items.length ?? 0) >= (statementList?.total ?? 0) && statements.every((s) => s.description !== null);

  const output: Record<string, unknown> = {
    company_name: company.name,
    company_number: company.number,
    jurisdiction: "gb",
    company_status: company.status ?? "unknown",
    beneficial_owners: current.map((item) => ({
      name: item.name ?? null,
      type: pscKindToType(item.kind ?? ""),
      nationality: item.nationality ?? null,
      country_of_residence: item.country_of_residence ?? null,
      date_of_birth: item.date_of_birth ? { month: item.date_of_birth.month, year: item.date_of_birth.year } : null,
      ownership_level: parseOwnershipLevel(item.natures_of_control ?? []),
      natures_of_control: item.natures_of_control ?? [],
      notified_on: item.notified_on ?? null,
    })),
    total_beneficial_owners: current.length,
    owners_list_complete: complete,
    owners_reported_missing: statements.some((s) => PSC_STATEMENTS_OF_MISSING_OWNERS.has(s.type ?? "")) || (statementsKnown ? false : null),
    register_statements: statements,
    has_psc_data: items.length > 0,
    data_source: "UK Companies House PSC Register",
  };
  const cut = complete ? "" : `The register lists ${list?.total} current and former entries and this answer covers the first ${items.length}. `;
  const filed = statements.length > 0 ? `Statement filed for the company: ${quote(statements)}.` : "";
  if (current.length === 0) {
    Object.assign(output, await whyNoOwners(register, company, items.length > 0, cut, filed));
  } else {
    const withheld = [...new Set(current.filter((item) => !item.name).map((item) => PSC_WITHHELD[item.kind ?? ""]).filter(Boolean))];
    const note = [cut.trim(), filed, ...withheld.map((text) => `On an owner without a name, the register says: "${text}".`)].filter(Boolean).join(" ");
    if (note) output.note = note;
  }

  return {
    output,
    provenance: { source: "company-information.service.gov.uk", fetched_at: new Date().toISOString() },
  };
});

const quote = (records: Array<{ type: string | null; description: string | null }>) =>
  records.map((r) => `"${r.description ?? r.type ?? "no text given"}"`).join("; ");

/**
 * What the register itself records for a company without a current owner: an
 * exemption, a filed statement, former owners only, or none of these.
 */
async function whyNoOwners(
  register: Register, company: UkCompany, hasFormer: boolean, cut: string, filed: string,
): Promise<Record<string, unknown>> {
  const record = await register.read<{ exemptions: Record<string, ExemptionGroup> }>(
    `/company/${encodeURIComponent(company.number)}/exemptions`, "exemptions",
  );
  const groups = record ? Object.values(record.exemptions ?? {}) : [];
  if (record && !(isObject(record.exemptions) && groups.every((group) => Array.isArray(group?.items)))) {
    throw unreadable("exemptions", "the answer has no list of exemptions.");
  }
  const exemptions = groups.flatMap((group) =>
    group.items!.filter((item) => !item.exempt_to).map((item) => ({
      type: group.exemption_type ?? null,
      description: PSC_EXEMPTIONS[group.exemption_type ?? ""]?.replace("{exempt_from}", item.exempt_from ?? "an unstated date") ?? null,
      exempt_from: item.exempt_from ?? null,
    })));

  const parts = [
    exemptions.length > 0 && `Exemption on the register: ${quote(exemptions)}.`,
    filed,
    hasFormer && "It lists former persons with significant control only.",
  ].filter(Boolean);
  return {
    // A list that was cut can still hold a current owner.
    no_owners_reason: cut ? "list_cut"
      : exemptions.length > 0 ? "exemption_recorded"
      : filed ? "statement_filed"
      : hasFormer ? "former_owners_only"
      : "nothing_filed",
    register_exemptions: exemptions,
    note:
      `${cut}The register shows no current person with significant control for ${company.name}${cut ? " in these" : ""}. ` +
      (parts.length > 0 ? parts.join(" ") : "It holds no exemption and no statement that says why.") +
      " This does not show that nobody owns or controls the company.",
  };
}
