// The three n8n workflows on /docs/n8n. The workflow files are public/n8n/<id>.json, in the form n8n
// accepts when pasted on its canvas. Everything about money is worked out from the catalogue's
// prices; test/n8n-workflows.test.ts keeps the files and this list in step.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatEur } from "../lib/format.ts";
import { REPO_ROOT, toolBySlug, type Tool } from "../lib/site-data.ts";
import type { SiteData } from "../lib/types.ts";

/** The countries the supplier check offers: the words in its form, with the tool each one runs. */
export const SUPPLIER_COUNTRIES: Record<string, string> = {
  Czechia: "cz-company-data",
  Estonia: "estonian-company-data",
  Finland: "finnish-company-data",
  France: "french-company-data",
  Norway: "norwegian-company-data",
  Poland: "polish-company-data",
  Slovakia: "slovak-company-data",
};

/** One check of a run: a tool, or one of several tools of which a run uses one. */
interface Check { label: string; slugs: string[] }

interface WorkflowCopy {
  id: string;
  title: string;
  lead: string;
  steps: string[];
  note: string;
  needs: string[];
  /** What the price buys, after "… for". */
  unit: string;
  checks: Check[];
  /** A bigger example of the same cost. */
  example: { times: number; text: string };
}

const WORKFLOWS: WorkflowCopy[] = [
  {
    id: "supplier-check",
    title: "Check a supplier before you pay an invoice",
    lead: "You copy the details from the invoice into a short form. The workflow checks them and suggests “pay” or “hold”, with the reasons. A person decides.",
    steps: [
      "Checks the length and check digits of the IBAN. If they are wrong, it stops checking there.",
      "Checks the VAT number and compares the name in the VAT register with the invoice.",
      "Looks up the company in an official register in its country, reads its status and compares its name and registration number with the invoice. Where the register gives a VAT number, it compares that too.",
      "Shows the suggestion and waits for a person to choose. It never pays anything.",
    ],
    note: "The checks do not show who owns the bank account. If the account is new or has changed, call the supplier on a number you already have.",
    needs: ["A Strale API key", "The supplier’s registration number, VAT number and IBAN"],
    unit: "one invoice",
    checks: [
      { label: "IBAN", slugs: ["iban-validate"] },
      { label: "VAT number", slugs: ["vat-validate"] },
      { label: "Company status", slugs: Object.values(SUPPLIER_COUNTRIES) },
    ],
    example: { times: 100, text: "100 invoices" },
  },
  {
    id: "vat-recheck",
    title: "Re-check your customers’ VAT numbers every month",
    lead: "On the first of the month the workflow checks every VAT number in your list. You get an email only when a result has changed, a new number is not valid, a check failed or the list is empty.",
    steps: [
      "Reads your customers from an n8n data table.",
      "Checks each VAT number once and compares the answer with last month’s.",
      "Emails you the numbers that changed and the ones it could not check.",
      "Saves the new results. A failed check never replaces the last known result.",
    ],
    note: "EU, Norwegian and Swiss numbers work. British numbers may come back as not checked.",
    needs: ["The Strale node and a Strale API key", "A data table in n8n with your customers", "An email account n8n can send from (SMTP)"],
    unit: "one customer",
    checks: [{ label: "VAT number", slugs: ["vat-validate"] }],
    example: { times: 100, text: "100 customers, once a month" },
  },
  {
    id: "website-check",
    title: "Check your websites every morning",
    lead: "Every morning at seven the workflow checks the websites you list and sends one email, with the sites that need a look at the top.",
    steps: [
      "Checks that each site answers, and how fast.",
      "Reads when its certificate expires and warns you three weeks ahead.",
      "Tests how fast the page loads on a simulated phone.",
      "Sends one email for all sites. A check that failed is written as “could not check”.",
    ],
    note: "This is one check a day, not round-the-clock monitoring. Speed scores vary from run to run, so look at the trend.",
    needs: ["A Strale API key", "An email account n8n can send from (SMTP)"],
    unit: "one website",
    checks: [
      { label: "Is it up", slugs: ["uptime-check"] },
      { label: "Certificate", slugs: ["ssl-check"] },
      { label: "Speed", slugs: ["page-speed-test"] },
    ],
    example: { times: 30, text: "one website for 30 days" },
  },
];

export interface PricedCheck { label: string; tools: Tool[]; free: boolean; price: string }
export interface N8nWorkflow extends Omit<WorkflowCopy, "checks" | "example"> {
  file: string;
  /** The file's text, which the copy button copies. */
  json: string;
  checks: PricedCheck[];
  /** Price of one unit while free calls last, and after that when the two differ. */
  cost: string;
  costWithoutFree: string | null;
  example: { text: string; cost: string };
}

const range = (low: number, high: number) => (low === high ? formatEur(low) : `${formatEur(low)} to ${formatEur(high)}`);

/** The workflows whose every check is on sale. One with a check that is off sale is left out until it is back. */
export function n8nWorkflows(data: SiteData): N8nWorkflow[] {
  const bySlug = toolBySlug(data);
  return WORKFLOWS.flatMap(({ checks, example, ...copy }) => {
    const priced = checks.map(({ label, slugs }) => {
      const tools = slugs.flatMap((slug) => bySlug.get(slug) ?? []);
      const prices = tools.map((t) => t.price_cents);
      const free = tools.length > 0 && tools.every((t) => t.free);
      return { label, tools, free, low: Math.min(...prices), high: Math.max(...prices), price: tools.length ? range(Math.min(...prices), Math.max(...prices)) : "" };
    });
    if (priced.some((c) => c.tools.length === 0)) return [];
    const paid = priced.filter((c) => !c.free);
    const low = paid.reduce((sum, c) => sum + c.low, 0);
    const high = paid.reduce((sum, c) => sum + c.high, 0);
    const all = (key: "low" | "high") => priced.reduce((sum, c) => sum + c[key], 0);
    return [{
      ...copy,
      file: `/n8n/${copy.id}.json`,
      json: readFileSync(resolve(REPO_ROOT, "apps/web/public/n8n", `${copy.id}.json`), "utf8").trim(),
      checks: priced.map(({ label, tools, free, price }) => ({ label, tools, free, price })),
      cost: range(low, high),
      costWithoutFree: paid.length < priced.length ? range(all("low"), all("high")) : null,
      example: { text: example.text, cost: range(low * example.times, high * example.times) },
    }];
  });
}

/** The supplier check's countries whose company tool is on sale, in words. */
export function supplierCountries(data: SiteData): string[] {
  const bySlug = toolBySlug(data);
  return Object.entries(SUPPLIER_COUNTRIES).filter(([, slug]) => bySlug.has(slug)).map(([country]) => country);
}
