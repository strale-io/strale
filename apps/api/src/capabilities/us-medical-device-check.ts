import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { cleanPhrase, companyPhrases, shorterName, spellings, straight } from "./lib/openfda-phrase.js";

/**
 * us-medical-device-check — FDA 510(k) clearances and device registration and
 * listing for a company, device, 510(k) number or product code, from openFDA.
 *
 * Data rule DEC-20261023-A, preferred lane: openFDA's terms dedicate the data
 * to the public domain (CC0 1.0) and allow commercial use, with credit asked
 * for (lib/vendor-terms.data.json has the sentence).
 *
 * Two datasets, one call each per request:
 *   - /device/510k.json                premarket notifications the FDA decided
 *                                      on, De Novo grants included (DEN...).
 *   - /device/registrationlisting.json establishments and the devices they list.
 *
 * What FDA registration is not: an establishment registers itself and lists
 * its own devices. Neither step is FDA approval, clearance or authorisation
 * (21 CFR 807.39), and a 510(k) clearance is not an approval either. The
 * output says so on every call.
 *
 * Personal data: the 510(k) `contact`, the US agent, and the owner-operator's
 * official correspondent and contact address name people with phone numbers and
 * e-mail addresses. The mapping below is an allow-list that never reads them,
 * nor any address, DUNS number or GMDN term. A company can be named after a
 * person, so where an applicant or establishment is (city, state, country) is
 * left out as well: the approved personal-data category is names only.
 *
 * Failure rule (lib/upstream-result.ts): openFDA answers "no matches" with
 * HTTP 404 and code NOT_FOUND, which is an answer. Anything else that is not a
 * reply is never read as "none on record": both datasets must answer or the
 * call throws UpstreamUnavailableError, unbilled. The keyless allowance (240 a
 * minute, 1,000 a day per IP address) is shared with fda-safety-search; a used
 * up allowance answers 429 and is unbilled too.
 */

const CLEARANCES = "https://api.fda.gov/device/510k.json";
const LISTINGS = "https://api.fda.gov/device/registrationlisting.json";
const CLEARANCES_LABEL = "openFDA 510(k) clearances";
const LISTINGS_LABEL = "openFDA device registration and listing";
const TIMEOUT_MS = 10_000;
/** A registrant can list hundreds of trade names and products on one record. */
const MAX_NAMES = 10;
const MAX_PRODUCTS = 10;

export const NOT_APPROVAL =
  "FDA registration and device listing are not FDA approval, clearance or authorisation: a company registers itself and " +
  "lists its own devices. A 510(k) clearance means the FDA found the device substantially equivalent to one already " +
  "legally marketed; it is not an FDA approval either.";

export const RECALLS_NOT_CHECKED =
  "Recalls were not checked; the FDA's public Medical Device Recalls database, on accessdata.fda.gov, has them.";

export const ATTRIBUTION =
  "Data provided by the U.S. Food and Drug Administration (openFDA, open.fda.gov). The FDA does not validate " +
  "openFDA results and does not endorse Strale. Do not rely on it for medical care decisions.";

type Row = Record<string, unknown>;

// ─── Input ───────────────────────────────────────────────────────────────────

export interface DeviceQuery {
  company: string | null;
  /** The phrases looked up for the company; empty when no company was given. */
  company_searched: string[];
  device_name: string | null;
  k_number: string | null;
  product_code: string | null;
}

function present(v: unknown): boolean {
  return v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
}

