import { registerCapability, type CapabilityInput } from "./index.js";
import { SERPER_SEARCH_TIMEOUT_MS } from "../lib/serper-links.js";
import { isConnectionFailure, UpstreamUnavailableError } from "../lib/upstream-result.js";
import { logWarn } from "../lib/log.js";
import { resolveCountryOrThrow } from "./lib/iso-3166.js";
import { resolveLanguageOrThrow } from "./lib/language-tag.js";
import {
  parseRankDepth,
  parseRankTargetDomain,
  rankOneKeyword,
  type KeywordRankResult,
} from "./lib/keyword-rank.js";

// F-0-006 Bucket D — no URL validation needed. The caller's domain/url/site
// is never fetched: it is normalised to a hostname and only compared with
// the hosts Serper returns. The one network call goes to the fixed Serper
// endpoint (see lib/keyword-rank.ts), so there is no SSRF surface.
/**
 * keyword-rank-batch — up to ten keywords for one domain, one flat price.
 *
 * A new slug rather than a `keywords` variant of keyword-rank-check, because
 * price is a column on the capability row: `/v1/do` debits `price_cents` and
 * the x402 rail quotes the same column, so one slug cannot charge €0.15 for
 * one keyword and €0.20 for ten. Each keyword is answered by the
 * single-keyword tool's own logic (lib/keyword-rank.ts).
 *
 * Billing contract: a resolved output is billed, a thrown error is not. This
 * tool resolves only when every keyword was answered. If any lookup still
 * fails after its one retry, the whole call throws an unbilled error that
 * names each failed keyword and why, so a caller never pays €0.20 for a
 * partial table it has to re-run anyway.
 *
 * That error is an UpstreamUnavailableError with retryable: false. Every
 * customer rail wraps the executor in executeWithTransientRetry
 * (lib/retry.ts), which re-runs the WHOLE executor on a message naming
 * "HTTP 503"; this tool has already spent its one retry per keyword, so a
 * second whole run would double the Serper searches and push the call past
 * the 15 s sync wall (review of PR #1260, F1).
 *
 * The message carries no caller text: no keyword and no domain, only
 * keyword positions and fixed reason labels (failureLabel). /v1/do passes
 * err.message to the circuit breaker, which classifies it by substring, so
 * a keyword such as "301 redirect" or "403 forbidden error" would otherwise
 * open the breaker for every caller, and one containing "not found" would
 * hide a real outage from it (review round 3, M1). The failed keywords
 * themselves, with each one's raw upstream error as `detail`, are on the
 * error's `failedKeywords` field, which recordFailure never reads.
 *
 * Searches per call are capped at the keyword count plus RETRY_SEARCHES, so
 * ten keywords cost at most twelve searches however many need a retry
 * (review round 3, L1).
 */
/** Upstream label in the unbilled error, as backlink-check names Serper. */
export const SERPER_UPSTREAM = "Serper Google search API";

export const MAX_BATCH_KEYWORDS = 10;
/** Raw entries accepted before de-duplication; bounds the validation work. */
export const MAX_RAW_KEYWORD_ENTRIES = 50;
export const MAX_KEYWORD_LENGTH = 256;
/** Serper searches in flight at once for one call. */
export const BATCH_CONCURRENCY = 5;
/**
 * Whole-call wall-clock budget. The tool routes sync (manifest
 * avg_latency_ms below the 10 s async threshold), so it runs inside the 15 s
 * wallet-transaction wall; 13 s leaves the rest for the DB work, as
 * startSerperBudget does for the single-keyword tool.
 */
export const BATCH_BUDGET_MS = 13_000;
/** Below this, a search or a retry cannot plausibly finish; it is not started. */
const MIN_SEARCH_MS = 1_500;
/** A retry is attempted only with at least this much of the budget left. */
const MIN_RETRY_MS = 4_000;
/** Retries the whole call may spend, shared by its keywords: at most keywords + 2 searches. */
export const RETRY_SEARCHES = 2;

