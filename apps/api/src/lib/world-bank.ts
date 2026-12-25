/**
 * Requests to the World Bank API (api.worldbank.org, official, free, no key).
 *
 * It usually answers within a second, but some requests hang (measured
 * 2026-12-25, twelve requests: eight took 0.2 to 0.6 s, one took 24 s, and
 * three tries of another were each cut off at 3 s). So a try is given up early
 * and sent again. A request we gave up on can still finish at their side and
 * fill their cache: the one cut off three times was in it 9 s later. So a later
 * try, or the next call, can be answered at once.
 *
 * `withRetry` (retry.ts) is the rail's retry for a whole tool: one retry, 429
 * included, so it does not fit here. It still runs once around these tools: a
 * call can take this budget twice, about 21 s, inside POST /v1/do's 30 s
 * default (x402 has no shorter limit).
 */
import { remainingCallMs } from "./call-cost.js";
import { readJsonWithLimit, ResourceLimitError } from "./resource-limits.js";
import { noSecondRun } from "./retry.js";
import { discardBody } from "./safe-fetch.js";
import { fetchUnavailable, httpUnavailable, UpstreamUnavailableError } from "./upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "./user-agent.js";

export const WORLD_BANK = "World Bank API";

const TRIES = 3;
const TRY_MS = 3_000;
const PAUSE_MS = 250;
/** For all tries together: the 10 s one request was given before. */
const TOTAL_MS = 10_000;
/** The slowest quick answer measured took 0.57 s; a shorter try is not worth sending. */
const SHORTEST_TRY_MS = 600;

/** One try, its body included. */
async function ask(url: string, ms: number, signal?: AbortSignal): Promise<unknown> {
  const limit = AbortSignal.timeout(ms);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": STRALE_REGISTRY_USER_AGENT },
      signal: signal ? AbortSignal.any([limit, signal]) : limit,
    });
    if (!response.ok) {
      await discardBody(response, "world-bank: request failed");
      throw httpUnavailable(WORLD_BANK, response.status);
    }
    return await readJsonWithLimit(response);
  } catch (err) {
    // The size cap words itself as the caller's mistake; here it is the World Bank's answer.
    if (err instanceof ResourceLimitError) {
      throw new UpstreamUnavailableError(WORLD_BANK, "the response was larger than expected.", { code: "too_large", retryable: false, cause: err });
    }
    throw fetchUnavailable(WORLD_BANK, err);
  }
}

/**
 * The parsed answer to `path` (relative to /v2/, query included). A timeout,
 * a connection failure or a 5xx is tried again, at most twice; a block or any
 * other status is not. Every failure throws `UpstreamUnavailableError`, with
 * the status in `code` ("HTTP 404"). `signal` ends the request and its tries.
 */
export async function worldBankJson(path: string, signal?: AbortSignal): Promise<unknown> {
  const deadline = Date.now() + remainingCallMs(TOTAL_MS);
  for (let attempt = 1; ; attempt++) {
    try {
      return await ask(`https://api.worldbank.org/v2/${path}`, Math.min(TRY_MS, Math.max(1, deadline - Date.now())), signal);
    } catch (err) {
      if (!(err instanceof UpstreamUnavailableError)) throw err;
      // Asked to slow down: the rail does not run the tool again either.
      if (err.code === "HTTP 429") throw noSecondRun(err);
      const time = deadline - Date.now() - PAUSE_MS;
      if (!err.retryable || attempt === TRIES || signal?.aborted || time < SHORTEST_TRY_MS) throw err;
      await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
    }
  }
}

/** The message id for "Invalid value": the World Bank does not know the country, or the indicator. */
const INVALID_VALUE = "120";

export type WorldBankRow = { indicator: { id: string }; date?: unknown; value: number | null };

const notInShape = () =>
  new UpstreamUnavailableError(WORLD_BANK, "the response was not in the API's shape.", { code: "unparseable", retryable: false });

/**
 * The rows of an answer about one country (alpha-2 or alpha-3) and these
 * indicators. No rows means the World Bank answered and has no figure;
 * `invalid` is its text when it rejected a value. Everything else throws
 * `UpstreamUnavailableError`, so it never reads as "no figure": another
 * message, another shape, a second page, or a row that was not asked for.
 */
export function worldBankRows(data: unknown, country: string, indicators: readonly string[]): { rows: WorldBankRow[]; invalid?: string } {
  // A data answer is [page metadata, rows or null]; a rejected request is [{ message: [...] }].
  if (!Array.isArray(data)) throw notInShape();
  const [meta, rows] = data as [{ message?: unknown; pages?: unknown } | null | undefined, unknown];
  if (Array.isArray(meta?.message)) {
    const messages = meta.message as ({ id?: unknown; value?: unknown } | null)[];
    const ids = messages.map((m) => String(m?.id ?? ""));
    if (ids.length > 0 && ids.every((id) => id === INVALID_VALUE)) return { rows: [], invalid: String(messages[0]?.value ?? "Invalid value") };
    throw new UpstreamUnavailableError(WORLD_BANK, `the request was rejected (message ${ids.join(", ") || "without an id"}).`, {
      code: "rejected",
      retryable: false,
    });
  }
  // An answer without rows is recorded with 0 pages.
  if (typeof meta?.pages !== "number" || meta.pages > 1) throw notInShape();
  if (rows === null) return { rows: [] };
  if (!Array.isArray(rows)) throw notInShape();
  // An alpha-3 code can only be checked when the row carries one; an empty one says nothing.
  const code = country.toUpperCase();
  const isCountry = (id: unknown, iso3: unknown) => (code.length === 2 ? id === code : iso3 === code || iso3 === "");
  const asked = (row: { indicator?: { id?: unknown } | null; country?: { id?: unknown } | null; countryiso3code?: unknown; value?: unknown } | null) =>
    indicators.includes(row?.indicator?.id as string) &&
    isCountry(row?.country?.id, row?.countryiso3code) &&
    (row?.value === null || Number.isFinite(row?.value));
  if (!rows.every(asked)) throw notInShape();
  return { rows: rows as WorldBankRow[] };
}
