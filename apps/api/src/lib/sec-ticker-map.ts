/**
 * Shared SEC ticker/CIK/title map.
 *
 * SEC publishes an authoritative ticker → CIK → title map at
 * https://www.sec.gov/files/company_tickers.json (shape:
 * `{ "0": {"cik_str": 320193, "ticker": "AAPL", "title": "Apple Inc."}, ... }`).
 *
 * This was previously duplicated (loader + linear-scan matching) in both
 * `sec-filing-events.ts` (`loadTickers`) and `officer-search.ts`
 * (`searchUsOfficers`'s inline fetch). Extracted here as the single source of
 * truth so `us-company-data.ts` can resolve tickers and exact company titles
 * WITHOUT going through SEC's full-text *filing* search (`searchEdgar`),
 * which ranks by filing-text relevance, not entity identity, and is what
 * caused common words ("Apple") to resolve to the wrong filer
 * ("Apple Hospitality REIT, Inc.").
 *
 * `resolveByTicker` gives the holder of exactly this ticker. `listedCompanies`
 * gives the companies a name could mean; the caller decides by the exact rule
 * of `exact-company-name.ts`.
 */

import {
  companiesClose,
  companiesNamed,
  joinInitials,
  nameRules,
  readCompanyName,
  wordsOf,
  type FoundCompany,
} from "./exact-company-name.js";
import { logWarn } from "./log.js";

export interface SecTickerEntry {
  cik_str: number | string;
  ticker: string;
  title: string;
}

export type SecTickerMap = Record<string, SecTickerEntry>;

export interface SecTickerMatch {
  cik: string;
  title: string;
  ticker: string;
}

const UA = "Strale/1.0 hello@strale.io";
const TICKERS_URL = "https://www.sec.gov/files/company_tickers.json";
const TICKERS_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

let cache: SecTickerMap | null = null;
let cachedAt = 0;
// Coalesce concurrent cold-start loads into one fetch (the file is ~1MB and
// SEC fair-access throttles at 10 req/s — three capabilities now funnel
// through this loader). On failure, cool down for 60s instead of re-fetching
// on every request: us-company-data calls both resolvers per request, so an
// un-cooled SEC outage added up to 2 × 15s of timeout per call.
let inFlight: Promise<SecTickerMap> | null = null;
let lastFailureAt = 0;
const FAILURE_COOLDOWN_MS = 60_000;
// Lookup indexes built once per cache refresh (24h) instead of a ~10k-entry
// linear scan per call. nameIndex holds the companies under their name without
// its legal form, wordIndex under each word of it.
let tickerIndex: Map<string, SecTickerEntry> | null = null;
let nameIndex: Map<string, FoundCompany[]> | null = null;
let wordIndex: Map<string, FoundCompany[]> | null = null;

/**
 * Legal forms as they end a US company name: Delaware Code title 8 § 102(a)(1)
 * (corporations, https://delcode.delaware.gov/title8/c001/sc01/index.html),
 * title 6 §§ 18-102 (LLC), 17-102 (LP) and 15-108 (LLP). PLC, for the British
 * and Irish companies that file with the SEC, is not from there.
 */
export const SEC_NAMES = nameRules([
  { form: "Inc", written: ["inc", "incorporated"] },
  { form: "Corp", written: ["corp", "corporation"] },
  { form: "Co", written: ["co", "company", "& co", "& company"] },
  { form: "Ltd", written: ["ltd", "limited"] },
  { form: "LLC", written: ["llc", "l.l.c.", "limited liability company"] },
  { form: "LP", written: ["lp", "l.p.", "limited partnership"] },
  { form: "LLP", written: ["llp", "l.l.p.", "limited liability partnership"] },
  { form: "PLC", written: ["plc", "p.l.c.", "public limited company"] },
]);

function padCik(cikStr: number | string): string {
  return String(cikStr).padStart(10, "0");
}

