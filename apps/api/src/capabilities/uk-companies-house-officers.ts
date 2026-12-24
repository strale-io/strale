import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { anySent, findUkCompany, firstText, openRegister } from "../lib/uk-company-lookup.js";

/** Pages of 100. Longer lists are cut, and the answer says so. */
const MAX_PAGES = 5;
/** How many officers who have left are returned; the count is the register's. */
const RESIGNED_SHOWN = 20;

interface Officer {
  name: string;
  officer_role: string;
  appointed_on?: string;
  resigned_on?: string;
  nationality?: string;
  country_of_residence?: string;
  occupation?: string;
  date_of_birth?: { month: number; year: number };
  address?: { address_line_1?: string; address_line_2?: string; locality?: string; postal_code?: string };
}

const answerFor = (o: Officer) => ({
  name: o.name,
  role: o.officer_role,
  appointed_on: o.appointed_on ?? null,
  resigned_on: o.resigned_on ?? null,
  nationality: o.nationality ?? null,
  country_of_residence: o.country_of_residence ?? null,
  occupation: o.occupation ?? null,
  date_of_birth: o.date_of_birth ? `${o.date_of_birth.year}-${String(o.date_of_birth.month).padStart(2, "0")}` : null,
  address: o.address ? [o.address.address_line_1, o.address.address_line_2, o.address.locality, o.address.postal_code].filter(Boolean).join(", ") : null,
});

registerCapability("uk-companies-house-officers", async (input: CapabilityInput) => {
  const name = firstText(input.company_name);
  // Free text, which may hold a number or a name.
  const text = firstText(input.task);
  if (!anySent(input.company_number) && !name && !text) throw new Error("'company_number' or 'company_name' is required.");

  const register = openRegister();
  const company = await findUkCompany(register, { number: input.company_number, name, text }, input);
  const list = await register.list<Officer>(`/company/${encodeURIComponent(company.number)}/officers`, "officers", MAX_PAGES);
  if (!list || list.total === 0) {
    throw inputRefusal(
      `'company_number' must be a company with officers on the register, and Companies House lists none for ${company.name} (${company.number}).`,
      "company_number",
      "Send 'company_number' as the Companies House number of a company whose officers are on the register.",
    );
  }

  const active = list.items.filter((o) => !o.resigned_on);
  const resigned = list.items.filter((o) => o.resigned_on);
  // The counts are for the whole list. When it was cut, or changed between two pages, only the register's own count covers it.
  const resignedCount = list.ended ?? (list.items.length >= list.total ? resigned.length : null);
  const activeCount = resignedCount === null ? null : list.total - resignedCount;

  return {
    output: {
      company_name: company.name,
      company_number: company.number,
      company_status: company.status,
      total_officers: list.total,
      active_count: activeCount,
      resigned_count: resignedCount,
      active_list_complete: active.length === activeCount,
      resigned_list_complete: Math.min(resigned.length, RESIGNED_SHOWN) === resignedCount,
      active_officers: active.map(answerFor),
      resigned_officers: resigned.slice(0, RESIGNED_SHOWN).map(answerFor),
    },
    provenance: { source: "api.company-information.service.gov.uk", fetched_at: new Date().toISOString() },
  };
});
