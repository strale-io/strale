import { registerCapability, type CapabilityInput } from "./index.js";
import { withRetry } from "../lib/retry.js";
import { inputRefusal, MAX_REFUSAL_CANDIDATES } from "../lib/capability-refusal.js";
import { refuseOtherCountry } from "../lib/country-sent.js";
import {
  canBeName,
  companiesClose,
  companiesNamed,
  hasName,
  nameWithoutForm,
  quoteName,
  readCompanyName,
  theCompanyNamed,
  type FoundCompany,
  type NameSearch,
} from "../lib/exact-company-name.js";
import { isPlaceholder, isSent, shownValue } from "../lib/name-in-number-field.js";
import { isRecord, unreadable } from "../lib/register-read.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { httpUnavailable, UpstreamUnavailableError } from "../lib/upstream-result.js";
import { looksLikeExtractedName } from "./lib/browserless-extract.js";
import { companyNameInText, plainCompanyName } from "./lib/company-name-input.js";

const SEC_HEADERS = {
  "User-Agent": "Strale/1.0 admin@strale.io",
  Accept: "application/json",
} as const;

// US company data via SEC EDGAR (free, no auth, requires User-Agent)
const EDGAR_SEARCH = "https://www.sec.gov/cgi-bin/browse-edgar";
const EDGAR_COMPANY = "https://data.sec.gov/submissions";

// CIK: up to 10 digits; EIN: xx-xxxxxxx
const CIK_RE = /^\d{1,10}$/;

function findCik(input: string): string | null {
  const cleaned = input.replace(/[\s.-]/g, "");
  return CIK_RE.test(cleaned) ? cleaned.padStart(10, "0") : null;
}

export { normalizeCompanyName, classifyNameMatch } from "../lib/company-name-match.js";
export type { MatchConfidence } from "../lib/company-name-match.js";
import { listedCompanies, resolveByTicker, SEC_NAMES, stripSecTitleAnnotation } from "../lib/sec-ticker-map.js";

// Outside the `ticker` field, only text that is already in capitals is looked
// up as a ticker. "Ford" is a name: the ticker FORD is Forward Industries, Inc.
const TICKER_SHAPE_RE = /^[A-Z0-9.]{1,10}$/;

/**
 * Fetch a SEC endpoint, retrying once on transient upstream failure.
 *
 * SEC EFTS/EDGAR intermittently returns 5xx and 429 (fair-access throttling,
 * max 10 req/s) even for well-formed requests (observed 2026-07: a "Stripe Inc"
 * lookup failed with HTTP 500 while the same query succeeds on retry). We
 * delegate to the shared `withRetry` primitive — its defaults already retry
 * 429 / 502 / 503 / 504 and network errors; we add bare `HTTP 5xx` locally
 * because a plain 500 is the exact case seen and isn't in the shared default
 * set (widening the shared default would change retry behaviour for every
 * capability, out of scope here). A 5xx/429 is surfaced as a retryable Error;
 * 4xx (incl. 404) is returned unretried for the caller to interpret.
 *
 * Interaction with the route layer: on the /v1/do path, `executeWithRetry`
 * (routes/do.ts) already wraps non-deterministic executors in another
 * `withRetry`. For a bare 500 that layer does NOT re-retry (not in its default
 * set), so this inner retry is the sole authority — matching the observed bug.
 * For 429/502/503/504 the two layers stack (~4 attempts worst case); that's
 * bounded and only on rare persistent failures. This retry is also what covers
 * the x402 path, which does not go through `executeWithRetry` at all.
 *
 * `fetchImpl` is injectable for tests; defaults to global fetch.
 */
