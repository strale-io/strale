import { registerCapability, type CapabilityInput } from "./index.js";
import { KINDS, searchCompany, type CompanyMatch, type Kind } from "./lib/cpsc-match.js";
import { finder, foreignLetters, plainText, spellings, words } from "./lib/cpsc-names.js";
import { getRegister, type Recall, type Role } from "./lib/cpsc-register.js";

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
 * The whole register is read and searched here (lib/cpsc-register.ts), because
 * the API's own company search answers a different question: its `Manufacturer`
 * field is empty in 47% of recalls. How a company is recognised is in
 * lib/cpsc-match.ts.
 */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const LISTED = 25;
const MAX_TEXT = 300;

function readText(input: CapabilityInput, field: string): string {
  const value = input[field];
  if (value === undefined || value === null) return "";
  if (typeof value !== "string") throw new Error(`'${field}' must be a string.`);
  const text = value.trim();
  if (text.length > MAX_TEXT) throw new Error(`'${field}' must be ${MAX_TEXT} characters or fewer.`);
  if (text && (foreignLetters(text) || words(text).join("").length < 2)) {
    throw new Error(`'${field}' must be a name or phrase in Latin letters, with at least two letters or digits.`);
  }
  return text;
}

function readDate(input: CapabilityInput, field: string): string {
  const value = input[field];
  if (value === undefined || value === null || value === "") return "";
  const text = String(value).trim();
  const real = DATE_RE.test(text) && text >= "1900" && new Date(`${text}T00:00:00Z`).toJSON()?.startsWith(text);
  if (!real) throw new Error(`'${field}' must be an ISO date (YYYY-MM-DD).`);
  return text;
}

