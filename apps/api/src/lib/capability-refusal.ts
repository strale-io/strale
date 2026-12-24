/**
 * Refusals: the capability worked, the request was unanswerable as asked.
 *
 * A registry name search that returns nine equally-good "Total" matches has
 * not failed. It reached the upstream, got an answer, and understood it well
 * enough to know the answer is ambiguous. Handing back an arbitrary one of the
 * nine would be the failure — that is the wrong-company class documented in
 * `company-name-match.ts`, and refusing is the fix for it.
 *
 * The health machinery could not tell the difference. Reproduced in production
 * on 2026-08-14, minutes after the refusal behaviour shipped: three identical
 * `/v1/do` calls to `french-company-data` with `{"company_name":"Total"}` each
 * returned the intended refusal, and the third opened the circuit breaker
 * (`state=open, consecutive_failures=3`) against a capability with 25 prior
 * successes. Every caller then got `capability_unavailable`.
 *
 * Two separate accounting paths treat a refusal as evidence of ill health, and
 * both are wired to this module:
 *
 *   1. `circuit-breaker.ts` — three consecutive trips the breaker and suspends
 *      the capability for everyone. Threshold 3, so three agents each asking
 *      for a generic name is enough.
 *   2. `jobs/quality-floor.ts` — the quarantine/deactivate engine, which reads
 *      `transactions.error` directly and classifies it through
 *      `transaction-failure-taxonomy.ts`. Its `CALLER_ATTRIBUTABLE` set exists
 *      for exactly this, and half the refusals were already meant to be in it,
 *      but the tie-refusal pattern never matched the message it was written
 *      for. Below 70% completion quarantines, below 30% proposes deactivation
 *      (DEC-20260812-A) — slower than the breaker and much harder to undo.
 *   3. `quality-capture.ts` → `quality-aggregation.ts` — the trust and quality
 *      surfaces, where a refusal was categorised `internal_error` and counted
 *      against success rate. Not the floor: an earlier version of this comment
 *      claimed it was, which is what hid (2) until the wiring was traced.
 *
 * Site-access refusals (DEC-20261023-A) join this module through
 * `isRefusalMessage`: when a target site answers 401/403/407/429, serves an
 * anti-bot challenge, or disallows the path in robots.txt, the fetch path stops
 * (`site-access.ts`). That is the capability obeying the data-access rule, so
 * it must not open the breaker or count against the floor.
 *
 * Nothing here changes what the caller sees. A refusal is still an error, still
 * names the disambiguator, and is still unbilled per DEC-14. Only the health
 * accounting changes.
 */

import { isAccessPolicyRefusal } from "./tos-blocklist.js";

/**
 * Thrown by a capability when the request cannot be answered as asked and the
 * caller has to change something — an ambiguous company name, a name matching
 * nothing, input that names no entity at all.
 *
 * Not for upstream faults. A 503, a timeout or a parse failure is a real
 * failure and must keep tripping the breaker.
 */
/**
 * One registered entity a name search could not choose between. Carried on an
 * ambiguity refusal so an agent can pick the intended company and call again
 * with `id_field` set to `id`, instead of parsing the message text.
 */
export interface RefusalCandidate {
  name: string;
  id: string;
  /** The input field the caller resends `id` in, e.g. "company_number". */
  id_field: string;
  /** How the name compared: exact after normalisation, or close. */
  match: "exact" | "close";
  /** The candidate's exchange ticker, where the source has one (SEC EDGAR). */
  ticker?: string;
}

/** At most this many candidates travel on one refusal. */
export const MAX_REFUSAL_CANDIDATES = 5;

export class CapabilityRefusalError extends Error {
  /** Discriminator that survives structured cloning and `instanceof` across
   *  module-instance boundaries, which the async execution paths can cross. */
  readonly isCapabilityRefusal = true;

  constructor(message: string, readonly details?: { fix: string; field?: string; retryable?: boolean; retry_after_seconds?: number; next_step?: string; candidates?: RefusalCandidate[] }) {
    super(message);
    this.name = "CapabilityRefusalError";
  }
}

/** Opens the refusal of iban-to-bank and bank-bic-lookup for a valid code whose bank we do not list. */
export const BANK_NOT_LISTED_PREFIX = "Bank not found in our list";

/**
 * Message fragments that identify a refusal when only a string survives.
 *
 * `/v1/do` records failures through `recordFailure(slug, errorMessage)` and
 * `recordQuality({ error })`, and on the async and x402 paths the original
 * error object is long gone by then — only its message is persisted. So the
 * type alone cannot carry this; the message has to be recognisable too.
 *
 * These are exact prefixes of the messages the refusal sites already emit, so
 * no caller-facing text changed to accommodate the machine. `assertRefusalsAreRecognised`
 * in `capability-refusal.test.ts` builds real errors from the real primitives
 * and fails if a wording change ever drifts out of this list — the same
 * arrangement `tos-blocklist.test.ts` uses for the ToS refusal marker.
 */
