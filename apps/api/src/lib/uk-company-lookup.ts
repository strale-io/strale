/**
 * Finds one company on the UK register for the tools that tie named people to
 * it (beneficial-ownership-lookup, uk-companies-house-officers).
 *
 * By number the lookup is exact. By name it answers only when one company has
 * the name asked for, legal form, case and punctuation aside. A company whose
 * name is only close is never answered for: the caller gets its name and number
 * and sends the number. Whether a company is active or dissolved never decides.
 */
import { remainingCallMs } from "./call-cost.js";
import { inputRefusal, MAX_REFUSAL_CANDIDATES } from "./capability-refusal.js";
import { classifyNameMatch, foldDiacritics, nameCandidateRefusal } from "./company-name-match.js";
import { readJsonWithLimit } from "./resource-limits.js";
import { ukCompanyNumberFrom } from "./uk-company-number.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "./upstream-result.js";

const API = "https://api.company-information.service.gov.uk";
/** The most Companies House returns at once: https://forum.companieshouse.gov.uk/t/max-number-of-officers-capped-at-100/2682 */
export const PAGE_SIZE = 100;
/** One read may take this long, and all reads of one call together `CALL_MS`. The API answers a call within 30 s. */
const READ_MS = 10_000;
const CALL_MS = 25_000;
/** Kept free before the caller's own deadline, so that the register's failure is the answer and not a cut call. */
const SPARE_MS = 1_000;

export interface UkCompany {
  number: string;
  name: string;
  /** Companies House's own status word, or null when the record has none. */
  status: string | null;
}

export const unreadable = (label: string, detail: string) =>
  new UpstreamUnavailableError(`Companies House ${label}`, detail, { code: "unparseable", retryable: false });
export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export interface RegisterList<T> {
  items: T[];
  /** How many entries the register says the list has. */
  total: number;
  /** The register's own count of officers who have left, when it gives one. */
  ended: number | null;
}

export interface Register {
  /** One resource, or null when it answers 404. Any other failure is the register's, an answer that is not a JSON object included. */
  read<T extends object>(path: string, label: string): Promise<Partial<T> | null>;
  /** A list resource, page by page, `maxPages` at most. Null when the register has no such list for the company. */
  list<T>(path: string, label: string, maxPages: number): Promise<RegisterList<T> | null>;
}

/** The Companies House register for one call. Its reads share one time budget. */
export function openRegister(): Register {
  let end: number;
  try {
    end = Date.now() + remainingCallMs(CALL_MS + SPARE_MS) - SPARE_MS;
  } catch {
    end = 0; // The call's own deadline has passed.
  }

  const read: Register["read"] = async <T extends object>(path: string, label: string) => {
    const key = process.env.COMPANIES_HOUSE_API_KEY;
    if (!key) throw new Error("COMPANIES_HOUSE_API_KEY is required.");
    const upstream = `Companies House ${label}`;
    const ms = Math.min(READ_MS, end - Date.now());
    if (ms <= 0) throw new UpstreamUnavailableError(upstream, "no time is left to read it; the register has been slow.", { code: "timeout" });
    let body: unknown;
    try {
      const response = await fetch(`${API}${path}`, {
        headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${key}:`).toString("base64")}` },
        signal: AbortSignal.timeout(ms),
      });
      if (response.status === 404) return null;
      if (!response.ok) throw httpUnavailable(upstream, response.status);
      body = await readJsonWithLimit<unknown>(response);
    } catch (err) {
      throw fetchUnavailable(upstream, err);
    }
    if (!isObject(body)) throw unreadable(label, "the answer is not a record.");
    return body as Partial<T>;
  };

  const list: Register["list"] = async <T>(path: string, label: string, maxPages: number) => {
    const items: T[] = [];
    let total = 0;
    let ended: number | null = null;
    for (let page = 0; page < maxPages; page += 1) {
      const start = page === 0 ? "" : `&start_index=${items.length}`;
      const data = await read<{ items: T[]; total_results: number; resigned_count: number }>(
        `${path}?items_per_page=${PAGE_SIZE}${start}`, label,
      );
      if (!data && page === 0) return null;
      // Without its items and its total, an answer cannot be told from an empty or a cut list.
      if (!data || !Array.isArray(data.items) || !data.items.every(isObject) || typeof data.total_results !== "number") {
        throw unreadable(label, "the answer has no list or no total.");
      }
      items.push(...data.items);
      total = data.total_results;
      ended = data.resigned_count ?? null;
      if (items.length >= total || data.items.length === 0) break;
    }
    return { items, total, ended };
  };

  return { read, list };
}

/** Legal forms as they end a name on the UK register, the Welsh ones included, each with the form it stands for. */
const LEGAL_FORMS: ReadonlyArray<[RegExp, string]> = [
  [/ (?:public limited company|plc|p l c|cwmni cyfyngedig cyhoeddus|ccc)$/, "plc"],
  [/ (?:limited liability partnership|llp|l l p|partneriaeth atebolrwydd cyfyngedig)$/, "llp"],
  [/ (?:limited partnership|lp|l p|partneriaeth cyfyngedig)$/, "lp"],
  [/ (?:community interest company|cic|c i c|cwmni buddiant cymunedol)$/, "cic"],
  [/ (?:unlimited|anghyfyngedig)$/, "unlimited"],
  [/ (?:limited|ltd|l t d|cyfyngedig|cyf)$/, "ltd"],
];

/**
 * A company name without case, punctuation, accents and legal form, and the
 * form it had. Symbols are part of the name ("$ample" is not "Ample", "C++" is
 * not "C"), except that "&", and a "+" between two words, stand for AND.
 */