export function fetchSec(
  url: string,
  label: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Response> {
  return withRetry(
    async () => {
      const response = await fetchImpl(url, {
        headers: SEC_HEADERS,
        signal: AbortSignal.timeout(10000),
      });
      if (response.status >= 500 || response.status === 429) {
        throw new Error(`${label} returned HTTP ${response.status}`);
      }
      return response;
    },
    { maxRetries: 1, baseDelayMs: 400, slug: "us-company-data", retryableErrors: [/HTTP 5\d\d/i] },
  );
}

// The prose-reply guard is shared with every registry capability's name
// extraction (2026-11-29); re-exported so existing tests keep their import.
export { looksLikeExtractedName };

interface Resolved {
  cik: string;
  /** Null when the caller sent the CIK itself. */
  searchedName: string | null;
  matchedName: string | null;
  method: "cik" | "ticker" | "title" | "title_in_text" | "search";
  /** Only for a guess that the caller asked for with `allow_low_confidence`: the other companies found. */
  others?: FoundCompany[];
}

const SEARCH = "SEC EDGAR search";
const EFTS = "https://efts.sec.gov/LATEST/search-index";
/** "Apple Inc.  (AAPL)  (CIK 0000320193)". Two spaces come before a ticker, so "(USA)" in a name stays in it. */
const DISPLAY_NAME = /^(.+?)(?:\s{2,}\(([A-Z0-9.,\s-]+)\))?\s*\(CIK (\d{1,10})\)\s*$/;

/** The companies behind the annual, quarterly and current reports that mention a text, and whether those are all of them. */
async function filersMentioning(text: string): Promise<{ companies: FoundCompany[]; all: boolean }> {
  const response = await fetchSec(
    `${EFTS}?q=%22${encodeURIComponent(text)}%22&forms=10-K,10-Q,8-K&_source=ciks,display_names,biz_locations,inc_states,sics`, SEARCH,
  );
  if (!response.ok) throw httpUnavailable(SEARCH, response.status);
  const answer = await readJsonWithLimit<unknown>(response);
  const hits = isRecord(answer) && isRecord(answer.hits) ? answer.hits : null;
  const total = hits && isRecord(hits.total) ? hits.total : null;
  if (!hits || !Array.isArray(hits.hits) || typeof total?.value !== "number") throw unreadable(SEARCH, "the answer has no list or no total.");
  const companies = hits.hits.flatMap((hit: unknown) => {
    const names = isRecord(hit) && isRecord(hit._source) ? hit._source.display_names : null;
    if (!Array.isArray(names)) throw unreadable(SEARCH, "a filing has no company.");
    return names.map((shown: unknown): FoundCompany => {
      const parts = typeof shown === "string" ? DISPLAY_NAME.exec(shown) : null;
      if (!parts) throw unreadable(SEARCH, "a filing has a company without a name or a CIK.");
      const name = stripSecTitleAnnotation(parts[1].trim());
      const ticker = parts[2]?.split(",")[0].trim();
      // A person can be named in a filing too.
      return { id: parts[3].padStart(10, "0"), name, ...(ticker ? { ticker } : {}), organisation: Boolean(ticker) || readCompanyName(name, SEC_NAMES).form !== null };
    });
  });
  return { companies, all: total.relation !== "gte" && hits.hits.length >= total.value };
}

/**
 * SEC's full-text search gives filings, one page at a time, not companies. When
 * a name is mentioned too often to read them all, it is asked again with the
 * legal form that was sent, in each way it is written.
 */
async function searchFilings(name: string): Promise<NameSearch> {
  const text = nameWithoutForm(name, SEC_NAMES).replace(/"/g, " ").trim();
  let { companies, all } = await filersMentioning(text);
  const { form } = readCompanyName(name, SEC_NAMES);
  if (!all && form !== null) {
    const written = [...SEC_NAMES.forms].filter(([, f]) => f === form).map(([w]) => w.replace(/^and /, "& ").replace(/^(?:\w )+\w$/, (w) => `${w.replace(/ /g, ".")}.`));
    const pages = await Promise.all(written.map((w) => filersMentioning(`${text} ${w}`)));
    companies = [...pages.flatMap((p) => p.companies), ...companies];
    all = pages.every((p) => p.all);
  }
  return { companies, incomplete: all ? null : "too many filings mention it to read them all" };
}

/** The organisations a name could mean, the likeliest first: this name, a close one, and one that holds its words. */
function guesses(name: string, companies: readonly FoundCompany[]): FoundCompany[] {
  const { base } = readCompanyName(name, SEC_NAMES);
  const holding = companies.filter((c) => ` ${readCompanyName(c.name, SEC_NAMES).whole} `.includes(` ${base} `));
  const ranked = [...companiesNamed(name, companies, SEC_NAMES), ...companiesClose(name, companies, SEC_NAMES), ...holding];
  return [...new Map(ranked.map((c) => [c.id, c])).values()].filter((c) => c.organisation);
}

/** The one company with the name. Otherwise a refusal, or the likeliest company when the caller asked for a guess. */
function decide(name: string, search: NameSearch, method: Resolved["method"], allowGuess: boolean): Resolved {
  const found = (c: FoundCompany) => ({ cik: c.id, searchedName: name, matchedName: c.name, method });
  try {
    return found(theCompanyNamed(name, search, SEC_NAMES, {
      country: "US", register: "SEC EDGAR", idField: "cik",
      sendId: "Send 'cik' with the CIK of the intended company. An unconfirmed guess, which can be another company, is given only with allow_low_confidence=true.",
    }));
  } catch (refusal) {
    // degraded-ok: a refusal of the name, not a failed call. It is thrown again unless the caller asked for a guess, which the answer marks as "low".
    const [best, ...others] = allowGuess ? guesses(name, search.companies) : [];
    if (!best) throw refusal;
    return { ...found(best), others: others.slice(0, MAX_REFUSAL_CANDIDATES) };
  }
}

async function companyNamed(name: string, method: "title" | "title_in_text", allowGuess: boolean): Promise<Resolved> {
  const listed = await listedCompanies(name);
  if (listed && companiesNamed(name, listed, SEC_NAMES).length > 0) return decide(name, { companies: listed, incomplete: null }, method, allowGuess);
  const holder = TICKER_SHAPE_RE.test(name) ? await resolveByTicker(name) : null;
  if (holder) {
    const company = `${holder.title} (${holder.cik})`;
    throw inputRefusal(
      `Ambiguous US company name ${quoteName(name)}: no company in the SEC ticker list has this name, and it is the ticker of ${company}. Send it as 'ticker' if that company is meant.`,
      "ticker", "Send 'ticker' with the ticker symbol, or 'company_name' with the full registered name.",
    );
  }
  const search = await searchFilings(name);
  const companies = [...search.companies, ...guesses(name, listed ?? [])];
  if (listed === null && companiesNamed(name, companies, SEC_NAMES).length === 0) {
    throw new UpstreamUnavailableError("SEC ticker list", "it could not be read, and no company with the name was found without it.");
  }
  return decide(name, { ...search, companies }, "search", allowGuess);
}

/** `company` takes a CIK, a ticker, a name, or free text that names one company. */
async function companyInText(text: string, allowGuess: boolean): Promise<Resolved> {
  const refuse = () => inputRefusal(
    `'company' must be a CIK, a ticker symbol or a company name, and it was sent as ${shownValue(text)}. Send 'company_name' for a company that is really called that.`,
    "company", "Send 'company' as the CIK, the ticker symbol or the registered company name.",
  );
  if (isPlaceholder(text)) throw refuse();
  // The name first: a company can have a name that is another company's ticker.
  const listed = await listedCompanies(text);
  if (listed && companiesNamed(text, listed, SEC_NAMES).length > 0) return decide(text, { companies: listed, incomplete: null }, "title", allowGuess);
  const holder = TICKER_SHAPE_RE.test(text) ? await resolveByTicker(text) : null;
  if (holder) return { cik: holder.cik, searchedName: text, matchedName: holder.title, method: "ticker" };
  if (!canBeName(text, SEC_NAMES)) throw refuse();
  // The model that picks the name reads ANTHROPIC_API_KEY; named here so check-cost-class-coherence still sees it.
  // cost-class-coherence-exempt: ANTHROPIC_API_KEY (free-text name only; a CIK skips it)
  return companyNamed(await companyNameInText(text, "US", SEC_NAMES), "title_in_text", allowGuess);
}

const UNITED_STATES = { adjective: "US", own: ["US", "USA", "UNITED STATES", "UNITED STATES OF AMERICA"], idField: "cik" };
/** What a US `jurisdiction` can say as well. DE is Delaware there, CA California and Georgia the state. */
const STATES = new Set([
  ..."AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR".split(" "),
  "GEORGIA",
]);

const textOf = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value).trim() : "");

