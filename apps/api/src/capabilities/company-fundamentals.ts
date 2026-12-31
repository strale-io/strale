import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { discardBody } from "../lib/safe-fetch.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "../lib/upstream-result.js";

// SEC XBRL company-concept API — the primary source for US filers' reported
// financials, free and keyless. Preferred over a commercial aggregator under
// the preferred lane of DEC-20261023-A (formerly DEC-20260813-A's preference
// order): official API first.
//
// The SEC requires a descriptive User-Agent with a contact address and asks
// for no more than 10 requests/second, so concepts are fetched in bounded
// batches rather than one burst.
// Verified live 2026-09-05 (AAPL -> FY2025 revenue $416,161,000,000).
const DATA = "https://data.sec.gov/api/xbrl/companyconcept";
const TICKERS = "https://www.sec.gov/files/company_tickers.json";
const USER_AGENT = "Strale/1.0 (support@strale.io)";
/** Named in the error when a concept request fails. */
const SEC_CONCEPTS = "SEC XBRL company-concept API";

// Concept tags change as filers adopt new taxonomies: Apple stopped reporting
// `Revenues` in 2018. Each metric therefore carries a fallback chain, tried in
// order until one returns data.
const METRICS: Array<{ key: string; label: string; tags: string[] }> = [
  { key: "revenue", label: "Revenue", tags: ["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"] },
  { key: "operating_income", label: "Operating income", tags: ["OperatingIncomeLoss"] },
  { key: "net_income", label: "Net income", tags: ["NetIncomeLoss"] },
  { key: "assets", label: "Total assets", tags: ["Assets"] },
  { key: "liabilities", label: "Total liabilities", tags: ["Liabilities"] },
  { key: "equity", label: "Shareholders' equity", tags: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"] },
  { key: "cash", label: "Cash and equivalents", tags: ["CashAndCashEquivalentsAtCarryingValue"] },
  { key: "eps_diluted", label: "Diluted EPS", tags: ["EarningsPerShareDiluted"] },
  { key: "shares_diluted", label: "Diluted shares outstanding", tags: ["WeightedAverageNumberOfDilutedSharesOutstanding"] },
];

interface Fact { start?: string; end?: string; val?: number; accn?: string; fy?: number; fp?: string; form?: string; filed?: string }
interface ConceptResponse { cik?: number; entityName?: string; label?: string; units?: Record<string, Fact[]> }
interface TickerRow { cik_str?: number; ticker?: string; title?: string }

// The ticker map is ~800 KB and changes slowly; hold it for an hour so a
// burst of lookups costs one fetch.
let tickerCache: { at: number; map: Map<string, { cik: string; title: string }> } | null = null;
const TICKER_TTL_MS = 60 * 60 * 1000;

/** Zero-pad a CIK to the 10 digits the data API's path expects. */
export function padCik(cik: string | number): string {
  return String(cik).replace(/\D/g, "").padStart(10, "0");
}

/**
 * Pick the value for the most recently *ended* annual period. Filers restate,
 * so several rows can share a fiscal year; the latest `end` wins, and among
 * equal ends the most recently filed.
 */
export function latestAnnual(facts: Fact[]): Fact | null {
  const annual = facts.filter((f) => typeof f.val === "number" && f.form?.startsWith("10-K") && f.fp === "FY" && f.end);
  if (annual.length === 0) return null;
  return annual.reduce((best, f) => {
    const cmp = String(f.end).localeCompare(String(best.end));
    if (cmp > 0) return f;
    if (cmp === 0 && String(f.filed ?? "").localeCompare(String(best.filed ?? "")) > 0) return f;
    return best;
  });
}

/** USD first; EPS lands in USD/shares and share counts in `shares`. */
export function pickUnit(units: Record<string, Fact[]>): { unit: string; facts: Fact[] } | null {
  const keys = Object.keys(units);
  if (keys.length === 0) return null;
  const preferred = ["USD", "USD/shares", "shares", "pure"].find((u) => keys.includes(u));
  const unit = preferred ?? keys[0];
  return { unit, facts: units[unit] ?? [] };
}

/**
 * The SEC asks for no more than 10 requests/second per client and blocks IPs
 * that exceed it. One invocation issues 9-13 requests, so batching alone does
 * not bound the rate: two concurrent customer calls double it, and nothing
 * coordinated across invocations.
 *
 * This gate does. Every SEC request in this module — the ticker directory
 * included — takes a slot from one module-level chain that spaces request
 * STARTS by SEC_MIN_INTERVAL_MS, so the ceiling holds however many calls run
 * at once WITHIN A PROCESS. It is deliberately not a distributed limiter: at
 * two Railway instances the effective rate is 2 x 8.3/s and would exceed the
 * guidance, which is part of why the interval leaves headroom rather than
 * sitting at 10/s. Nothing bounds how long a caller waits for its slot either
 * — at roughly 8 concurrent invocations the last request passes the 15s sync
 * wall. Neither bites today (the capability has no production row and no
 * traffic); both want revisiting before it carries real concurrent load.
 * It costs latency rather than correctness: 13 spaced requests add
 * ~1.6s, which sits inside the sync execution budget against a measured
 * ~840ms typical.
 *
 * An SEC block is not a refusal — it would surface as an upstream fault and
 * open the circuit breaker on a healthy capability, which is why this is a
 * hard gate and not a best-effort one.
 */
const SEC_MIN_INTERVAL_MS = 120; // ~8.3 req/s, under the documented 10/s
let secGate: Promise<void> = Promise.resolve();

/** Serialise onto the shared chain and return once this caller's slot is due. */
function secSlot(): Promise<void> {
  // Deliberately NOT unref'd. An unref'd timer does not hold the event loop
  // open, so in a plain script — the live verification harness, onboard.ts —
  // the process can settle with the slot still pending and the await never
  // resolves. Caught exactly that way on 2026-09-06. The timers are 120ms and
  // bounded by the request count, so holding the loop costs nothing.
  const slot = secGate.then(
    () => new Promise<void>((resolve) => { setTimeout(resolve, SEC_MIN_INTERVAL_MS); }),
  );
  // No .catch() on the chain. The first version had one, defending against a
  // rejected slot poisoning every later caller — but a link can only resolve:
  // the inner promise has no reject path, and a fetch failure happens AFTER
  // its slot has already resolved. Review of PR #598 established the guard was
  // unreachable and its test passed identically with the line deleted, which
  // is hollow coverage. If a rejecting link is ever introduced, reinstate the
  // catch and give it a test that fails without it.
  secGate = slot;
  return slot;
}

async function secFetch(url: string, timeoutMs = 6_000): Promise<Response> {
  await secSlot();
  return fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function resolveTicker(ticker: string): Promise<{ cik: string; title: string }> {
  const now = Date.now();
  if (!tickerCache || now - tickerCache.at > TICKER_TTL_MS) {
    const res = await secFetch(TICKERS, 9_000);
    if (!res.ok) throw new Error(`SEC ticker directory returned HTTP ${res.status}.`);
    const raw = await readJsonWithLimit<Record<string, TickerRow>>(res, 4 * 1024 * 1024);
    const map = new Map<string, { cik: string; title: string }>();
    for (const row of Object.values(raw)) {
      if (row?.ticker && row.cik_str !== undefined) {
        map.set(row.ticker.toUpperCase(), { cik: padCik(row.cik_str), title: row.title ?? "" });
      }
    }
    tickerCache = { at: now, map };
  }
  const hit = tickerCache.map.get(ticker.toUpperCase());
  if (!hit) {
    throw new Error(`'ticker' must be a symbol in the SEC's registrant directory; '${ticker}' is not. Only companies that file with the SEC are covered; pass 'cik' directly if you have it.`);
  }
  return hit;
}

registerCapability("company-fundamentals", async (input: CapabilityInput) => {
  const tickerRaw = typeof input.ticker === "string" ? input.ticker.trim() : "";
  const cikRaw = input.cik === undefined || input.cik === null ? "" : String(input.cik).trim();
  if (tickerRaw.length === 0 && cikRaw.length === 0) {
    throw new Error("'ticker' must be given, or 'cik' — for example ticker AAPL, or cik 320193.");
  }

  let cik: string;
  let registrantName: string | null = null;
  let ticker: string | null = null;

  if (tickerRaw.length > 0) {
    if (!/^[A-Za-z0-9.-]{1,10}$/.test(tickerRaw)) {
      throw new Error(`'ticker' must be up to 10 alphanumeric characters; '${tickerRaw}' is not.`);
    }
    const hit = await resolveTicker(tickerRaw);
    cik = hit.cik;
    registrantName = hit.title || null;
    ticker = tickerRaw.toUpperCase();
  } else {
    if (!/^\d{1,10}$/.test(cikRaw.replace(/^CIK/i, ""))) {
      throw new Error(`'cik' must be up to 10 digits, e.g. 320193; '${cikRaw}' is not.`);
    }
    cik = padCik(cikRaw.replace(/^CIK/i, ""));
  }

  // Resolve each metric's fallback chain, five metrics at a time. The batching
  // bounds how many requests are in flight; it does NOT bound the rate — an
  // earlier version of this comment claimed it kept the invocation inside the
  // SEC's 10 requests/second, which was untrue the moment two calls overlapped.
  // secSlot() is what actually holds the ceiling, across invocations.
  const fundamentals: Record<string, unknown> = {};
  const unavailable: string[] = [];
  let entityName: string | null = null;
  let anyConceptFound = false;

  for (let i = 0; i < METRICS.length; i += 5) {
    const batch = METRICS.slice(i, i + 5);
    // allSettled, not all: when one metric throws, its siblings still finish
    // reading (or discarding) their bodies before the call fails, so no
    // request is left in flight after the error is returned.
    const results = await Promise.allSettled(
      batch.map(async (metric) => {
        for (const tag of metric.tags) {
          // Only a 404 moves on to the next tag. Any other failure means the
          // SEC did not answer for this metric, and a metric left null would
          // read as "not reported" in `metrics_unavailable` (2026-11-06
          // swallowed-failures audit, row 20). So the whole call throws,
          // unbilled, as a 429 already did.
          let res: Response;
          try {
            res = await secFetch(`${DATA}/CIK${cik}/us-gaap/${tag}.json`);
          } catch (err) {
            throw fetchUnavailable(SEC_CONCEPTS, err);
          }
          // A 404 means this filer does not report under that tag — expected,
          // and the reason the fallback chain exists.
          if (res.status === 404) {
            await discardBody(res, "company-fundamentals: concept not reported");
            continue;
          }
          if (!res.ok) {
            await discardBody(res, "company-fundamentals: concept request failed");
            // The SEC answers a 403 when it throttles or blocks a client
            // ("Request Rate Threshold Exceeded"). A "403" in the message
            // reads to the breaker as expired credentials and opens it for 30
            // minutes, and the SEC takes no credentials, so the status stays
            // on `code` (PR #1018 review, S2). Not retryable: the SEC's block
            // lasts about ten minutes, and an automatic resend of up to five
            // concept requests a second later can extend it (review round 4,
            // B3). The caller is told when to try again instead.
            if (res.status === 403) {
              throw new UpstreamUnavailableError(
                SEC_CONCEPTS,
                "the SEC is blocking or rate-limiting requests; retry in about ten minutes.",
                { code: "HTTP 403", retryable: false, laterMayWork: true },
              );
            }
            throw httpUnavailable(SEC_CONCEPTS, res.status);
          }
          let body: ConceptResponse | null;
          try {
            body = await readJsonWithLimit<ConceptResponse>(res);
          } catch (err) {
            throw fetchUnavailable(SEC_CONCEPTS, err);
          }
          if (!body?.units) continue;
          const picked = pickUnit(body.units);
          if (!picked) continue;
          const fact = latestAnnual(picked.facts);
          if (!fact) continue;
          return { metric, tag, body, fact, unit: picked.unit };
        }
        return { metric, tag: null, body: null, fact: null, unit: null };
      }),
    );
    const failed = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
    if (failed) throw failed.reason;
    const settled = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));

    for (const r of settled) {
      if (r.fact && r.body) {
        anyConceptFound = true;
        entityName ??= r.body.entityName ?? null;
        fundamentals[r.metric.key] = {
          label: r.metric.label,
          value: r.fact.val ?? null,
          unit: r.unit,
          concept: r.tag,
          fiscal_year: r.fact.fy ?? null,
          period_start: r.fact.start ?? null,
          period_end: r.fact.end ?? null,
          form: r.fact.form ?? null,
          filed: r.fact.filed ?? null,
          accession: r.fact.accn ?? null,
        };
      } else {
        fundamentals[r.metric.key] = null;
        unavailable.push(r.metric.key);
      }
    }
  }

  if (!anyConceptFound) {
    throw new Error(`'cik' must be a registrant with annual (10-K) XBRL data on file; the SEC has none for ${cik}. Foreign private issuers filing 20-F and companies that have never filed a 10-K are not covered.`);
  }

  const periods = Object.values(fundamentals)
    .filter((v): v is Record<string, unknown> => v !== null && typeof v === "object")
    .map((v) => String(v.period_end ?? ""))
    .filter(Boolean)
    .sort();

  return {
    output: {
      cik,
      ticker,
      entity_name: entityName ?? registrantName,
      // The latest period any metric covers. Metrics can differ by a period
      // when a filer restates one line and not another, so each metric also
      // carries its own period above.
      latest_period_end: periods[periods.length - 1] ?? null,
      fundamentals,
      metrics_unavailable: unavailable,
      source_url: `https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=${cik}&type=10-K`,
    },
    provenance: {
      source: "SEC XBRL company-concept API (EDGAR financial statement data)",
      fetched_at: new Date().toISOString(),
    },
  };
});