/** Upstream conditions worth one more search: rate limits, 5xx, an opaque position. */
const RETRYABLE = /HTTP (?:429|5\d\d)|opaque redirect links for result position/i;

/**
 * Validate and de-duplicate the keywords. Throws the caller-facing error
 * before any network call (Principle B). De-duplication folds case and runs
 * of whitespace, keeping the first spelling the caller sent.
 */
export function parseBatchKeywords(raw: unknown): string[] {
  let entries: unknown[];
  if (Array.isArray(raw)) entries = raw;
  else if (typeof raw === "string") entries = raw.split(/[\n,]/);
  else if (raw === undefined || raw === null) entries = [];
  else throw new Error("'keywords' must be an array of search terms.");

  if (entries.length > MAX_RAW_KEYWORD_ENTRIES) {
    throw new Error(
      `'keywords' has ${entries.length} entries; send at most ${MAX_BATCH_KEYWORDS} distinct keywords per call.`,
    );
  }

  const seen = new Set<string>();
  const keywords: string[] = [];
  for (const [i, entry] of entries.entries()) {
    if (typeof entry !== "string") {
      throw new Error(`'keywords[${i}]' must be a string.`);
    }
    const keyword = entry.trim().replace(/\s+/g, " ");
    if (!keyword) {
      // A trailing comma or blank line in a string list is not an error.
      if (typeof raw === "string") continue;
      throw new Error(`'keywords[${i}]' is empty.`);
    }
    if (keyword.length < 2) {
      throw new Error(`'keywords[${i}]' ("${keyword}") must be at least 2 characters.`);
    }
    if (keyword.length > MAX_KEYWORD_LENGTH) {
      throw new Error(`'keywords[${i}]' is longer than ${MAX_KEYWORD_LENGTH} characters.`);
    }
    const key = keyword.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    keywords.push(keyword);
  }

  if (keywords.length === 0) {
    throw new Error(
      "'keywords' is required: send 1 to 10 search terms to check the domain's ranking for.",
    );
  }
  if (keywords.length > MAX_BATCH_KEYWORDS) {
    throw new Error(
      `'keywords' has ${keywords.length} distinct keywords; at most ${MAX_BATCH_KEYWORDS} per call.`,
    );
  }
  return keywords;
}

/**
 * Run `task` over `items` with at most `limit` in flight; results keep input
 * order. Once `stop()` is true no new item is started, and each unstarted
 * item gets `skipped(item)`: the call is all-or-nothing, so searches after a
 * definite failure would buy credits for an answer nobody receives.
 */