async function companyAsked(input: CapabilityInput): Promise<Resolved> {
  const isState = STATES.has(textOf(input.jurisdiction).toUpperCase());
  refuseOtherCountry(isState ? { ...input, jurisdiction: undefined } : input, UNITED_STATES);
  const allowGuess = input.allow_low_confidence === true;
  const byCik = (cik: string): Resolved => ({ cik, searchedName: null, matchedName: null, method: "cik" });
  const nameField = ["company", "company_name"].find((field) => isSent(input[field]));
  if (isSent(input.cik)) {
    const text = textOf(input.cik);
    const cik = findCik(text);
    if (cik) return byCik(cik);
    if (nameField || isSent(input.ticker) || !canBeName(text, SEC_NAMES)) {
      throw inputRefusal(
        `'cik' must be an SEC CIK (up to 10 digits), and it was sent as ${shownValue(input.cik)}. Send the number, or leave 'cik' out and send 'company_name' or 'ticker'.`,
        "cik", "Send 'cik' as the SEC CIK (up to 10 digits), or leave it out and send 'company_name' as the registered company name.",
      );
    }
    return companyInText(text, allowGuess);
  }
  const text = nameField ? textOf(input[nameField]) : "";
  const cik = findCik(text);
  if (cik) return byCik(cik);
  if (isSent(input.ticker)) {
    const ticker = textOf(input.ticker);
    if (isPlaceholder(ticker)) {
      throw inputRefusal(
        `'ticker' must be a ticker symbol, and it was sent as ${shownValue(input.ticker)}. Send 'cik' for a company whose ticker is really that.`,
        "ticker", "Send 'ticker' as the stock ticker symbol of the company.",
      );
    }
    const holder = await resolveByTicker(ticker);
    if (holder) return { cik: holder.cik, searchedName: ticker, matchedName: holder.title, method: "ticker" };
    if (!nameField) return findCik(ticker) ? byCik(findCik(ticker)!) : companyInText(ticker, allowGuess);
  }
  if (!nameField || !text) {
    throw new Error(
      "Provide one of: 'company' (CIK, ticker, or company name), 'cik', 'company_name', or 'ticker'.",
    );
  }
  return nameField === "company" ? companyInText(text, allowGuess) : companyNamed(plainCompanyName(text), "title", allowGuess);
}