/**
 * SEC appends a registrant annotation to several hundred titles: the state or
 * country of incorporation ("BANK OF AMERICA CORP /DE/", "Fatpipe Inc/UT",
 * "VERTEX PHARMACEUTICALS INC / MA", "ARM HOLDINGS PLC /UK"), "/NEW", or a
 * bare trailing slash ("TOYOTA MOTOR CORP/"). It is SEC's filing label, not
 * part of the company's name, and nobody types it. Left in, "Bank of America
 * Corp" normalizes to "bank of america" while the map holds "bank of america
 * de", so the exact title path misses and the caller falls through to
 * full-text filing search, which returns a different filer and is refused.
 *
 * Only a trailing two- or three-letter segment is removed, so "GENMAB A/S"
 * and "CULLEN/FROST BANKERS, INC." are untouched.
 *
 * "/ADR" is deliberately NOT an annotation to remove. Those rows (557 on
 * 2026-11-17) are depositary-receipt facilities, not the issuer: they file
 * only F-6, and their SEC record usually carries the depositary bank's New
 * York address. Stripping the tag would return that shell as an exact match
 * for the issuer's name. They are left out of the title index altogether
 * (`isAdrFacilityTitle`); the ticker still resolves them for a caller who
 * means the ADR.
 */
const SEC_TITLE_ANNOTATION_RE = /\s*\/\s*[A-Za-z]{2,3}\s*\/?\s*$|\s*\/\s*$/;
const ADR_TITLE_RE = /\/\s*ADR\s*\/?\s*$/i;

export function isAdrFacilityTitle(title: string): boolean {
  return ADR_TITLE_RE.test(title);
}

export function stripSecTitleAnnotation(title: string): string {
  if (isAdrFacilityTitle(title)) return title.trim();
  return title.replace(SEC_TITLE_ANNOTATION_RE, "").trim();
}

function buildIndexes(map: SecTickerMap): void {
  tickerIndex = new Map();
  nameIndex = new Map();
  wordIndex = new Map();
  const add = (index: Map<string, FoundCompany[]>, key: string, company: FoundCompany) => {
    const bucket = index.get(key);
    if (!bucket) index.set(key, [company]);
    // The file has one row per ticker, not per company: ORACLE CORP is there
    // as ORCL and as ORCL-PD. The first row is the primary listing.
    else if (!bucket.some((c) => c.id === company.id)) bucket.push(company);
  };
  for (const entry of Object.values(map)) {
    if (entry.ticker) tickerIndex.set(entry.ticker.toUpperCase(), entry);
    const title = entry.title ?? "";
    // A depositary-receipt facility is not the company; never a title match.
    if (isAdrFacilityTitle(title)) continue;
    const name = stripSecTitleAnnotation(title);
    if (!name) continue;
    const company = { id: padCik(entry.cik_str), name, organisation: true, ...(entry.ticker ? { ticker: entry.ticker } : {}) };
    const { base } = readCompanyName(name, SEC_NAMES);
    add(nameIndex, base, company);
    for (const word of base.split(" ")) add(wordIndex, word, company);
  }
}

/**
 * Load (and in-process cache, 24h TTL) the SEC ticker/CIK/title map.
 * `fetchImpl` is injectable for tests; defaults to global fetch.
 *
 * Never throws for callers that want a soft-fail: pass through and catch,
 * or use `resolveByTicker`/`listedCompanies` which already swallow load
 * failures and return null.
 */
