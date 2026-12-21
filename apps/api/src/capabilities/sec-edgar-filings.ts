import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { CapabilityRefusalError, MAX_REFUSAL_CANDIDATES, inputRefusal, type RefusalCandidate } from "../lib/capability-refusal.js";
import { isAdrFacilityTitle, stripSecTitleAnnotation } from "../lib/sec-ticker-map.js";

// SEC EDGAR — official, free, no key. Fair-access rules: a descriptive
// User-Agent with a contact address, and at most 10 requests/second.
// Ticker → CIK comes from the SEC's own mapping file (~800 KB), cached in
// memory for a day so a ticker lookup costs one upstream call, not two.
// Verified live 2026-09-04 (AAPL → CIK 320193).
//
// company_name (2026-12-21) resolves through the same file's titles, never
// through EDGAR full-text search (which ranks filings, not entities) and never
// through HTML. Two tiers, each refusing rather than guessing when it finds
// more than one company: an exact case-insensitive title, then a conservative
// normalised title (see normaliseTitle).
const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const SUBMISSIONS_URL = "https://data.sec.gov/submissions";
const USER_AGENT = "Strale/1.0 (support@strale.io)";
const TICKER_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

type TickerRow = { cik_str?: number; ticker?: string; title?: string };
type TitleEntry = { cik: number; title: string; ticker: string };
type TickerIndex = {
  byTicker: Map<string, { cik: number; title: string }>;
  /** Lowercased, whitespace-collapsed SEC title -> companies, one per CIK. */
  byExactTitle: Map<string, TitleEntry[]>;
  /** normaliseTitle(title) -> companies, one per CIK. */
  byNormalisedTitle: Map<string, TitleEntry[]>;
};
let tickerCache: ({ at: number } & TickerIndex) | null = null;

/** Test seam: forget the cached ticker index so each test starts cold. */
export function resetTickerCacheForTests(): void {
  tickerCache = null;
}

// Trailing legal-form tokens a caller may add or leave off. Deliberately short:
// "group", "holdings", "bancorp" and the like are part of a name, and keeping
// them keeps distinct registrants distinct.
const LEGAL_SUFFIXES = new Set(["inc", "incorporated", "corp", "corporation", "co", "company", "ltd", "limited", "plc", "llc", "lp", "llp", "sa", "nv", "ag", "se"]);

function exactKey(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * Conservative name normalisation: SEC's trailing registrant annotation
 * ("/DE/", "/NEW") removed, diacritics folded, dotted initials joined
 * ("S.A." -> "sa"), punctuation flattened to spaces, then a leading "the" and
 * one trailing legal-form token dropped. Never reduces a name to nothing.
 */
function normaliseTitle(name: string): string {
  let tokens = stripSecTitleAnnotation(name)
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/\b(?:[a-z]\.){2,}/g, (m) => m.replace(/\./g, ""))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (tokens.length > 1 && tokens[0] === "the") tokens = tokens.slice(1);
  // One trailing legal form only: "Morgan Stanley & Co. LLC" (a separate,
  // unlisted filer) must not shrink to its listed parent "Morgan Stanley".
  if (tokens.length > 1 && LEGAL_SUFFIXES.has(tokens[tokens.length - 1])) tokens = tokens.slice(0, -1);
  return tokens.join(" ");
}

function addByCik(index: Map<string, TitleEntry[]>, key: string, entry: TitleEntry): void {
  if (!key) return;
  const bucket = index.get(key);
  // One row per ticker, not per company: GOOGL and GOOG share a CIK and are
  // one candidate. The first row is SEC's primary listing.
  if (!bucket) index.set(key, [entry]);
  else if (!bucket.some((e) => e.cik === entry.cik)) bucket.push(entry);
}