async function mapBounded<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>,
  stop: () => boolean,
  skipped: (item: T) => R,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = stop() ? skipped(items[i]) : await task(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

type Outcome =
  | { keyword: string; ok: true; result: KeywordRankResult }
  | { keyword: string; ok: false; reason: string; detail?: string; error?: unknown };

/**
 * Strale's own refusals, by name as container-track matches them: the vendor
 * control tower (our Serper account exhausted, disabled or failing auth) and
 * the paid-call guard (our own test traffic). They are not Serper failing, so
 * the batch rethrows them unchanged, for the callers that already classify
 * them (unbilled, not counted against the tool; the test runner quarantines
 * on the guard's marker). Their messages name only the provider and a status.
 */
const STRALE_REFUSALS = new Set(["VendorUnavailableError", "PaidCallBlockedError"]);
function isStraleRefusal(err: unknown): err is Error {
  return err instanceof Error && STRALE_REFUSALS.has(err.name);
}

/**
 * A fixed, caller-free label for one keyword's failure. The raw error can
 * repeat the caller's domain (the opaque-redirect refusal names it) and
 * Serper's error body; neither may reach the message the breaker classifies.
 * The HTTP status is kept: it is Serper's own signal, and a real 401 or 403
 * from Serper should read as an expired credential.
 */
export function failureLabel(err: unknown): string {
  const raw = errorText(err);
  const name = (err as { name?: unknown } | null)?.name;
  if (isStraleRefusal(err)) return "Strale refused the paid search before it was sent";
  const status = /^Serper API returned HTTP (\d{3})/.exec(raw)?.[1];
  if (status) return `Serper returned HTTP ${status}`;
  if (/opaque redirect links for result position/.test(raw)) {
    return "Google result positions could not be resolved to a site";
  }
  if (/budget ran out/.test(raw)) return "timed out: the call's time budget ran out before its search";
  if (name === "TimeoutError" || name === "AbortError" || /timeout|timed out|aborted/i.test(raw)) {
    return "the search timed out";
  }
  if (
    isConnectionFailure(err) ||
    /fetch failed|terminated|network error|ECONN|ENOTFOUND|EAI_AGAIN|EHOST|ENET|EPIPE|socket hang up/i.test(raw)
  ) {
    return "could not reach Serper (network error)";
  }
  return "Serper gave an unusable response";
}

/**
 * One operator line per failed batch: positions, the fixed labels and
 * Serper's HTTP status. Nothing else is logged: no keyword, no domain and no
 * part of Serper's error body, which can echo the query in forms no scrub
 * reliably catches (cut mid-word, re-cased, JSON- or URL-escaped). The labels
 * are fixed text built in failureLabel, never caller input.
 */
function logFailedBatch(failed: Array<{ position: number; reason: string; detail?: string }>, total: number): void {
  logWarn("keyword-rank-batch-unanswered", "keyword batch had unanswered keywords; call not billed", {
    keywords_total: total,
    failed: failed.map((f) => {
      const status = /^Serper API returned HTTP (\d{3})/.exec(f.detail ?? "")?.[1];
      return { position: f.position, reason: f.reason, ...(status ? { http_status: Number(status) } : {}) };
    }),
  });
}

/** "keyword 3", "keywords 3 and 7", "keywords 1, 4 and 9" (1-based, in the order sent). */
function keywordPositions(positions: number[]): string {
  if (positions.length === 1) return `keyword ${positions[0]}`;
  return `keywords ${positions.slice(0, -1).join(", ")} and ${positions[positions.length - 1]}`;
}

registerCapability("keyword-rank-batch", async (input: CapabilityInput) => {
  const deadline = Date.now() + BATCH_BUDGET_MS;

  // Every check below runs before the first Serper call.
  const rawDomain = (
    (input.domain as string) ??
    (input.url as string) ??
    (input.site as string) ??
    ""
  ).trim();
  const domain = parseRankTargetDomain(rawDomain);
  const keywords = parseBatchKeywords(input.keywords ?? input.queries);
  const country = resolveCountryOrThrow(input.country, { fallback: "us" }).toLowerCase();
  const language = resolveLanguageOrThrow(input.language, { fallback: "en" });
  const depth = parseRankDepth(input.depth);

  const serperKey = process.env.SERPER_API_KEY;
  if (!serperKey) throw new Error("SERPER_API_KEY is required.");

  const attempt = (keyword: string) => {
    const remaining = deadline - Date.now();
    if (remaining < MIN_SEARCH_MS) {
      throw new Error("timeout: the call's time budget ran out before this keyword's search could start");
    }
    return rankOneKeyword({
      domain,
      keyword,
      country,
      language,
      depth,
      serperKey,
      searchTimeoutMs: Math.min(SERPER_SEARCH_TIMEOUT_MS, remaining),
      resolveDeadline: deadline,
    });
  };

  let anyFailed = false;
  let retriesLeft = RETRY_SEARCHES;
  const lookup = async (keyword: string): Promise<Outcome> => {
    try {
      return { keyword, ok: true, result: await attempt(keyword) };
    } catch (first) {
      // degraded-ok: the failure is kept as this keyword's outcome, and any
      // failed outcome makes the whole call throw below, unbilled.
      const reason = errorText(first);
      // No retry once another keyword has definitely failed: the call will
      // throw unbilled either way, so a retry would only spend a credit. No
      // retry either once the call's shared retries are spent (L1).
      if (!anyFailed && retriesLeft > 0 && RETRYABLE.test(reason) && deadline - Date.now() >= MIN_RETRY_MS) {
        retriesLeft -= 1;
        try {
          return { keyword, ok: true, result: await attempt(keyword) };
        } catch (second) {
          // degraded-ok: as above; kept as the outcome and thrown below.
          anyFailed = true;
          return { keyword, ok: false, reason: failureLabel(second), detail: errorText(second), error: second };
        }
      }
      anyFailed = true;
      return { keyword, ok: false, reason: failureLabel(first), detail: reason, error: first };
    }
  };
  const outcomes = await mapBounded(
    keywords,
    BATCH_CONCURRENCY,
    lookup,
    () => anyFailed,
    (keyword): Outcome => ({ keyword, ok: false, reason: "not searched, because an earlier keyword failed" }),
  );

  const failedAt = outcomes.flatMap((o, i) => (o.ok ? [] : [i + 1]));
  if (failedAt.length > 0) {
    const failedKeywords = failedAt.map((i) => {
      const o = outcomes[i - 1] as Extract<Outcome, { ok: false }>;
      return { position: i, keyword: o.keyword, reason: o.reason, ...(o.detail ? { detail: o.detail } : {}) };
    });
    // Logged first, so Serper failures in a batch that also hit a Strale
    // refusal still reach operators.
    logFailedBatch(failedKeywords, keywords.length);

    // Strale's own refusal is passed through unchanged; see STRALE_REFUSALS.
    const refusal = outcomes.find((o) => !o.ok && isStraleRefusal(o.error));
    if (refusal && !refusal.ok) throw refusal.error;

    // Positions and fixed labels only; see the header comment (M1).
    const byReason = new Map<string, number[]>();
    for (const i of failedAt) {
      const reason = (outcomes[i - 1] as Extract<Outcome, { ok: false }>).reason;
      byReason.set(reason, [...(byReason.get(reason) ?? []), i]);
    }
    const detail = [...byReason].map(([reason, at]) => `${keywordPositions(at)}: ${reason}`).join("; ");
    const err = new UpstreamUnavailableError(
      SERPER_UPSTREAM,
      `${failedAt.length} of ${keywords.length} keyword lookups were not answered (${detail}), ` +
        `counting distinct keywords in the order sent, so no rankings are reported and this call is ` +
        `not billed. Retry the call; these are upstream conditions.`,
      // Not retryable by the rail: the call already spent its retries.
      { code: "partial_batch", retryable: false, laterMayWork: true },
    );
    // Non-enumerable: the keywords and Serper's raw body stay readable by
    // name, but pino's error serializer, a spread or JSON.stringify of the
    // error never copies them.
    Object.defineProperty(err, "failedKeywords", {
      value: failedKeywords,
      enumerable: false,
      writable: false,
      configurable: true,
    });
    throw err;
  }

  const results = outcomes.map((o) => {
    const r = (o as Extract<Outcome, { ok: true }>).result;
    return {
      keyword: r.keyword,
      found: r.found,
      position: r.position,
      page: r.page,
      url: r.url,
      title: r.title,
      snippet: r.snippet,
      results_scanned: r.results_scanned,
      unresolved_positions: r.unresolved_positions,
      breadcrumb_derived_positions: r.breadcrumb_derived_positions,
      competitors_above: r.competitors_above,
    };
  });
  const ranked = results.filter((r) => r.found && r.position !== null);

  return {
    output: {
      domain,
      country,
      language,
      scan_depth_requested: depth,
      keywords_checked: results.length,
      keywords_found: ranked.length,
      best_position: ranked.length > 0 ? Math.min(...ranked.map((r) => r.position as number)) : null,
      results,
    },
    provenance: { source: "google-serper", fetched_at: new Date().toISOString() },
  };
});

function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  return message.slice(0, 300);
}