export async function loadSecTickerMap(
  fetchImpl: typeof fetch = fetch,
): Promise<SecTickerMap> {
  if (cache && Date.now() - cachedAt < TICKERS_TTL_MS) return cache;

  // Recent failure: don't hammer SEC. Serve the stale map if we ever had
  // one (stale-but-authoritative beats falling through to the EFTS
  // full-text path this lib exists to avoid); otherwise fail fast.
  if (Date.now() - lastFailureAt < FAILURE_COOLDOWN_MS) {
    if (cache) return cache;
    throw new Error("SEC company tickers list unavailable (cooling down after a recent failed load).");
  }

  if (inFlight) return inFlight;
  inFlight = (async () => {
    try {
      const resp = await fetchImpl(TICKERS_URL, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(15000),
      });
      if (!resp.ok) {
        throw new Error(`Could not load SEC company tickers list (HTTP ${resp.status}).`);
      }
      const data = (await resp.json()) as SecTickerMap;
      cache = data;
      cachedAt = Date.now();
      buildIndexes(data);
      return data;
    } catch (err) {
      lastFailureAt = Date.now();
      if (cache) {
        // TTL expired and the refresh failed — serve the stale map rather
        // than letting callers regress to the wrong-filer EFTS path.
        logWarn("sec-ticker-map", "refresh failed, serving stale map", {
          err: err instanceof Error ? err.message : String(err),
          stale_age_ms: Date.now() - cachedAt,
        });
        return cache;
      }
      throw err;
    } finally {
      inFlight = null;
    }
  })();
  return inFlight;
}

/** Test-only: reset the in-process cache so tests don't leak state. */
export function _resetSecTickerMapCacheForTests(): void {
  cache = null;
  cachedAt = 0;
  tickerIndex = null;
  nameIndex = null;
  wordIndex = null;
  inFlight = null;
  lastFailureAt = 0;
}

/**
 * Load the map for the resolvers' soft-fail contract: swallow the load
 * failure, log it once with the caller's name, return null. Both resolvers
 * share this so the swallow/log behaviour can't drift between them.
 */
async function safeLoadMap(
  caller: string,
  fetchImpl: typeof fetch,
): Promise<SecTickerMap | null> {
  try {
    return await loadSecTickerMap(fetchImpl);
  } catch (err) {
    logWarn("sec-ticker-map", `ticker map load failed, ${caller} returning null`, {
      err: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/**
 * Case-insensitive EXACT ticker match. Returns null (never guesses) when the
 * map fails to load or the ticker is not present.
 */
export async function resolveByTicker(
  symbol: string,
  fetchImpl: typeof fetch = fetch,
): Promise<SecTickerMatch | null> {
  const query = symbol.trim().toUpperCase();
  if (!query) return null;

  if (!(await safeLoadMap("resolveByTicker", fetchImpl))) return null;

  const entry = tickerIndex?.get(query);
  if (!entry) return null;
  return { cik: padCik(entry.cik_str), title: entry.title, ticker: entry.ticker };
}

/** Words that more companies have than this say too little about the name. */
const COMMON_WORD = 400;

/**
 * The companies in the ticker list that `name` could mean: every one with
 * exactly this name, and those that share a word with it. Null when the list
 * did not load. A company without a ticker is not in the list.
 */
export async function listedCompanies(name: string, fetchImpl: typeof fetch = fetch): Promise<FoundCompany[] | null> {
  if (!(await safeLoadMap("listedCompanies", fetchImpl))) return null;
  const { base, whole } = readCompanyName(name, SEC_NAMES);
  const sharing = joinInitials(wordsOf(base)).trim().split(" ")
    .map((word) => wordIndex?.get(word) ?? [])
    .filter((bucket) => bucket.length <= COMMON_WORD);
  return [...new Set([...(nameIndex?.get(base) ?? []), ...(nameIndex?.get(whole) ?? []), ...sharing.flat()])];
}

/** The organisations a name could mean, the likeliest first: this name, a close one, and one that holds its words. */
export function companiesAlike(name: string, companies: readonly FoundCompany[]): FoundCompany[] {
  const { base } = readCompanyName(name, SEC_NAMES);
  const holding = companies.filter((c) => ` ${readCompanyName(c.name, SEC_NAMES).whole} `.includes(` ${base} `));
  const ranked = [...companiesNamed(name, companies, SEC_NAMES), ...companiesClose(name, companies, SEC_NAMES), ...holding];
  return [...new Map(ranked.map((c) => [c.id, c])).values()].filter((c) => c.organisation);
}
