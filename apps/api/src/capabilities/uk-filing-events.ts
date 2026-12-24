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

const MAX_EVENTS = 30;

/**
 * The codes of filing_history_status that stand for a history the register has:
 * https://github.com/companieshouse/api-enumerations/blob/master/filing_history_exceptions.yml
 * Its other codes start with "filing-history-not-available". For such a company 0 filings says nothing.
 */
const HISTORY_AVAILABLE: ReadonlySet<string> = new Set([
  "filing-history-available",
  "filing-history-available-no-images-limited-partnership-from-1988",
  "filing-history-available-limited-partnership-from-2014",
  "filing-history-available-assurance-company-before-2004",
]);

interface Filing {
  date?: string;
  type?: string;
  category?: string;
  description?: string;
  description_values?: Record<string, unknown>;
  paper_filed?: boolean;
}

registerCapability("uk-filing-events", async (input: CapabilityInput) => {
  const name = firstText(input.company_name);
  if (!anySent(input.company_number) && !name) {
    throw new Error("Provide 'company_number' (e.g. 00445790) or 'company_name' (e.g. Rolls-Royce Holdings) to look up UK filing events.");
  }
  const sent = Math.trunc(Number(input.max_events));
  const maxEvents = sent >= 1 ? Math.min(sent, MAX_EVENTS) : 15;

  const register = openRegister();
  const company = await findUkCompany(register, { number: input.company_number, name }, input);
  const history = await register.read<{ items: Filing[]; total_count: number; filing_history_status: string }>(
    `/company/${encodeURIComponent(company.number)}/filing-history?items_per_page=${maxEvents}`, "filing history",
  );
  if (!history) {
    throw inputRefusal(
      `'company_number' must be a company with filings on the register, and Companies House has no filing history for ${company.name} (${company.number}).`,
      "company_number",
      "Send 'company_number' as the Companies House number of a company with filings on the register.",
    );
  }
  // An answer without the list or its total is not a company without filings.
  const { items, total_count: total } = history;
  if (!Array.isArray(items) || typeof total !== "number") throw unreadable("filing history", "the answer has no list of filings or no total.");
  if (items.length < Math.min(maxEvents, total)) {
    throw unreadable("filing history", `the answer has ${items.length} filings, and the register counts ${total}.`);
  }
  const status = history.filing_history_status;
  if (total === 0 && status && !HISTORY_AVAILABLE.has(status)) {
    throw inputRefusal(
      `'company_number' must be a company whose filings Companies House holds, and for ${company.name} (${company.number}) it lists none and answers "${status}".`,
      "company_number",
      "Send 'company_number' as the Companies House number of a company with filings on the register.",
    );
  }
  // Companies House gives every filing these three.
  if (!items.every((item) => isObject(item) && item.date && item.type && item.description)) {
    throw unreadable("filing history", "a filing has no date, type or description.");
  }
  const { record } = company;

  const filings = items.map((item) => ({
    date: item.date || null,
    type: item.type || null,
    category: item.category || null,
    category_description: (item.category && FILING_CATEGORIES[item.category]) || item.category || null,
    description: item.description || null,
    description_values: item.description_values || null,
    paper_filed: item.paper_filed || false,
    // Companies House documents no public address for one filing. Its own link to
    // the document (links.document_metadata) opens only with an API key.
    filing_url: null,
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
      total_filings: total,
      events_returned: filings.length,
      filings,
    },
    provenance: {
      source: "UK Companies House (developer.company-information.service.gov.uk)",
      fetched_at: new Date().toISOString(),
    },
  };
});