export function normalizeKNumber(raw: unknown): string {
  const cleaned = (typeof raw === "string" ? raw : "").trim().toUpperCase().replace(/^510\(K\)/, "").replace(/[\s\-#:.]/g, "");
  if (/^P\d{6}/.test(cleaned)) {
    throw new Error("'k_number' takes a 510(k) or De Novo number (K262472, DEN160014). A P number is a premarket approval (PMA), which this tool does not cover.");
  }
  if (!/^(?:K|BK|DEN)\d{6}$/.test(cleaned)) {
    throw new Error("'k_number' must be a 510(k) number such as K262472, or a De Novo number such as DEN160014.");
  }
  return cleaned;
}

export function readQuery(input: CapabilityInput): DeviceQuery {
  const q: DeviceQuery = { company: null, company_searched: [], device_name: null, k_number: null, product_code: null };
  if (present(input.company_name)) {
    cleanPhrase(input.company_name, "company_name"); // refuses what cannot be searched
    q.company = straight(input.company_name);
    q.company_searched = companyPhrases(q.company).map((p) => cleanPhrase(p, "company_name"));
  }
  if (present(input.device_name)) q.device_name = cleanPhrase(input.device_name, "device_name");
  if (present(input.k_number)) q.k_number = normalizeKNumber(input.k_number);
  if (present(input.product_code)) {
    const code = String(input.product_code).trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(code)) throw new Error("'product_code' must be a three-letter FDA product code, such as SBH.");
    q.product_code = code;
  }
  if (!q.company && !q.device_name && !q.k_number && !q.product_code) {
    throw new Error("Provide 'company_name', 'device_name', 'k_number' (e.g. K262472) or 'product_code' (e.g. SBH).");
  }
  return q;
}

// ─── Search expressions ──────────────────────────────────────────────────────

/** Any of the phrases in any of these fields. Values are cleaned above, so no quote can end a phrase. */
function anyOf(fields: string[], ...values: string[]): string {
  return `(${fields.flatMap((f) => values.flatMap(spellings).map((s) => `${f}:"${s}"`)).join(" OR ")})`;
}

export function clearanceSearch(q: DeviceQuery): string {
  return [
    q.k_number && anyOf(["k_number"], q.k_number),
    q.company_searched.length > 0 && anyOf(["applicant"], ...q.company_searched),
    q.device_name && anyOf(["device_name", "openfda.device_name"], q.device_name),
    q.product_code && anyOf(["product_code"], q.product_code),
  ].filter(Boolean).join(" AND ");
}

export function listingSearch(q: DeviceQuery): string {
  return [
    q.k_number && anyOf(["k_number"], q.k_number),
    q.company_searched.length > 0 && anyOf(["registration.name", "registration.owner_operator.firm_name"], ...q.company_searched),
    q.device_name && anyOf(["proprietary_name", "products.openfda.device_name"], q.device_name),
    q.product_code && anyOf(["products.product_code"], q.product_code),
  ].filter(Boolean).join(" AND ");
}

// ─── Source ──────────────────────────────────────────────────────────────────

interface OpenFdaResult {
  total: number;
  rows: Row[];
  /** The dataset's own update date; openFDA leaves it out of a no-match reply. */
  lastUpdated: string | null;
}

async function openFda(endpoint: string, label: string, search: string, sort: string, limit: number): Promise<OpenFdaResult> {
  const params = [`search=${encodeURIComponent(search)}`, `sort=${encodeURIComponent(sort)}`, `limit=${limit}`].join("&");
  let res: Response;
  try {
    // The caller's values only reach quoted phrases in the search expression.
    // unguarded-fetch-ok: fixed api.fda.gov host
    res = await fetch(`${endpoint}?${params}`, {
      headers: { "User-Agent": STRALE_REGISTRY_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw fetchUnavailable(label, err);
  }
  if (res.status === 429) {
    throw new UpstreamUnavailableError(
      label,
      "HTTP 429: the shared keyless allowance (240 requests a minute, 1,000 a day) is used up; retry later.",
      { code: "HTTP 429", retryable: true },
    );
  }
  if (!res.ok && res.status !== 404) throw httpUnavailable(label, res.status);

  let body: Row;
  try {
    body = await readJsonWithLimit<Row>(res);
  } catch (err) {
    // A 404 page that is not openFDA's JSON is a missing endpoint, not "none".
    if (res.status === 404) throw httpUnavailable(label, 404);
    throw fetchUnavailable(label, err);
  }
  if (res.status === 404) {
    if ((body?.error as Row | undefined)?.code === "NOT_FOUND") return { total: 0, rows: [], lastUpdated: null };
    throw httpUnavailable(label, 404);
  }
  const meta = body?.meta as Row | undefined;
  const total = (meta?.results as Row | undefined)?.total;
  if (!Array.isArray(body?.results) || typeof total !== "number") {
    throw new UpstreamUnavailableError(label, "the reply was not a list of records.", { code: "unparseable", retryable: false });
  }
  return {
    total,
    rows: body.results.filter((r): r is Row => typeof r === "object" && r !== null && !Array.isArray(r)),
    lastUpdated: str(meta?.last_updated),
  };
}

// ─── Mapping (allow-lists) ───────────────────────────────────────────────────

function str(v: unknown): string | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  return s === "" ? null : s;
}

function obj(v: unknown): Row {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : {};
}

function strings(v: unknown): string[] {
  return (Array.isArray(v) ? v : [v]).map(str).filter((s): s is string => s !== null);
}

export function mapClearance(r: Row) {
  const k = str(r.k_number);
  const fda = obj(r.openfda);
  return {
    k_number: k,
    route: k?.startsWith("DEN") ? "De Novo" : "510(k)",
    device_name: str(r.device_name),
    applicant: str(r.applicant),
    decision: str(r.decision_description),
    decision_code: str(r.decision_code),
    decision_date: str(r.decision_date),
    date_received: str(r.date_received),
    product_code: str(r.product_code),
    device_type: str(fda.device_name),
    device_class: str(fda.device_class),
    regulation_number: str(fda.regulation_number),
    medical_specialty: str(r.advisory_committee_description),
  };
}

/** From openFDA's field reference for registration.status_code. */
const REGISTRATION_STATUS: Record<string, string> = {
  "1": "active",
  "5": "active, awaiting a registration number",
};

/** Puts the entries that match what the caller asked for first, then cuts. */
function matchesFirst<T>(items: T[], matches: (item: T) => boolean, max: number): T[] {
  return [...items.filter(matches), ...items.filter((i) => !matches(i))].slice(0, max);
}

export function mapListing(r: Row, q: DeviceQuery) {
  const reg = obj(r.registration);
  const status = str(reg.status_code);
  const wanted = q.device_name === null ? [] : spellings(q.device_name).map((s) => s.toLowerCase());
  const names = strings(r.proprietary_name);
  const products = (Array.isArray(r.products) ? r.products : []).map((p) => {
    const row = obj(p);
    const fda = obj(row.openfda);
    return {
      product_code: str(row.product_code),
      device_type: str(fda.device_name),
      device_class: str(fda.device_class),
      regulation_number: str(fda.regulation_number),
      listed_since: str(row.created_date),
    };
  });
  const cites = [...new Set([str(r.k_number), str(r.pma_number)].filter((s): s is string => s !== null))];
  return {
    establishment: str(reg.name),
    owner_operator: str(obj(reg.owner_operator).firm_name),
    registration_number: str(reg.registration_number),
    registration_status: status === null ? null : REGISTRATION_STATUS[status] ?? `code ${status}`,
    registration_expires_year: str(reg.reg_expiry_date_year),
    establishment_types: strings(r.establishment_type),
    trade_names: matchesFirst(names, (n) => wanted.some((w) => n.toLowerCase().includes(w)), MAX_NAMES),
    trade_names_total: names.length,
    products: matchesFirst(products, (p) => q.product_code !== null && p.product_code === q.product_code, MAX_PRODUCTS),
    products_total: products.length,
    marketing_submissions_cited: cites,
  };
}

registerCapability("us-medical-device-check", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const limit = readBoundedInt(input.limit, "limit", { min: 1, max: 25, fallback: 10 });

  // Both must answer: half an answer would read as "none on record" for the rest.
  const [clearances, listings] = await Promise.all([
    openFda(CLEARANCES, CLEARANCES_LABEL, clearanceSearch(q), "decision_date:desc", limit),
    openFda(LISTINGS, LISTINGS_LABEL, listingSearch(q), "products.created_date:desc", limit),
  ]);

  const matches = (r: OpenFdaResult, one: string, many: string) =>
    `${r.total} ${r.total === 1 ? one : many}` + (r.total > r.rows.length ? ` (showing the newest ${r.rows.length} of ${r.total})` : "");
  const parts = [
    `${matches(clearances, "510(k) or De Novo decision", "510(k) or De Novo decisions")} and ` +
      `${matches(listings, "device listing record", "device listing records")} match.`,
  ];
  if (q.company_searched.length > 0) {
    parts.push(
      `Company name searched: ${q.company_searched.map((p) => `"${p}"`).join(" or ")}. Only records with these words are ` +
        "counted: those under another name of the company or its group are not, and an unrelated company sharing the words is.",
    );
    if (clearances.total === 0 || listings.total === 0) {
      const shorter = shorterName(q.company_searched[q.company_searched.length - 1]);
      parts.push(
        "An empty list therefore does not mean the company has no cleared or registered devices: the FDA may have it under a " +
          "shorter, older or differently written name" + (shorter ? `, so also try a shorter form, such as "${shorter}".` : "."),
      );
    }
  }
  if (clearances.total === 0) {
    parts.push("No match among 510(k) and De Novo decisions does not mean the device is unlawful: many low-risk devices are exempt, and high-risk ones go through premarket approval, which is not searched here.");
  }
  if (listings.total === 0 && q.k_number) {
    parts.push("Registrants cite one submission per listing, often an earlier one, so a cleared device can have no listing under this number; try the company or device name.");
  }
  parts.push(RECALLS_NOT_CHECKED);

  return {
    output: {
      query: q,
      result: clearances.total + listings.total > 0 ? "found" : "not_found",
      summary: parts.join(" "),
      not_fda_approval: NOT_APPROVAL,
      clearances_total: clearances.total,
      clearances_returned: clearances.rows.length,
      clearances: clearances.rows.map(mapClearance),
      listings_total: listings.total,
      listings_returned: listings.rows.length,
      listings: listings.rows.map((r) => mapListing(r, q)),
      data_as_of: { clearances: clearances.lastUpdated, registration_and_listing: listings.lastUpdated },
      attribution: ATTRIBUTION,
    },
    provenance: {
      source: "openFDA 510(k) clearances and device registration and listing (U.S. Food and Drug Administration)",
      fetched_at: new Date().toISOString(),
    },
  };
});