export const REFUSAL_MESSAGE_PATTERNS = [
  // Resource-limit refusals from lib/resource-limits.ts (#412, #426,
  // #428). The capability fetched, measured, and declined to hold an input
  // larger than its declared ceiling — the ask has to change, nothing is
  // unhealthy. Verified against the real predicates during the #428 review:
  // before these entries `isUserInputError` returned false for every one of
  // them, so three oversized pages in a row would have opened the breaker on a
  // path 37 capabilities share. Fragments are the tail of the message rather
  // than "must be ", which over-matches internal assertions (see the
  // transaction-failure-taxonomy note on that exact trap).
  "MB or less", // byte caps: image, document, render, HTML, media
  "px or less", // image-resize output edge
  "megapixels or less", // image-resize output area
  "Ambiguous ", // pickByName: several equally-good registry matches
  "No confident ", // pickByName / assertSingleResultMatch: nothing matched well enough
  "Could not identify a specific ", // extractCompanyName: input names no company
  // web-extract / product-reviews-extract: the LLM extraction call hit its
  // per-call output-token budget before finishing. The page rendered fine
  // and the model understood the request well enough to start answering it —
  // the request just needs to be narrower or split, which is the same "the
  // capability worked, the ask has to change" shape as the entries above.
  // 2026-08-17: this exact failure (undetected truncation -> unbalanced-brace
  // parse failure -> classified `internal` by INTERNAL_RE's "failed to parse"
  // match) quarantined web-extract in production after six paid x402 calls
  // hit it in 5 minutes. Registering the phrase here — rather than only in
  // transaction-failure-taxonomy.ts's CALLER_INPUT_RE — additionally keeps
  // the circuit breaker (circuit-breaker.ts spreads REFUSAL_MESSAGE_PATTERNS
  // into USER_INPUT_ERROR_PATTERNS) and quality-capture.ts's categorizeError
  // (via isCapabilityRefusal) aligned with the taxonomy, the same three-consumer
  // guarantee this list already gives the registry-refusal patterns above.
  "Extraction result too large for one call",
  // lib/llm-response.ts: the model's safety classifiers declined this input
  // (stop_reason "refusal", newer models). Nothing is unhealthy and retrying
  // the same input gets the same answer; the input has to change.
  "The AI model declined this request",
  // The former Nominatim throttle in capabilities/address-validate.ts (removed
  // 2026-12-22 with the Nominatim path; the address tools now run on
  // Geoapify): our own one-per-second queue was full. The source was healthy;
  // the caller was sending faster than its usage policy allowed. No code
  // throws this any more. It stays so stored refusals with this text, such
  // as the 2026-11-23 batch (294 calls in 16 minutes), keep being read as
  // refusals and never count against the breaker or the quality floor.
  "Address lookups are limited to about one per second",
  // lib/ai-spend-breaker.ts (audit item 1.2): the platform's daily AI spend
  // cap was reached. The caller did nothing wrong and no source is unhealthy;
  // the call is refused unbilled and works again after the UTC day rolls over.
  // Must stay health-neutral or a spend pause would open every AI tool's
  // circuit breaker. The literal mirrors AI_SPEND_REFUSAL_PREFIX there (kept
  // as a literal to avoid a lib-to-lib import cycle; a test pins the match).
  "AI usage is paused for today",
  // iban-to-bank / bank-bic-lookup: the IBAN or BIC is valid, but its bank is
  // not in our list. The message repeats the caller's code: without this entry
  // a BIC such as ZZZZDEFF429 was filed as a rate limit.
  BANK_NOT_LISTED_PREFIX,
] as const;

/**
 * The house style for caller-facing validation: a message that OPENS with a
 * quoted field name and says what it must be. `'strategy' must be 'mobile' or
 * 'desktop'.`, `'url' must be a page whose HTML is 16.0MB or less.`
 *
 * THE canonical definition (#436). `transaction-failure-taxonomy.ts` imports
 * this exact source into `CALLER_INPUT_RE` rather than keeping its own copy,
 * so the taxonomy and the refusal predicate cannot come to different answers
 * about the same sentence.
 *
 * Deliberately narrow, and the narrowness is load-bearing. A bare `must be `
 * was tried first in the taxonomy and excused "Response validation failed:
 * output must be an object", "Internal assertion failed: result must be
 * non-null" and "Config value must be set before use" — all our own defects.
 * Requiring a quoted field at the START is what separates "the caller's input
 * is wrong" from "our code is wrong".
 *
 * Its arrival here is what made #434's bespoke entry unnecessary: a message
 * written in the house style is recognised because of its shape, not because
 * somebody remembered to register its wording.
 */
export const CALLER_FIELD_REFUSAL_SOURCE = "^'[^']{1,40}'.{0,40}must be ";
const CALLER_FIELD_REFUSAL_RE = new RegExp(CALLER_FIELD_REFUSAL_SOURCE, "i");

