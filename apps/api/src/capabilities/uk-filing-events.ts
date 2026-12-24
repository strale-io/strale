import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { anySent, findUkCompany, firstText, isObject, openRegister, unreadable } from "../lib/uk-company-lookup.js";

/**
 * UK Filing Events — company filings from Companies House.
 *
 * Returns recent filing history for a UK company: accounts, annual returns,
 * officer changes, charges, confirmation statements, etc.
 *
 * Free API, requires API key (free registration).
 * Data source: Companies House Public Data API (developer.company-information.service.gov.uk)
 */

const FILING_CATEGORIES: Record<string, string> = {
  accounts: "Annual accounts filing",
  "annual-return": "Annual return / confirmation statement",
  "confirmation-statement": "Confirmation statement",
  "capital": "Capital-related filing",
  "change-of-name": "Company name change",
  "incorporation": "Incorporation document",
  "liquidation": "Liquidation-related filing",
  "miscellaneous": "Miscellaneous filing",
  "mortgage": "Charge/mortgage filing",
  officers: "Officer appointment or resignation",
  resolution: "Company resolution",
  "persons-with-significant-control": "PSC (beneficial ownership) change",
};

interface Filing {
  date?: string;
  type?: string;
  category?: string;
  description?: string;
  description_values?: Record<string, unknown>;
  paper_filed?: boolean;
  links?: { document_metadata?: string };
}

registerCapability("uk-filing-events", async (input: CapabilityInput) => {
  const name = firstText(input.company_name);
  if (!anySent(input.company_number) && !name) {
    throw new Error("Provide 'company_number' (e.g. 00445790) or 'company_name' (e.g. Rolls-Royce Holdings) to look up UK filing events.");
  }
  const maxEvents = Math.min(Number(input.max_events) || 15, 30);

  const register = openRegister();
  const company = await findUkCompany(register, { number: input.company_number, name }, input);
  const history = await register.read<{ items: Filing[]; total_count: number }>(
    `/company/${encodeURIComponent(company.number)}/filing-history?items_per_page=${maxEvents}`, "filing history",
  );
  if (!history) {
    throw inputRefusal(
      `'company_number' must be a company with filings on the register, and Companies House has no filing history for ${company.name} (${company.number}).`,
      "company_number",
      "Send 'company_number' as the Companies House number of a company with filings on the register.",
    );
  }
  // An answer without the list is not a company without filings.
  if (!Array.isArray(history.items) || history.items.some((item) => !isObject(item))) {
    throw unreadable("filing history", "the answer has no list of filings.");
  }
  const { record } = company;

  const filings = history.items.map((item) => ({
    date: item.date || null,
    type: item.type || null,
    category: item.category || null,
    category_description: (item.category && FILING_CATEGORIES[item.category]) || item.category || null,
    description: item.description || null,
    description_values: item.description_values || null,
    paper_filed: item.paper_filed || false,
    filing_url: item.links?.document_metadata
      ? `https://find-and-update.company-information.service.gov.uk${item.links.document_metadata}`
      : null,
  }));

  return {
    output: {
      company_name: company.name,
      company_number: company.number,
      company_status: company.status,
      company_type: record.type || null,
      incorporated: record.date_of_creation || null,
      sic_codes: record.sic_codes || null,
      registered_address: record.registered_office_address
        ? [
            record.registered_office_address.address_line_1,
            record.registered_office_address.address_line_2,
            record.registered_office_address.locality,
            record.registered_office_address.postal_code,
          ].filter(Boolean).join(", ")
        : null,
      total_filings: history.total_count ?? null,
      events_returned: filings.length,
      filings,
    },
    provenance: {
      source: "UK Companies House (developer.company-information.service.gov.uk)",
      fetched_at: new Date().toISOString(),
    },
  };
});
