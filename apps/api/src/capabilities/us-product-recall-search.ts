import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit, ResourceLimitError } from "../lib/resource-limits.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { companyNames, holds, likePattern, spellings, words } from "./lib/cpsc-names.js";

/**
 * US product recall search: CPSC (Consumer Product Safety Commission)
 * official Recalls API, hosted at saferproducts.gov. Free, no API key,
 * zero-auth REST endpoint returning JSON. Covers all US consumer product
 * recalls, including manufacturer, hazard, and remedy detail.
 *
 * Note: www.cpsc.gov itself sits behind bot protection that blocks
 * automated requests; the *api* host (saferproducts.gov) is the documented
 * public interface and is unaffected, see
 * https://www.cpsc.gov/Recalls/CPSC-Recalls-Application-Program-Interface-API-Information
 *
 * A company is searched in five fields, because the CPSC's `Manufacturer`
 * field alone answers a different question: 47% of recalls leave it empty.
 * IKEA is its manufacturer in 12 recalls, and in the title of 59. Recalls from
 * late 2026 on name the company only in the title and the `Retailers` field.
 */

const CPSC_API = "https://www.saferproducts.gov/RestWebServices/Recall";
const SOURCE = "CPSC Recalls API";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LISTED = 25;
const TIMEOUT_MS = 12_000;
/** The whole register is 28 MB (2026-12-23), and one broad title word can match most of it. */
const MAX_TITLE_BYTES = 48 * 1024 * 1024;
const MAX_COMPANY_BYTES = 12 * 1024 * 1024;
/** A recall that is always there, asked for before an empty answer is believed. */
const CONTROL = { number: "24065", id: 9806 };

interface Named {
  Name?: string | null;
}
interface CpscProduct {
  Name?: string;
  Model?: string;
  NumberOfUnits?: string;
}
interface CpscRecall {
  RecallID: number;
  RecallNumber?: string;
  RecallDate?: string;
  Title?: string;
  Description?: string;
  URL?: string;
  Products?: CpscProduct[];
  Manufacturers?: Named[];
  Importers?: Named[];
  Distributors?: Named[];
  Retailers?: Named[];
  Hazards?: Named[];
}

const COMPANY_FIELDS = ["RecallTitle", "Manufacturer", "Importer", "Distributor", "Retailer"] as const;
type Role = "title" | "manufacturer" | "importer" | "distributor" | "seller" | "sales_information";
interface CompanyMatch {
  /** Which of the searched names the recall holds. */
  name: string;
  named_in: Role[];
  as_listed: string | null;
}

function readText(input: CapabilityInput, field: string): string {
  const value = input[field];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new Error(`'${field}' must be a string.`);
  const text = value.trim();
  if (text.length > 150) throw new Error(`'${field}' must be 150 characters or fewer.`);
  if (text && words(text).join("").length < 2) throw new Error(`'${field}' must be a name or phrase with at least two Latin letters or digits.`);
  return text;
}

function readDate(input: CapabilityInput, field: string): string {
  const value = input[field];
  if (value === undefined || value === null || value === "") return "";
  const text = String(value).trim();
  // The source answers an impossible date with an error record, not an error.
  const real = DATE_RE.test(text) && text >= "1900" && new Date(`${text}T00:00:00Z`).toJSON()?.startsWith(text);
  if (!real) throw new Error(`'${field}' must be an ISO date (YYYY-MM-DD).`);
  return text;
}

async function fetchRecalls(params: Record<string, string>, deadline: AbortSignal, maxBytes: number): Promise<CpscRecall[]> {
  const response = await fetch(`${CPSC_API}?${new URLSearchParams({ format: "json", ...params })}`, {
    headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
    signal: deadline,
  });
  if (!response.ok) throw new UpstreamUnavailableError(SOURCE, `HTTP ${response.status}`, { code: `HTTP ${response.status}` });
  let data: unknown;
  try {
    data = await readJsonWithLimit(response, maxBytes);
  } catch (err) {
    // A title search has room for the whole register, so only a name can be too broad.
    if (err instanceof ResourceLimitError && maxBytes === MAX_COMPANY_BYTES) {
      throw new Error("'manufacturer' must be more specific: this name matches too many recalls to read.");
    }
    if (err instanceof ResourceLimitError) throw new UpstreamUnavailableError(SOURCE, "the reply was larger than the whole register", { cause: err });
    if (err instanceof SyntaxError) throw new UpstreamUnavailableError(SOURCE, "the reply was not JSON", { cause: err });
    throw err;
  }
  // Its own failures arrive as HTTP 200 with one record: RecallID 0 and the
  // error text as the title. Read as data, that is a recall that never was.
  if (!Array.isArray(data) || data.some((r) => !r || typeof r !== "object" || !Number.isInteger(r.RecallID) || r.RecallID <= 0)) {
    throw new UpstreamUnavailableError(SOURCE, "the reply was not a list of recalls");
  }
  return data as CpscRecall[];
}