/**
 * What SEC EDGAR says about whether a company still exists: nothing.
 *
 * The submissions file has no field for legal existence, good standing or
 * insolvency (https://www.sec.gov/search-filings/edgar-application-programming-interfaces;
 * every top-level key read on 2026-12-23). `entityType` is the kind of filer:
 * it still reads "operating" for Twitter (merged away in 2022), Rite Aid and
 * Bed Bath & Beyond. A stock ticker is no better, because a bankrupt company's
 * shares can keep trading. State registers hold the legal status.
 */
const STATUS_REASON =
  "SEC EDGAR does not record whether a company legally exists, is in good standing or is insolvent. " +
  "This is a limit of the source, not a finding about the company.";

/** Annual and quarterly company reports. Amendments are left out: a company can amend an old report after it stops reporting. */
const PERIODIC_REPORT = /^(?:10-K(?:T|SB|405)?|10-Q(?:T|SB)?|20-F|40-F)$/;
/** Form 15 and 15F: the company tells the SEC that it is ending a registration or its duty to report. */
const REPORTING_END_NOTICE = /^15F?-(?:12B|12G|15D)(?:\/A)?$/;

interface DatedForm { form: string; date: string }

function newest(filings: DatedForm[], pattern: RegExp): DatedForm | null {
  return filings.filter((f) => pattern.test(f.form)).reduce<DatedForm | null>((a, b) => (a && a.date >= b.date ? a : b), null);
}

/**
 * Dated filing facts from the submissions file, for a buyer to judge.
 *
 * A Form 15 can cover one class of securities while the company goes on
 * reporting (Spirit filed one four days before its 10-K in March 2026), so it
 * is given only when no annual or quarterly report was filed after it. Form 25
 * is not used: healthy companies file it for matured bonds (Apple, most years).
 */