export function readUkCompanyName(name: string): { base: string; form: string | null } {
  const text = ` ${foldDiacritics(name.toLowerCase())}`
    .replace(/['’‘`´]/g, "")
    .replace(/&|(?<=[\p{L}\p{N}])\+(?=[\p{L}\p{N}])|(?<=\s)\+(?=\s)/gu, " and ")
    .replace(/[^\p{L}\p{N}\p{S}#%@*]+/gu, " ")
    .trimEnd();
  const found = LEGAL_FORMS.find(([ending]) => ending.test(text));
  const base = (found ? text.replace(found[0], "") : text).trim()
    // "J.D. Example" and "JD Example": initials are written with and without dots.
    .replace(/(?<!\S)\p{L}(?: \p{L})+(?!\S)/gu, (letters) => letters.replace(/ /g, ""));
  // Punctuation or a legal form is the whole name ("!!! Ltd"): compared as it was written.
  if (!base) return { base: name.trim().toLowerCase(), form: null };
  return { base, form: found ? found[1] : null };
}

interface SearchHit { title?: string; company_number?: string; company_status?: string }
const listed = (hits: SearchHit[]) =>
  hits.slice(0, MAX_REFUSAL_CANDIDATES)
    .map((h) => `${h.title} (${h.company_number}${h.company_status ? `, ${h.company_status}` : ""})`)
    .join("; ");
const SEND_NUMBER = "Send 'company_number' with the Companies House number of the intended company.";

/** The first hits of the company search, and whether they are all of them. A search always has an answer, so a 404 is a failure too. */
async function search(register: Register, query: string): Promise<{ hits: SearchHit[]; all: boolean }> {
  const found = await register.read<{ items: SearchHit[]; total_results: number }>(
    `/search/companies?${query}&items_per_page=${PAGE_SIZE}`, "search",
  );
  if (!Array.isArray(found?.items)) throw unreadable("search", "the answer has no list of companies.");
  return {
    hits: found.items.filter((h) => h?.title && h.company_number),
    all: typeof found.total_results === "number" && found.items.length >= found.total_results,
  };
}

/**
 * The number of the one company called `asked`. Refuses, uncharged, when there
 * is none or more than one. A common name has more hits than one page. A second
 * company with the name could then be further down, so the search is asked again
 * for the names the register holds as equal to this one:
 * https://developer-specs.company-information.service.gov.uk/companies-house-public-data-api/reference/search/search-companies
 */
async function numberByName(register: Register, asked: string): Promise<string> {
  const q = `q=${encodeURIComponent(asked)}`;
  const { hits, all } = await search(register, q);
  if (!all) {
    const seen = new Set(hits.map((h) => h.company_number));
    const equal = await search(register, `${q}&restrictions=legally-equivalent-company-name`);
    hits.push(...equal.hits.filter((h) => !seen.has(h.company_number)));
  }
  const want = readUkCompanyName(asked);
  const quoted = `"${asked.length > 160 ? `${asked.slice(0, 160)}…` : asked}"`;
  const same = hits.filter((h) => {
    const has = readUkCompanyName(h.title!);
    // The form decides when the caller gave one: X LTD and X PLC are two companies.
    return has.base === want.base && (want.form === null || has.form === want.form);
  });
  if (same.length === 1) return same[0].company_number!;

  const asCandidates = (list: SearchHit[], match: "exact" | "close") => list.map((h) => ({ name: h.title, id: h.company_number, match }));
  if (same.length > 1) {
    throw nameCandidateRefusal(
      `Ambiguous UK company name ${quoted}: ${same.length} companies on the register have it: ${listed(same)}. ${SEND_NUMBER}`,
      "company_number", asCandidates(same, "exact"),
    );
  }
  const close = hits.filter((h) => readUkCompanyName(h.title!).base === want.base || classifyNameMatch(asked, h.title!).match_confidence !== "low");
  if (close.length > 0) {
    throw nameCandidateRefusal(
      `No confident Companies House match for ${quoted}: no company found has exactly this name. Close names: ${listed(close)}. ${SEND_NUMBER}`,
      "company_number", asCandidates(close, "close"),
    );
  }
  // Other names are text only. As data, an agent would resend one of them (see pickByName).
  throw nameCandidateRefusal(
    `No confident Companies House match for ${quoted}: no company found has this name or one close to it.` +
      `${hits.length > 0 ? ` The search gave: ${listed(hits)}.` : ""} ${SEND_NUMBER}`,
    undefined, [],
  );
}

/**
 * The company meant, from the register's own record. `number` decides when it is
 * sent; like uk-company-data it may hold a name. Digits in a `name` with words
 * are part of the name: "Sample 2010123 Limited" is not company 02010123.
 */
export async function findUkCompany(
  register: Register, asked: { number: string; name: string }, input: Record<string, unknown>,
): Promise<UkCompany> {
  const text = asked.number || asked.name;
  const isName = !asked.number && /\p{L}{3}/u.test(text);
  const number = (isName ? null : ukCompanyNumberFrom(text, input)) ?? (await numberByName(register, text));
  const profile = await register.read<{ company_name: string; company_number: string; company_status: string }>(
    `/company/${encodeURIComponent(number)}`, "company profile",
  );
  if (!profile) {
    throw inputRefusal(
      `'company_number' must be a company on the UK register, and Companies House has no company with the number ${number}.`,
      "company_number",
      "Send 'company_number' as the Companies House number of a company on the UK register.",
    );
  }
  if (!profile.company_name) {
    throw unreadable("company profile", "the answer has no company name.");
  }
  return { number: profile.company_number ?? number, name: profile.company_name, status: profile.company_status ?? null };
}

/** The first input field that holds text or a number. */
export function firstText(...values: unknown[]): string {
  return values.map((v) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "")).find(Boolean) ?? "";
}