const listed = (entries?: Named[]) => (entries ?? []).map((e) => e?.Name?.trim()).filter((n): n is string => Boolean(n));
/** "Acme Inc., of Austin, Texas" is matched as "Acme Inc.", so a town is never taken for a company. */
const withoutPlace = (entry: string) => entry.replace(/,\s*of\s+\p{Lu}[^]*$/u, "");
/** `Retailers` holds sales text ("Target stores nationwide from May 2024 ...") and, lately, the company itself. */
const isSalesText = (entry: string) =>
  /\b(?:stores?|online|sold|nationwide|dealers?|retailers?|websites?|catalogs?)\b|\bfrom \w+ (?:\d{1,2}, )?\d{4}|\bfor (?:about|between|up to)\b|\$\d/i.test(entry)
  || !/,\s*of\s+\p{Lu}|\b(?:dba|d\/b\/a|inc|llc|ltd|corp|co)\b/iu.test(entry);

function matchCompany(recall: CpscRecall, names: Array<{ name: string; wanted: string[] }>): CompanyMatch | null {
  const sellers = listed(recall.Retailers);
  const fields: Array<[Role, string[]]> = [
    ["title", recall.Title ? [recall.Title] : []],
    ["manufacturer", listed(recall.Manufacturers).map(withoutPlace)],
    ["importer", listed(recall.Importers).map(withoutPlace)],
    ["distributor", listed(recall.Distributors).map(withoutPlace)],
    ["seller", sellers.filter((s) => !isSalesText(s)).map(withoutPlace)],
    ["sales_information", sellers.filter(isSalesText)],
  ];
  const every = names.flatMap((n) => n.wanted);
  const found = fields.map(([role, texts]) => [role, texts.filter((t) => holds(t, every))] as const).filter(([, texts]) => texts.length);
  if (!found.length) return null;
  const name = names.find((n) => found.some(([, texts]) => texts.some((t) => holds(t, n.wanted))))!.name;
  const party = found.find(([role]) => role !== "title" && role !== "sales_information");
  return { name, named_in: found.map(([role]) => role), as_listed: party?.[1][0].slice(0, 200) ?? null };
}

/** The title holds the phrase, whatever its punctuation, accents or spacing. Part of a word counts, as it always has here. */
function titleHolds(title: string, query: string): boolean {
  const text = words(title).join(" ");
  return spellings(query).some((s) => text.includes(s)) || text.includes(words(query).join(" ")) || holds(title, spellings(query));
}