/** The title holds the phrase, whatever its punctuation, accents or spacing. Part of a word counts, as it always has here. */
function titleSearch(query: string): (recall: Recall) => boolean {
  const raw = query.toLowerCase(), plain = words(query).join(" "), whole = spellings(query).map(finder);
  return ({ title, titleText }) => title.toLowerCase().includes(raw) || titleText.includes(plain) || whole.some((w) => w.test(titleText));
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

registerCapability("us-product-recall-search", async (input: CapabilityInput) => {
  const query = readText(input, "query") || readText(input, "task");
  const manufacturer = readText(input, "manufacturer");
  if (!query && !manufacturer) {
    throw new Error("'query' (product/recall keyword) or 'manufacturer' is required.");
  }
  const dateFrom = readDate(input, "date_from");
  const dateTo = readDate(input, "date_to");
  if (dateFrom && dateTo && dateFrom > dateTo) throw new Error("'date_from' must be on or before 'date_to'.");
  // Before the register is read, so a bare legal form is refused at once.
  const nameless = () => new Error("'manufacturer' must be a company name, not only a legal form such as \"Inc.\".");
  if (manufacturer && !searchCompany(manufacturer, [])) throw nameless();

  const register = await getRegister();
  const company = manufacturer ? searchCompany(manufacturer, register.recalls) : null;
  const inTitle = query ? titleSearch(query) : null;

  const found: Array<{ recall: Recall; match: CompanyMatch | null }> = [];
  for (const recall of register.recalls) {
    const match = company?.matches.get(recall) ?? null;
    const day = recall.date?.slice(0, 10) ?? "";
    if (company && !match) continue;
    if ((dateFrom && day < dateFrom) || (dateTo && (!day || day > dateTo))) continue;
    if (inTitle && !inTitle(recall)) continue;
    found.push({ recall, match });
  }
  const rank = ({ match }: (typeof found)[number]) => (match ? KINDS.indexOf(match.match) : 0);
  // "LG Electronics" before what only holds "LG".
  const nearness = ({ match }: (typeof found)[number]) => (match?.match === "similar_name" ? company!.searched.indexOf(match.name) : 0);
  found.sort((a, b) => rank(a) - rank(b) || nearness(a) - nearness(b) || (b.recall.date ?? "").localeCompare(a.recall.date ?? "") || b.recall.id - a.recall.id);
  const kinds = Object.fromEntries(KINDS.map((k) => [k, found.filter((f) => f.match?.match === k).length])) as Record<Kind, number>;

  const listed = (recall: Recall, role: Role) => recall.parties.filter((p) => p.role === role).map((p) => p.name);
  const recalls = found.slice(0, LISTED).map(({ recall: r, match }) => ({
    recall_id: r.id,
    recall_number: r.number,
    recall_date: r.date,
    title: r.title,
    description: r.description,
    hazard: r.hazard,
    manufacturers: listed(r, "manufacturer"),
    importers: listed(r, "importer"),
    distributors: listed(r, "distributor"),
    ...(match ? { company_match: match } : {}),
    products: r.products,
    url: r.url,
  }));

  const quoted = (company?.searched ?? []).map((n) => `"${n}"`).join(" and ");
  const notes: string[] = [];
  if (!found.length) {
    notes.push(`No CPSC recall was found under ${[query && `the title phrase "${query}"`, quoted].filter(Boolean).join(" with ")}`
      + `${dateFrom || dateTo ? " in these dates" : ""}. This does not show that there are none: a recall can be filed under another name or wording.`);
  }
  if (query) notes.push("'query' is looked for in recall titles only, as one phrase. To search for a company, use 'manufacturer'.");
  if (company) {
    if (found.length) {
      notes.push(`${count(kinds.company, "recall names", "recalls name")} a company with exactly a name you sent, apart from its legal form, punctuation or an 's, as maker, importer, distributor or seller. Two companies can share a name.`);
    }
    if (kinds.similar_name) notes.push(`${count(kinds.similar_name, "recall names", "recalls name")} a company with a longer or shorter name, even if only by a final s, or the name beside another company, such as its owner (match "similar_name"). It can be the same group or another company.`);
    if (kinds.title_only) notes.push(`${count(kinds.title_only, "recall has", "recalls have")} the name only as words in the title (match "title_only"), often about something else.`);
    if (kinds.sales_information) notes.push(`${count(kinds.sales_information, "recall has", "recalls have")} the name only in the text on where the product was sold (match "sales_information"), usually as a shop that sold another company's product.`);
    notes.push(`Recalls were searched for ${quoted}. Other brands, parent companies, subsidiaries and spellings are not included and need their own search.`);
  }
  if (found.length > recalls.length) notes.push(`Showing ${recalls.length} of ${found.length}. Use 'date_from' and 'date_to' to see the others.`);
  const readAt = new Date(register.readAt).toISOString();
  notes.push(`Searched in a copy of the register read from the CPSC at ${readAt}. A recall published after that is not in it.`);

  return {
    output: {
      query: {
        text: query || null,
        manufacturer: manufacturer || null,
        company_searched: company?.searched ?? [],
        date_from: dateFrom || null,
        date_to: dateTo || null,
      },
      result_count: recalls.length,
      total_matches: found.length,
      ...(company ? { matches_by_kind: kinds } : {}),
      truncated: found.length > recalls.length,
      recalls,
      notes,
      register: { read_at: readAt, recalls: register.recalls.length, newest_entry: register.newest },
    },
    provenance: {
      source: "saferproducts.gov",
      source_url: "https://www.saferproducts.gov/",
      fetched_at: readAt,
      attribution: "Source: U.S. Consumer Product Safety Commission (CPSC). CPSC does not endorse this service.",
      license: "Public information; recall notices may be freely copied and distributed (CPSC website policy)",
      license_url: "https://www.cpsc.gov/About-CPSC/Policies-Statements-and-Directives/Privacy-Policy",
      upstream_vendor: "U.S. Consumer Product Safety Commission (CPSC)",
      acquisition_method: "direct_api",
      primary_source_reference: "https://www.cpsc.gov/Recalls",
    },
  };
});