/** Does this error — object or bare message — represent a refusal? */
export function isCapabilityRefusal(err: unknown): boolean {
  if (err instanceof CapabilityRefusalError) return true;
  if (typeof err === "object" && err !== null && "isCapabilityRefusal" in err) {
    return (err as { isCapabilityRefusal?: unknown }).isCapabilityRefusal === true;
  }
  const message = typeof err === "string" ? err : err instanceof Error ? err.message : "";
  return isRefusalMessage(message);
}

/**
 * THE authority on "is this message a refusal?" (#436).
 *
 * Every health consumer routes through this one function. Before, three of
 * them answered the same question three ways: `isCapabilityRefusal` matched
 * these patterns with `startsWith`, `circuit-breaker.ts` spread the same array
 * into a list it matched with `includes`, and the taxonomy carried its own
 * copy of the house-style rule. One list, three matchers — so a pattern could
 * satisfy one consumer and silently miss another, which is what happened in
 * #428 and again in #434. The array is no longer exported into a second
 * matching implementation anywhere; consumers ask this function.
 *
 * Two ways to be a refusal, and the first is why registering wordings is now
 * the exception rather than the rule:
 *
 *   1. The message is written in the house style — it opens with a quoted
 *      field name and says what it must be. Recognised by SHAPE, so a new
 *      refusal is covered the day it is written.
 *   2. The message starts with a registered fragment, for refusals whose
 *      wording predates the house style ("Ambiguous …", "No confident …").
 *
 * Fragments are anchored at the start rather than matched anywhere. Several
 * unrelated errors in the same capabilities quote the caller's query back
 * verbatim — `No French company found matching "${query}"` — and a company
 * named "Ambiguous Holdings" would otherwise file an ordinary not-found as a
 * refusal. Anchoring keeps the bucket meaning what it says.
 */
export function isRefusalMessage(message: string): boolean {
  if (CALLER_FIELD_REFUSAL_RE.test(message)) return true;
  // 3. An access-policy refusal: the ToS blocklist, or the target site's own
  //    block (DEC-20261023-A). Matched anywhere in the message, because
  //    executors wrap fetch errors in their own sentence; see
  //    `isAccessPolicyRefusal` for why that is safe for these two markers.
  if (isAccessPolicyRefusal(message)) return true;
  return REFUSAL_MESSAGE_PATTERNS.some((p) => message.startsWith(p));
}

/** Input validation helper; retains the existing message and refusal marker. */
export function inputRefusal(message: string, field: string, fix: string): CapabilityRefusalError {
  return new CapabilityRefusalError(message, { field, fix });
}

/** A robots transport failure is temporary; never try another route during this call. */
export const ROBOTS_UNAVAILABLE_DETAILS = {
  fix: "Retry the same URL after at least 5 minutes, once the site serves robots.txt again.",
  retryable: true,
  retry_after_seconds: 300,
  next_step: "Wait at least 5 minutes, then retry the same URL once robots.txt is reachable. Do not retry through another fetch route.",
};

/** Safe fallback for rails that retain only a refusal's message. */
export function refusalDetails(error: unknown): Record<string, unknown> | undefined {
  if (!isCapabilityRefusal(error)) return undefined;
  if (error instanceof CapabilityRefusalError && error.details) return { retryable: false, ...error.details };
  const message = typeof error === "string" ? error : error instanceof Error ? error.message : "";
  if (error instanceof Error && error.name === "ConversionBusyError") {
    return { retryable: true, retry_after_seconds: "retryAfterSeconds" in error && typeof error.retryAfterSeconds === "number" ? error.retryAfterSeconds : undefined, next_step: "Wait a few seconds, then retry this page." };
  }
  if (error instanceof Error && error.name === "ConversionCallerCooldownError") {
    const seconds = "retryAfterSeconds" in error && typeof error.retryAfterSeconds === "number" ? error.retryAfterSeconds : undefined;
    return { retryable: true, retry_after_seconds: seconds, next_step: `Wait ${seconds} seconds, then retry this page.` };
  }
  if (isAccessPolicyRefusal(message) && message.includes("'s robots.txt could not be read (")) return { ...ROBOTS_UNAVAILABLE_DETAILS };
  if (isAccessPolicyRefusal(message)) return { retryable: false, fix: "Choose a different URL or source; this site does not permit automated access." };
  const field = /^'([a-z][a-z0-9_]{0,39})' must be /i.exec(message)?.[1];
  // Do not copy arbitrary executor text into advice: it may contain source
  // URLs, fetched HTML or internal diagnostics. Explicit helpers carry exact fixes.
  return { retryable: false, ...(field ? { field } : {}), fix: field
    ? `Send '${field}' in the format specified by the tool's input_schema at GET /v1/capabilities/:slug.`
    : "Use the tool's input_schema at GET /v1/capabilities/:slug to narrow the request or supply an unambiguous identifier." };
}