registerCapability("us-product-recall-search", async (input: CapabilityInput) => {
  const query = readText(input, "query") || readText(input, "task");
  const manufacturer = readText(input, "manufacturer");
  if (!query && !manufacturer) {
    throw new Error("'query' (product/recall keyword) or 'manufacturer' is required.");
  }
  const dateFrom = readDate(input, "date_from");
  const dateTo = readDate(input, "date_to");
  if (dateFrom && dateTo && dateFrom > dateTo) throw new Error("'date_from' must be on or before 'date_to'.");

  const dates: Record<string, string> = {};
  if (dateFrom) dates.RecallDateStart = dateFrom;
  if (dateTo) dates.RecallDateEnd = dateTo;
  // One limit for the whole call, however many requests it takes.
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const names = manufacturer ? companyNames(manufacturer).map((name) => ({ name, wanted: spellings(name) })) : [];

  let fetched: CpscRecall[];
  if (query) {
    fetched = (await fetchRecalls({ RecallTitle: likePattern(query), ...dates }, deadline, MAX_TITLE_BYTES))
      .filter((r) => titleHolds(r.Title ?? "", query));
  } else {
    // The shorter name is the start of the longer one, so its pattern finds both.
    const pattern = likePattern(names[names.length - 1].name);
    // All five or none: a missing field would be an undercount sold as an answer.
    const lists = await Promise.all(COMPANY_FIELDS.map((field) => fetchRecalls({ [field]: pattern, ...dates }, deadline, MAX_COMPANY_BYTES)));
    fetched = [...new Map(lists.flat().map((r) => [r.RecallID, r])).values()];
  }

  const matches = fetched
    .map((recall) => ({ recall, company: names.length ? matchCompany(recall, names) : null }))
    .filter((m) => !names.length || m.company);
  const salesOnly = (m: (typeof matches)[number]) => m.company?.named_in.every((r) => r === "sales_information") ?? false;
  matches.sort((a, b) => Number(salesOnly(a)) - Number(salesOnly(b))
    || (b.recall.RecallDate ?? "").localeCompare(a.recall.RecallDate ?? ""));

  if (!matches.length) {
    const control = await fetchRecalls({ RecallNumber: CONTROL.number }, deadline, MAX_COMPANY_BYTES);
    if (!control.some((r) => r.RecallID === CONTROL.id)) {
      throw new UpstreamUnavailableError(SOURCE, "a recall known to exist did not come back, so an empty answer cannot be trusted");
    }
  }

  const recalls = matches.slice(0, LISTED).map(({ recall: r, company }) => ({
    recall_id: r.RecallID,
    recall_number: r.RecallNumber ?? null,
    recall_date: r.RecallDate ?? null,
    title: r.Title ?? null,
    description: r.Description ? r.Description.slice(0, 500) : null,
    hazard: r.Hazards?.[0]?.Name ? r.Hazards[0].Name.slice(0, 300) : null,
    manufacturers: listed(r.Manufacturers),
    importers: listed(r.Importers),
    distributors: listed(r.Distributors),
    ...(company ? { company_match: company } : {}),
    products: (r.Products ?? []).map((p) => ({
      name: p.Name ?? null,
      model: p.Model || null,
      units: p.NumberOfUnits ?? null,
    })),
    url: r.URL ?? null,
  }));

  const quoted = names.map((n) => `"${n.name}"`).join(" and ");
  const looser = names.length > 1 ? matches.filter((m) => m.company?.name === names[1].name).length : 0;
  const soldOnly = matches.filter(salesOnly).length;
  const notes: string[] = [];
  if (!matches.length) {
    notes.push(`No CPSC recall was found under ${[query && `the title phrase "${query}"`, quoted].filter(Boolean).join(" with ")}`
      + `${dateFrom || dateTo ? " in these dates" : ""}. This does not show that there are none: a recall can be filed under another name or wording.`);
  }
  if (query) notes.push("'query' is looked for in recall titles only, as one phrase. To search for a company, use 'manufacturer'.");
  if (names.length) {
    notes.push(`Recalls were searched for ${quoted}. Other brands, parent companies, subsidiaries and spellings are not included and need their own search.`);
  }
  if (looser) notes.push(`${looser} of the ${matches.length} hold only the shorter name "${names[1].name}", which another company can also use.`);
  if (soldOnly) notes.push(`${soldOnly} of the ${matches.length} name the company only in the sales information, usually as a shop that sold another company's product. They are listed last.`);
  if (matches.length > recalls.length) notes.push(`Showing ${recalls.length} of ${matches.length}. Use 'date_from' and 'date_to' to see the others.`);

  return {
    output: {
      query: {
        text: query || null,
        manufacturer: manufacturer || null,
        company_searched: names.map((n) => n.name),
        date_from: dateFrom || null,
        date_to: dateTo || null,
      },
      result_count: recalls.length,
      total_matches: matches.length,
      truncated: matches.length > recalls.length,
      recalls,
      notes,
    },
    provenance: {
      source: "saferproducts.gov",
      fetched_at: new Date().toISOString(),
      upstream_vendor: "U.S. Consumer Product Safety Commission (CPSC)",
      acquisition_method: "direct_api",
      primary_source_reference: "https://www.cpsc.gov/Recalls",
    },
  };
});
