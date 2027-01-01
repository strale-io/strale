/**
 * The European Central Bank's daily euro reference rates. In its own file so that a tool which reads
 * only Frankfurter (rates.ts) does not count as using the ECB, whose terms are its own record in
 * vendor-terms.data.json.
 */
import { MAX_FETCHED_API_RESPONSE_BYTES, readTextWithLimit } from "../resource-limits.js";
import { discardBody, safeFetch } from "../safe-fetch.js";
import { isPositiveRate } from "./rates.js";

const ECB_URL = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const CACHE_MS = 60 * 60 * 1000;
const STALE_MS = 4 * 24 * 60 * 60 * 1000;
const FAILED_REFRESH_BACKOFF_MS = 5 * 60 * 1000;

// ECB euro reference rates page, reviewed 2026-11-08.
export const ECB_REFERENCE_CURRENCIES = new Set([
  "EUR", "USD", "JPY", "CZK", "DKK", "GBP", "HUF", "PLN", "RON",
  "SEK", "CHF", "ISK", "NOK", "TRY", "AUD", "BRL", "CAD", "CNY", "HKD",
  "IDR", "ILS", "INR", "KRW", "MXN", "MYR", "NZD", "PHP", "SGD", "THB", "ZAR",
]);

export interface EcbReferenceRates { date: string; rates: Map<string, number>; stale?: true }

let ecbCache: { value: EcbReferenceRates; fetchedAt: number } | undefined;
let ecbInFlight: Promise<EcbReferenceRates> | undefined;
let ecbRefreshFailure: { error: Error; failedAt: number } | undefined;

function parseEcbXml(xml: string): EcbReferenceRates {
  const date = xml.match(/Cube\s+time=["'](\d{4}-\d{2}-\d{2})["']/)?.[1];
  if (!date) throw new Error("ECB daily reference-rate response has no rate date.");
  const rates = new Map<string, number>([["EUR", 1]]);
  for (const match of xml.matchAll(/Cube\s+currency=["']([A-Z]{3})["']\s+rate=["']([^"']+)["']/g)) {
    const rate = Number(match[2]);
    if (!isPositiveRate(rate)) throw new Error(`ECB returned an invalid reference rate for ${match[1]}.`);
    rates.set(match[1], rate);
  }
  if (rates.size === 1) throw new Error("ECB daily reference-rate response contains no currency rates.");
  return { date, rates };
}

function isPastNextExpectedPublication(rateDate: string, now: number): boolean {
  const next = new Date(`${rateDate}T15:00:00.000Z`);
  do next.setUTCDate(next.getUTCDate() + 1);
  while (next.getUTCDay() === 0 || next.getUTCDay() === 6);
  return now > next.getTime();
}

async function fetchEcbReferenceRates(): Promise<EcbReferenceRates> {
  const response = await safeFetch(ECB_URL, { headers: { Accept: "application/xml, text/xml" }, timeoutMs: 5_000, acquisitionMethod: "direct_api" });
  if (!response.ok) {
    await discardBody(response, "ECB reference rates: non-2xx");
    throw new Error(`ECB reference-rate service unavailable: HTTP ${response.status}.`);
  }
  try {
    return parseEcbXml(await readTextWithLimit(response, MAX_FETCHED_API_RESPONSE_BYTES, "rate_source", "a reference-rate response of"));
  } catch (error) {
    throw new Error(`ECB reference-rate service unavailable: ${error instanceof Error ? error.message : String(error)}`);
  }
}

export async function getEcbReferenceRates(): Promise<EcbReferenceRates> {
  const now = Date.now();
  if (ecbCache && now - ecbCache.fetchedAt < CACHE_MS) return { ...ecbCache.value, ...(isPastNextExpectedPublication(ecbCache.value.date, now) ? { stale: true as const } : {}) };
  if (ecbRefreshFailure && now - ecbRefreshFailure.failedAt < FAILED_REFRESH_BACKOFF_MS) {
    if (ecbCache && now - Date.parse(`${ecbCache.value.date}T00:00:00Z`) <= STALE_MS) return { ...ecbCache.value, ...(isPastNextExpectedPublication(ecbCache.value.date, now) ? { stale: true as const } : {}) };
    throw ecbRefreshFailure.error;
  }
  if (!ecbInFlight) {
    ecbInFlight = fetchEcbReferenceRates().then((value) => {
      ecbCache = { value, fetchedAt: Date.now() };
      ecbRefreshFailure = undefined;
      return value;
    }).finally(() => { ecbInFlight = undefined; });
  }
  try {
    const value = await ecbInFlight;
    return { ...value, ...(isPastNextExpectedPublication(value.date, now) ? { stale: true as const } : {}) };
  } catch (error) {
    const upstreamError = error instanceof Error ? error : new Error(String(error));
    ecbRefreshFailure = { error: upstreamError, failedAt: now };
    if (ecbCache && now - Date.parse(`${ecbCache.value.date}T00:00:00Z`) <= STALE_MS) return { ...ecbCache.value, ...(isPastNextExpectedPublication(ecbCache.value.date, now) ? { stale: true as const } : {}) };
    throw upstreamError;
  }
}

export function isEcbReferenceCurrency(code: string): boolean {
  return (ecbCache?.value.rates ?? ECB_REFERENCE_CURRENCIES).has(code);
}

export function __resetEcbCacheForTests(): void {
  ecbCache = undefined;
  ecbInFlight = undefined;
  ecbRefreshFailure = undefined;
}
