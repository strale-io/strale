import { registerCapability, type CapabilityInput } from "./index.js";
import { readStringArray } from "../lib/capability-input.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { worldBankJson, worldBankRows } from "../lib/world-bank.js";

/**
 * Country economic indicators — World Bank Indicators (WDI) API. Official,
 * free, no API key. Provides macroeconomic country-risk context for KYB
 * (GDP, growth, inflation, unemployment, population, trade openness) —
 * complements country-trade-data.ts, which covers export and import totals
 * from the same API but does not surface general macro/inflation/labor
 * indicators.
 *
 * API docs: https://datahelpdesk.worldbank.org/knowledgebase/articles/889392
 */

// Friendly key → World Bank indicator code. Curated for KYB/country-risk
// relevance rather than exhaustively covering the ~16,000 WDI indicators.
const INDICATOR_MAP: Record<string, string> = {
  gdp_usd: "NY.GDP.MKTP.CD",
  gdp_growth_percent: "NY.GDP.MKTP.KD.ZG",
  gdp_per_capita_usd: "NY.GDP.PCAP.CD",
  inflation_percent: "FP.CPI.TOTL.ZG",
  unemployment_percent: "SL.UEM.TOTL.ZS",
  population: "SP.POP.TOTL",
  gni_per_capita_usd: "NY.GNP.PCAP.CD",
  exports_percent_gdp: "NE.EXP.GNFS.ZS",
  imports_percent_gdp: "NE.IMP.GNFS.ZS",
  fdi_inflow_percent_gdp: "BX.KLT.DINV.WD.GD.ZS",
};

const DEFAULT_INDICATORS = [
  "gdp_usd",
  "gdp_growth_percent",
  "inflation_percent",
  "unemployment_percent",
  "population",
];

interface IndicatorResult {
  value: number | null;
  year: string | null;
  unavailable_reason?: string;
}

/** Never worded as a missing figure: the World Bank may well have one. */
const SOURCE_FAILED = "the World Bank API failed for this indicator, so it is not known whether it has a figure";

async function fetchIndicator(
  countryCode: string,
  indicatorCode: string,
  year: string | undefined,
  signal: AbortSignal,
): Promise<IndicatorResult & { failure?: UpstreamUnavailableError }> {
  // mrv (most-recent-value) and date are mutually exclusive in the World
  // Bank API — sending both silently ignores `date` and returns the most
  // recent observation instead, which would misreport requested_year for
  // an explicit historical-year query.
  const params = new URLSearchParams({ format: "json" });
  if (year) {
    params.set("date", year);
  } else {
    params.set("mrv", "1");
  }

  let data: unknown;
  try {
    data = await worldBankJson(`country/${encodeURIComponent(countryCode)}/indicator/${indicatorCode}?${params.toString()}`, signal);
  } catch (err) {
    // Only a 400/404 can be about the caller's country or indicator. Any other
    // non-OK status (5xx, 429, 401/403) is the World Bank failing, and must not
    // be reported later as "verify the ISO country code" (failure-billing audit,
    // 2026-12-21): it throws, so the call is not billed.
    // degraded-ok: a 400/404 answers for this one indicator with null and its status in unavailable_reason; with no indicator left the call throws, and every other failure is rethrown.
    if (err instanceof UpstreamUnavailableError && (err.code === "HTTP 400" || err.code === "HTTP 404")) {
      return { value: null, year: null, unavailable_reason: err.code };
    }
    throw err;
  }

  let answer: ReturnType<typeof worldBankRows>;
  try {
    answer = worldBankRows(data, countryCode, [indicatorCode]);
  } catch (err) {
    // degraded-ok: the entry says the source failed and carries the failure, which the call throws when no indicator has a figure.
    if (!(err instanceof UpstreamUnavailableError)) throw err;
    return { value: null, year: null, unavailable_reason: SOURCE_FAILED, failure: err };
  }

  const entry = answer.rows[0];
  if (!entry) return { value: null, year: null, unavailable_reason: answer.invalid ?? "no data returned" };
  const date = (entry.date as string | undefined) ?? null;
  if (entry.value === null) return { value: null, year: date, unavailable_reason: "no observation for this period" };
  return { value: entry.value, year: date };
}

registerCapability("country-economic-indicators", async (input: CapabilityInput) => {
  const countryCode = ((input.country_code as string) ?? (input.country as string) ?? (input.task as string) ?? "").trim();
  if (!countryCode) {
    throw new Error("'country_code' is required (ISO 2-letter or 3-letter code, e.g. SE or SWE).");
  }
  // The API reads "all" and lists ("SE;NO") as several countries; this tool answers for one.
  if (!/^[a-z0-9]{2,3}$/i.test(countryCode) || countryCode.toLowerCase() === "all") {
    throw inputRefusal(
      `'country_code' must be the code of one country; "${countryCode}" is not.`,
      "country_code",
      "Send 'country_code' as one ISO 2-letter or 3-letter code, such as 'SE' or 'SWE'.",
    );
  }

  const year = (input.year as string | number | undefined) ? String(input.year).trim() : undefined;
  if (year && !/^\d{4}$/.test(year)) {
    throw new Error("'year' must be a 4-digit year.");
  }

  // Absent still means "use the defaults". What changes is that an
  // `indicators` the caller DID send but shaped wrongly is now refused rather
  // than silently discarded — the old `Array.isArray(...)` test fell through
  // to DEFAULT_INDICATORS, so a caller passing a bare string got a successful,
  // billed response about indicators they never asked for.
  const requestedIndicators = readStringArray(input.indicators, "indicators");
  let requestedKeys = DEFAULT_INDICATORS;
  if (requestedIndicators.length > 0) {
    const invalid = requestedIndicators.filter((k) => !Object.hasOwn(INDICATOR_MAP, k));
    if (invalid.length > 0) {
      throw new Error(
        `Unknown indicator key(s): ${invalid.join(", ")}. Valid keys: ${Object.keys(INDICATOR_MAP).join(", ")}.`,
      );
    }
    // Each key once, in the caller's order: never more requests than there are indicators.
    requestedKeys = [...new Set(requestedIndicators)];
  }

  // One failed indicator fails the call, so the others stop asking.
  const others = new AbortController();
  const results = await Promise.all(
    requestedKeys.map(async (key) => [key, await fetchIndicator(countryCode, INDICATOR_MAP[key], year, others.signal)] as const),
  ).catch((err: unknown) => {
    others.abort();
    throw err;
  });

  const indicators: Record<string, IndicatorResult> = {};
  let anyAvailable = false;
  let sourceFailure: UpstreamUnavailableError | undefined;
  for (const [key, { failure, ...result }] of results) {
    indicators[key] = result;
    if (result.value !== null) anyAvailable = true;
    sourceFailure ??= failure;
  }

  if (!anyAvailable) {
    // With one answer unread, "no data" is not known, so the country code is not blamed.
    if (sourceFailure) throw sourceFailure;
    throw new Error(
      `No World Bank data available for '${countryCode}'. Verify the ISO country code is valid (e.g. SE, US, DE).`,
    );
  }

  return {
    output: {
      country_code: countryCode.toUpperCase(),
      requested_year: year || "most_recent",
      indicators,
      indicator_codes: Object.fromEntries(requestedKeys.map((k) => [k, INDICATOR_MAP[k]])),
    },
    provenance: {
      source: "api.worldbank.org",
      fetched_at: new Date().toISOString(),
      upstream_vendor: "The World Bank Group",
      acquisition_method: "direct_api",
      primary_source_reference: "https://data.worldbank.org/",
    },
  };
});