function reportingFacts(recent: unknown): Record<string, string | null> {
  const r = (recent ?? {}) as { form?: unknown; filingDate?: unknown };
  const forms = Array.isArray(r.form) ? r.form : [];
  const dates = Array.isArray(r.filingDate) ? r.filingDate : [];
  const filings = forms
    .map((form, i) => ({ form, date: dates[i] }))
    .filter((f): f is DatedForm => typeof f.form === "string" && typeof f.date === "string" && f.date !== "");
  const report = newest(filings, PERIODIC_REPORT);
  const notice = newest(filings, REPORTING_END_NOTICE);
  const current = notice && !(report && report.date > notice.date) ? notice : null;
  return {
    latest_periodic_report_form: report?.form ?? null,
    latest_periodic_report_date: report?.date ?? null,
    reporting_end_notice_form: current?.form ?? null,
    reporting_end_notice_date: current?.date ?? null,
  };
}

async function fetchCompany(cik: string): Promise<Record<string, unknown>> {
  const paddedCik = cik.padStart(10, "0");
  const url = `${EDGAR_COMPANY}/CIK${paddedCik}.json`;
  const response = await fetchSec(url, "SEC EDGAR");

  if (response.status === 404) {
    throw inputRefusal(
      `US company with CIK ${cik} not found in SEC EDGAR.`,
      "cik", "Send 'cik' as the CIK of a company that files with the SEC.",
    );
  }
  if (!response.ok) throw new Error(`SEC EDGAR returned HTTP ${response.status}`);
  const data = (await response.json()) as any;
  if (Number(data?.cik) !== Number(cik)) throw unreadable("SEC EDGAR", "the answer is not the record of the CIK that was asked for.");

  const addr = data.addresses?.business || data.addresses?.mailing || {};
  const address = [
    addr.street1,
    addr.street2,
    [addr.city, addr.stateOrCountry].filter(Boolean).join(", "),
    addr.zipCode,
  ].filter(Boolean).join(", ");

  return {
    company_name: data.name || "",
    cik: data.cik || cik,
    entity_type: data.entityType || null,
    sic: data.sic || null,
    sic_description: data.sicDescription || null,
    state: data.stateOfIncorporation || addr.stateOrCountry || null,
    address,
    ein: data.ein || null,
    fiscal_year_end: data.fiscalYearEnd || null,
    ticker: data.tickers?.[0] || null,
    exchange: data.exchanges?.[0] || null,
    status: "unknown",
    status_reason: STATUS_REASON,
    ...reportingFacts(data.filings?.recent),
  };
}

registerCapability("us-company-data", async (input: CapabilityInput) => {
  const { cik, searchedName, matchedName, method, others: guessedFrom } = await companyAsked(input);
  const company = await fetchCompany(cik);
  let others = guessedFrom;
  if (method === "search" && !others) {
    // A filing shows the name of its day. The register's own record decides.
    const name = stripSecTitleAnnotation(String(company.company_name));
    const { form } = readCompanyName(name, SEC_NAMES);
    if (!hasName(readCompanyName(searchedName!, SEC_NAMES), readCompanyName(name, SEC_NAMES))) {
      const now = { id: cik, name, organisation: form !== null || Boolean(company.ticker) };
      // The filings do have a company with the name asked for, so it can still be the guess.
      if (input.allow_low_confidence === true) others = [];
      else decide(searchedName!, { companies: [now], incomplete: null }, method, false);
    }
  }

  const output = {
    ...company,
    searched_name: searchedName,
    matched_registry_name: matchedName,
    match_confidence: others ? "low" : "exact",
    is_exact_match: !others,
    resolution_method: method,
    ...(others && {
      match_note: `This is a guess and may be another company: SEC EDGAR did not show exactly one company with the name ${quoteName(searchedName!)}. Check the CIK before you use the answer.`,
      other_candidates: others.map((c) => ({ company_name: c.name, cik: c.id, ticker: c.ticker ?? null })),
    }),
  };

  return {
    output,
    provenance: {
      source: "sec.gov/edgar",
      source_url: `${EDGAR_COMPANY}/CIK${cik.padStart(10, "0")}.json`,
      fetched_at: new Date().toISOString(),
      acquisition_method: "direct_api" as const,
      primary_source_reference: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik.padStart(10, "0")}`,
    },
  };
});