async function loadTickerIndex(): Promise<TickerIndex> {
  if (tickerCache && Date.now() - tickerCache.at < TICKER_CACHE_TTL_MS) return tickerCache;
  const res = await fetch(TICKERS_URL, { headers: { "User-Agent": USER_AGENT, Accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`SEC ticker index returned HTTP ${res.status}.`);
  const rows = await readJsonWithLimit<Record<string, TickerRow>>(res);
  const byTicker = new Map<string, { cik: number; title: string }>();
  const byExactTitle = new Map<string, TitleEntry[]>();
  const byNormalisedTitle = new Map<string, TitleEntry[]>();
  for (const r of Object.values(rows)) {
    if (!r || typeof r.ticker !== "string" || typeof r.cik_str !== "number") continue;
    byTicker.set(r.ticker.toUpperCase(), { cik: r.cik_str, title: r.title ?? "" });
    if (typeof r.title !== "string" || !r.title.trim()) continue;
    const entry: TitleEntry = { cik: r.cik_str, title: r.title, ticker: r.ticker };
    addByCik(byExactTitle, exactKey(r.title), entry);
    // A depositary-receipt facility is not the issuer; only an exact title reaches it.
    if (!isAdrFacilityTitle(r.title)) addByCik(byNormalisedTitle, normaliseTitle(r.title), entry);
  }
  tickerCache = { at: Date.now(), byTicker, byExactTitle, byNormalisedTitle };
  return tickerCache;
}

async function resolveCompanyName(companyName: string): Promise<{ entry: TitleEntry; match: "exact" | "close" }> {
  const index = await loadTickerIndex();
  const tiers: Array<[TitleEntry[] | undefined, RefusalCandidate["match"]]> = [
    [index.byExactTitle.get(exactKey(companyName)), "exact"],
    [index.byNormalisedTitle.get(normaliseTitle(companyName)), "close"],
  ];
  for (const [hits, match] of tiers) {
    if (!hits || hits.length === 0) continue;
    if (hits.length === 1) return { entry: hits[0], match };
    const shown = hits.slice(0, MAX_REFUSAL_CANDIDATES);
    const listing = shown.map((h) => `${h.title} (ticker ${h.ticker}, CIK ${h.cik})`).join("; ");
    throw new CapabilityRefusalError(
      `Ambiguous SEC EDGAR company name "${companyName}": ${hits.length} distinct filers are ${match} matches — ${listing}. Call again with 'cik' set to the intended company's CIK.`,
      {
        field: "cik",
        fix: "Call again with 'cik' set to the id of the intended company from details.candidates.",
        next_step: "Pick the intended company from details.candidates and resend its id as 'cik'. If none is right, resend the full registered name or the ticker.",
        candidates: shown.map((h) => ({ name: h.title, id: String(h.cik), id_field: "cik", match, ticker: h.ticker })),
      },
    );
  }
  throw new CapabilityRefusalError(
    `No confident SEC EDGAR company match for "${companyName}": no company in the SEC's company ticker index has that name. Only companies with an exchange ticker can be found by name.`,
    {
      field: "company_name",
      fix: "Check the registered name, or send 'ticker' or 'cik' instead. Companies without an exchange ticker must be looked up by 'cik'.",
    },
  );
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** YYYY-MM-DD that names a real calendar day, or null when absent. */
function readSinceDate(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  const m = typeof value === "string" ? DATE_RE.exec(value.trim()) : null;
  if (m) {
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const date = new Date(Date.UTC(y, mo - 1, d));
    if (date.getUTCFullYear() === y && date.getUTCMonth() === mo - 1 && date.getUTCDate() === d) return m[0];
  }
  throw inputRefusal(
    "'since_date' must be a date in YYYY-MM-DD format, e.g. 2024-01-31.",
    "since_date",
    "Send 'since_date' as a calendar date in YYYY-MM-DD format, or leave it out.",
  );
}

interface Submissions {
  cik?: string; name?: string; tickers?: string[]; exchanges?: string[]; sic?: string; sicDescription?: string;
  stateOfIncorporation?: string; fiscalYearEnd?: string; entityType?: string; category?: string; ein?: string;
  addresses?: { business?: { street1?: string; city?: string; stateOrCountry?: string; zipCode?: string } };
  filings?: { recent?: { accessionNumber?: string[]; filingDate?: string[]; reportDate?: string[]; form?: string[]; primaryDocument?: string[]; primaryDocDescription?: string[]; items?: string[] } };
}

registerCapability("sec-edgar-filings", async (input: CapabilityInput) => {
  const tickerRaw = typeof input.ticker === "string" ? input.ticker.trim().toUpperCase() : "";
  const cikRaw = input.cik === undefined || input.cik === null ? "" : String(input.cik).trim();
  const nameGiven = input.company_name !== undefined && input.company_name !== null && input.company_name !== "";
  const companyName = typeof input.company_name === "string" ? input.company_name.trim().replace(/\s+/g, " ") : "";
  if (!tickerRaw && !cikRaw && !nameGiven) {
    throw new Error("'ticker' or 'cik' is required, or 'company_name' (e.g. ticker AAPL, cik 320193, or company_name Apple Inc.).");
  }
  if (cikRaw && !/^\d{1,10}$/.test(cikRaw)) throw new Error("'cik' must be a number of up to 10 digits.");
  if (tickerRaw && !/^[A-Z0-9.-]{1,10}$/.test(tickerRaw)) throw new Error("'ticker' must be an exchange ticker symbol (1-10 characters).");
  // A name is only used when no identifier is given, but a malformed one is
  // still refused, so a caller learns about it before relying on it.
  if (nameGiven && (companyName.length < 2 || companyName.length > 200)) {
    throw inputRefusal("'company_name' must be a company name of 2 to 200 characters.", "company_name", "Send 'company_name' as the company's registered name, e.g. Apple Inc., or send 'ticker' or 'cik' instead.");
  }
  const sinceDate = readSinceDate(input.since_date);

  const formFilter = typeof input.form_type === "string" && input.form_type.trim() ? input.form_type.trim().toUpperCase() : null;
  const limit = readBoundedInt(input.limit, "limit", { min: 1, max: 50, fallback: 20 });

  let cik: number;
  let resolvedTicker: string | null = null;
  let matchedBy: "cik" | "ticker" | "company_name";
  let nameMatch: "exact" | "close" | null = null;
  if (cikRaw) {
    cik = Number(cikRaw);
    matchedBy = "cik";
  } else if (tickerRaw) {
    const { byTicker } = await loadTickerIndex();
    const hit = byTicker.get(tickerRaw);
    if (!hit) throw new Error(`Ticker '${tickerRaw}' is not in the SEC's company ticker index. Provide the CIK instead.`);
    cik = hit.cik;
    resolvedTicker = tickerRaw;
    matchedBy = "ticker";
  } else {
    const { entry: hit, match } = await resolveCompanyName(companyName);
    cik = hit.cik;
    resolvedTicker = hit.ticker.toUpperCase();
    matchedBy = "company_name";
    nameMatch = match;
  }

  const padded = String(cik).padStart(10, "0");
  const res = await fetch(`${SUBMISSIONS_URL}/CIK${padded}.json`, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(12_000),
  });
  if (res.status === 404) throw new Error(`No EDGAR filer found for CIK ${cik}.`);
  if (res.status === 403 || res.status === 429) throw new Error(`SEC EDGAR is throttling requests right now (HTTP ${res.status}). Retry shortly.`);
  if (!res.ok) throw new Error(`SEC EDGAR returned HTTP ${res.status}.`);

  const sub = await readJsonWithLimit<Submissions>(res);
  const r = sub.filings?.recent ?? {};
  const n = r.accessionNumber?.length ?? 0;
  const filings: unknown[] = [];
  for (let i = 0; i < n && filings.length < limit; i++) {
    const form = r.form?.[i] ?? "";
    if (formFilter && form.toUpperCase() !== formFilter) continue;
    // ISO dates compare correctly as strings; a filing without a date cannot
    // be shown to be on or after the cut-off, so it is left out.
    if (sinceDate && !((r.filingDate?.[i] ?? "") >= sinceDate)) continue;
    const accession = r.accessionNumber?.[i] ?? "";
    const doc = r.primaryDocument?.[i] ?? "";
    const accessionPath = accession.replace(/-/g, "");
    filings.push({
      form,
      filing_date: r.filingDate?.[i] ?? null,
      report_date: r.reportDate?.[i] || null,
      accession_number: accession,
      primary_document: doc || null,
      description: r.primaryDocDescription?.[i] || null,
      items: r.items?.[i] || null,
      url: accession && doc ? `https://www.sec.gov/Archives/edgar/data/${cik}/${accessionPath}/${doc}` : null,
      index_url: accession ? `https://www.sec.gov/Archives/edgar/data/${cik}/${accessionPath}/` : null,
    });
  }

  return {
    output: {
      cik,
      name: sub.name ?? null,
      ticker: resolvedTicker ?? sub.tickers?.[0] ?? null,
      tickers: sub.tickers ?? [],
      exchanges: sub.exchanges ?? [],
      entity_type: sub.entityType ?? null,
      sic_code: sub.sic ?? null,
      sic_description: sub.sicDescription ?? null,
      state_of_incorporation: sub.stateOfIncorporation ?? null,
      fiscal_year_end: sub.fiscalYearEnd ?? null,
      filer_category: sub.category ?? null,
      business_address: sub.addresses?.business ? {
        street: sub.addresses.business.street1 ?? null, city: sub.addresses.business.city ?? null,
        state_or_country: sub.addresses.business.stateOrCountry ?? null, zip: sub.addresses.business.zipCode ?? null,
      } : null,
      form_filter: formFilter,
      since_filter: sinceDate,
      matched_by: matchedBy,
      name_match: nameMatch,
      recent_filings_available: n,
      returned: filings.length,
      filings,
      edgar_url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${padded}`,
    },
    provenance: { source: "sec.gov EDGAR", fetched_at: new Date().toISOString() },
  };
});
