import { MAX_FETCHED_API_RESPONSE_BYTES, readJsonWithLimit } from "../resource-limits.js";
import { discardBody, safeFetch } from "../safe-fetch.js";

const CACHE_MS = 60 * 60 * 1000;
const CURRENCIES_CACHE_MS = 24 * 60 * 60 * 1000;

export interface FrankfurterRate { date: string; base: string; quote: string; rate: number }
export type FrankfurterSeries = FrankfurterRate[];

// Five years of daily v2 points are currently well below this; 512 KiB leaves
// substantial room for JSON formatting and future response-field growth.
export const FRANKFURTER_SERIES_MAX_BYTES = 512 * 1024;

export class FxCurrencyUnavailableError extends Error {
  constructor(readonly status: 404 | 422) {
    super("The source has no published reference rate for this currency pair.");
    this.name = "FxCurrencyUnavailableError";
  }
}

const frankfurterCache = new Map<string, { value: FrankfurterRate; fetchedAt: number }>();
const frankfurterInFlight = new Map<string, Promise<FrankfurterRate>>();
let currenciesCache: { value: Set<string>; fetchedAt: number } | undefined;
let currenciesInFlight: Promise<Set<string>> | undefined;

export const isPositiveRate = (value: number) => Number.isFinite(value) && value > 0;

async function fetchFrankfurterRate(base: string, quote: string): Promise<FrankfurterRate> {
  const response = await safeFetch(`https://api.frankfurter.dev/v2/rate/${base}/${quote}`, { headers: { Accept: "application/json" }, timeoutMs: 5_000, acquisitionMethod: "vendor_api" });
  if (response.status === 404 || response.status === 422) {
    await discardBody(response, "Frankfurter rate: unsupported pair");
    throw new FxCurrencyUnavailableError(response.status);
  }
  if (!response.ok) {
    await discardBody(response, "Frankfurter rate: non-2xx");
    throw new Error(`Frankfurter rate service unavailable: HTTP ${response.status}.`);
  }
  try {
    const data = await readJsonWithLimit<FrankfurterRate>(response, MAX_FETCHED_API_RESPONSE_BYTES, "rate_source", "a reference-rate response of");
    if (!data || data.base !== base || data.quote !== quote || !isPositiveRate(data.rate) || !/^\d{4}-\d{2}-\d{2}$/.test(data.date)) throw new Error("invalid or mismatched response");
    return data;
  } catch (error) {
    throw new Error(`Frankfurter rate service unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function getFrankfurterCurrencies(): Promise<Set<string>> {
  if (currenciesCache && Date.now() - currenciesCache.fetchedAt < CURRENCIES_CACHE_MS) return currenciesCache.value;
  if (!currenciesInFlight) currenciesInFlight = (async () => {
    const response = await safeFetch("https://api.frankfurter.dev/v2/currencies", { headers: { Accept: "application/json" }, timeoutMs: 5_000, acquisitionMethod: "vendor_api" });
    if (!response.ok) {
      await discardBody(response, "Frankfurter currencies: non-2xx");
      throw new Error(`Frankfurter currency list unavailable: HTTP ${response.status}.`);
    }
    try {
      const data = await readJsonWithLimit<unknown>(response, MAX_FETCHED_API_RESPONSE_BYTES, "rate_source", "a currency-list response of");
      // /v2/currencies answers an array of { iso_code, ... }. Anything else
      // (an error object, say) must not become a cached list of "codes".
      if (!Array.isArray(data)) throw new Error("invalid response");
      const rawCodes: unknown[] = data.map((entry) => (entry as { iso_code?: unknown } | null)?.iso_code);
      const codes = new Set(rawCodes.filter((code): code is string => typeof code === "string" && /^[A-Z]{3}$/.test(code)));
      if (!codes.size) throw new Error("invalid response");
      currenciesCache = { value: codes, fetchedAt: Date.now() };
      return codes;
    } catch (error) { throw new Error(`Frankfurter currency list unavailable: ${error instanceof Error ? error.message : String(error)}`); }
  })().finally(() => { currenciesInFlight = undefined; });
  return currenciesInFlight!;
}

export async function getFrankfurterRate(base: string, quote: string): Promise<FrankfurterRate> {
  const key = `${base}/${quote}`;
  const cached = frankfurterCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < CACHE_MS) return cached.value;
  let inFlight = frankfurterInFlight.get(key);
  if (!inFlight) {
    inFlight = fetchFrankfurterRate(base, quote).then((value) => {
      frankfurterCache.set(key, { value, fetchedAt: Date.now() });
      return value;
    }).finally(() => { frankfurterInFlight.delete(key); });
    frankfurterInFlight.set(key, inFlight);
  }
  return inFlight;
}

export async function getFrankfurterSeries(base: string, quote: string, start: string, end: string): Promise<FrankfurterSeries> {
  const params = new URLSearchParams({ base, quotes: quote, from: start, to: end });
  const response = await safeFetch(`https://api.frankfurter.dev/v2/rates?${params}`, {
    headers: { Accept: "application/json" }, timeoutMs: 10_000, acquisitionMethod: "vendor_api",
  });
  if (response.status === 404 || response.status === 422) {
    await discardBody(response, "Frankfurter series: unsupported pair");
    throw new FxCurrencyUnavailableError(response.status);
  }
  if (!response.ok) {
    await discardBody(response, "Frankfurter series: non-2xx");
    throw new Error(`Frankfurter rate service unavailable: HTTP ${response.status}.`);
  }
  try {
    const data = await readJsonWithLimit<unknown>(response, FRANKFURTER_SERIES_MAX_BYTES, "rate_source", "a historical-rate response of");
    if (!Array.isArray(data)) throw new Error("invalid response (expected an array)");
    // v2 opens a series at the last publication before `from` when none falls
    // on it; at most one such leading point is accepted, or change_percent
    // could be measured from an arbitrarily old rate.
    let sawPointOnOrAfterStart = false;
    let pointsBeforeStart = 0;
    for (const item of data) {
      const point = item as Partial<FrankfurterRate> | null;
      if (!point || point.base !== base || point.quote !== quote || typeof point.date !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(point.date) || point.date > end ||
          (point.date < start && (sawPointOnOrAfterStart || ++pointsBeforeStart > 1)) ||
          typeof point.rate !== "number" || !isPositiveRate(point.rate)) {
        throw new Error("invalid or mismatched response");
      }
      if (point.date >= start) sawPointOnOrAfterStart = true;
    }
    return data as FrankfurterSeries;
  } catch (error) {
    throw new Error(`Frankfurter rate service unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export function __resetFrankfurterCachesForTests(): void {
  frankfurterCache.clear();
  frankfurterInFlight.clear();
  currenciesCache = undefined;
  currenciesInFlight = undefined;
}
