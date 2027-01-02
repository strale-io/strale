/**
 * Failure Classification Engine — Adaptive Test Intelligence
 *
 * Classifies every failed test result into one of 7 verdicts so that:
 *   - SQS excludes noise (infra/transient/stale) and counts real signal
 *   - Health sweeps can promote transient → degraded over time
 *   - Dashboards show actionable failure breakdowns
 *
 * Classification precedence (checked in order):
 *   1. test_infrastructure — missing env vars, quota, geo-restriction
 *   2. upstream_transient  — external service temporarily unavailable, any 5xx
 *   3. upstream_changed / test_design — execution OK but validation failed
 *   4. capability_bug      — internal code errors
 *   5. stale_input          — expired dates/years in test input
 *   6. unknown              — none of the above matched
 */

import { isPaidCallBlockedMessage } from "./paid-call-guard.js";

// ─── Types ──────────────────────────────────────────────────────────────────

export type FailureClassification =
  | "upstream_transient"
  | "upstream_degraded"
  | "upstream_changed"
  | "test_infrastructure"
  | "test_design"
  | "capability_bug"
  | "stale_input"
  | "unknown";

export interface ClassificationResult {
  verdict: FailureClassification;
  confidence: "high" | "medium" | "low";
  reason: string;
}

// ─── Pattern sets ───────────────────────────────────────────────────────────

const INFRA_ENV_PATTERNS = [
  /COMPANIES_HOUSE_API_KEY/i,
  /SERPER_API_KEY/i,
  /ANTHROPIC_API_KEY/i,
  /AVIATIONSTACK_API_KEY/i,
  /ADZUNA_APP_ID/i,
  /DILISENSE_API_KEY/i,
  /BROWSERLESS_URL/i,
  /missing.*api.*key/i,
  /no api key/i,
  /env.*not.*set/i,
  /api.?key.*required/i,
  /api.?key.*not.*configured/i,
  /subscription.?required/i,
  /HTTP 401.*api key/i,                   // API rejecting due to missing key
  /HTTP 401.*unauthorized.*key/i,
  /is required for/i,                      // "SERPER_API_KEY is required for..."
];

/**
 * "status: expected 'active', got 'timeout'": the tool answered, whatever the
 * value reads like. The patterns in this file read a message as text, so they
 * can take an answer with "billing" in it for a fault of ours.
 */
export const ANSWERED = /^[\w.[\]-]+: expected [\s\S]*\bgot /;

const INFRA_QUOTA_PATTERNS = [
  /quota.?exceeded/i,
  /billing/i,
  /subscription required/i,
  /account.*limit/i,
];

const INFRA_GEO_PATTERNS = [
  /geo.?restrict/i,
  /not available in your region/i,
  /ECB.*restrict/i,
];

// Phase-4 tail fix (2026-08-17): scheduler-side budget exhaustion
// (guarded-executor.ts's BudgetExhaustedError, e.g. "Capability
// 'danish-company-data' has exhausted its daily test budget (free_quota,
// quota_cap=2). Customer traffic is unaffected; Strale's own test/CI usage
// must wait for the next window.") was falling through every pattern set to
// `unknown` — it isn't a missing key, a quota/billing message, or a
// geo-restriction; it's the platform's OWN scheduler declining to run the
// test because the capability's daily test-budget counter is spent. That's
// test infrastructure, not a capability signal, so it belongs in the same
// bucket as the other INFRA_* patterns above.
// Phase-4 tail fix (2026-08-17 review, LOW-7): anchored on the FULL real
// message shape ("has exhausted its <window> test budget (<...>). Customer
// traffic is unaffected") rather than the bare "has exhausted its .* test
// budget" substring. The looser form risked matching any future message
// that happened to contain that phrase without actually being a
// BudgetExhaustedError (e.g. a capability echoing vendor-quota language in
// an unrelated error) and misclassifying a real upstream/capability signal
// as test_infrastructure.
const INFRA_BUDGET_PATTERNS = [
  /has exhausted its .+ test budget \(.+\)\.\s*Customer traffic is\s*unaffected/i,
];

// Browserless billing/quota (our infrastructure) — NOT target site failures.
// Browserless 500 and navigation timeouts go to upstream_transient below.
const INFRA_BROWSERLESS_PATTERNS = [
  /Browserless.*HTTP 401/i,        // quota exhausted ("units usage limit")
  /Browserless.*HTTP 403/i,        // auth/billing issue
  /units.*usage.*limit/i,          // "You've reached the units usage limit"
  /upgrade to a paid plan/i,       // Browserless free-plan messaging
];

const UPSTREAM_TRANSIENT_PATTERNS = [
  /HTTP 429/i,
  /HTTP 502/i,
  /HTTP 503/i,
  /HTTP 504/i,
  /Too Many Requests/i,
  /rate limit/i,
  /service unavailable/i,
  /temporarily unavailable/i,
  /ECONNRESET/i,
  /ECONNREFUSED/i,
  /ETIMEDOUT/i,
  /ENOTFOUND/i,
  /timeout/i,
  /fetch failed/i,
  /socket hang up/i,
  /connection (reset|refused)/i,
  /network error/i,
  /aborted/i,
  /UNABLE_TO_GET_ISSUER_CERT/i,
  /Connection error/i,             // generic connection failure to external service
  /VIES error: MS_MAX_CONCURRENT/i, // EU VAT validation service rate limit
  /VIES error: MS_UNAVAILABLE/i,   // VIES member state server down
  /VIES error: SERVER_BUSY/i,      // VIES server overloaded
  /VIES error: GLOBAL_MAX_CONCURRENT/i, // VIES overall rate limit
  // Browserless forwarding target-site failures (not Browserless billing):
  /Browserless.*HTTP 5\d\d/i,      // target site loading failure (Browserless wraps it)
  /Browserless.*error/i,           // generic Browserless error (usually target site)
  /Navigation timeout/i,           // target site too slow to respond
  /ERR_CERT/i,                     // target site SSL certificate issue
  /ERR_NAME_NOT_RESOLVED/i,        // target site DNS failure
  /net::ERR_/i,                    // any Chromium network error from target site
  // keyword-rank-check refusing to report a ranking because Google's `/goto`
  // redirect left a result position opaque and Serper's `/resolve` could not
  // open it (2026-10-30). The capability is working exactly as designed: it
  // declines rather than report a possibly-wrong rank. Without this pattern
  // the message falls through to `unknown`, and a correct refusal becomes a
  // quality signal against the tool — the F1/refusal failure family. The
  // condition is upstream and genuinely transient: the next search gets a
  // fresh set of links.
  /opaque redirect links for result position/i,
];

// The upstream answered with a server error. A plain "HTTP 500" used to match
// nothing above and fall through to `stale_input` whenever the test input held
// a past date, or to `unknown` (uk-gazette-notice-search, 2026-12).
const HTTP_5XX = /\bHTTP(?:\/\d(?:\.\d)?)?[ :]*5\d\d\b/i; // "HTTP 500", "HTTP/1.1 500", "HTTP 522"
// What may follow a bare 5xx number. "error: 512 tokens maximum" is a limit,
// not a status, so a number followed by any other word does not count.
const AFTER_STATUS = String.raw`(?=\s*(?:[.,:;)(]|$|(?:from|for|on|while|when|internal|server|bad)\b))`;
const UPSTREAM_SERVER_ERROR_PATTERNS = [
  HTTP_5XX,
  new RegExp(String.raw`\b(?:status|error)(?: code)?[ :=(]*5\d\d\b` + AFTER_STATUS, "i"), // "status 500", "error 500: ..."
  new RegExp(String.raw`\b(?:returned|responded with|answered) 5\d\d\b` + AFTER_STATUS, "i"), // never "returned 500 rows"
  /\binternal server error\b/i,
  /\bbad gateway\b/i,
  /\bgateway time-?out\b/i,
  /\b5\d\d server error\b/i,
  /\b(?:returned|reported|sent|(?:responded|replied|answered) with) a server error\b/i,
  // UpstreamUnavailableError messages (lib/upstream-result.ts) that report an
  // outage without a status. The prefix alone is not enough: the same class
  // carries an answer that no longer parses or changed shape (possibly for
  // good) and Strale's own spent call budget. Those stay `unknown`, which
  // raises an alert.
  /\bUpstream unavailable:.*(?:the resolver gave no answer|internal error \(JSON-RPC|did not answer(?: \([^)]*\))?; retry later)/i,
];

// The upstream's own words blame the request, so a 5xx is not proof of an
// outage: some APIs answer a request they cannot read with a 500.
const REQUEST_BLAMED_PATTERNS = [
  /\bmalformed\b/i,
  /\b(?:bad|invalid|unknown|unrecogni[sz]ed|unsupported|missing) (?:request|quer(?:y|ies)|parameters?|arguments?|inputs?|fields?)\b/i,
  /\b(?:field|parameter|argument)s?\b.{0,60}\b(?:unknown|unrecogni[sz]ed|unsupported|invalid|missing|required)\b/i,
];

/**
 * Whether a thrown error's message says an upstream server failed (5xx or its
 * wording). Pass only the message of a call that threw. Evidence after a code
 * error's own text does not count, so a TypeError of ours that mentions a
 * "server error" stays ours, while "HTTP 500: TypeError ..." is the upstream's
 * crash.
 */
export function isUpstreamServerError(reason: string): boolean {
  if (matchesAny(reason, REQUEST_BLAMED_PATTERNS)) return false;
  const codeErrorAt = Math.min(...CAPABILITY_BUG_PATTERNS.map((p) => reason.search(p)).filter((i) => i >= 0), reason.length);
  return matchesAny(reason.slice(0, codeErrorAt), UPSTREAM_SERVER_ERROR_PATTERNS);
}

/** The message is about an upstream's answer, so the test's dates are not the cause. */
function namesUpstreamAnswer(reason: string): boolean {
  return HTTP_5XX.test(reason) || /\bUpstream unavailable:/i.test(reason);
}

const CAPABILITY_BUG_PATTERNS = [
  /No executor registered/i,
  /TypeError/i,
  /ReferenceError/i,
  /Cannot read properties/i,
  /is not a function/i,
  /unexpected token/i,
  /SyntaxError/i,
  /RangeError/i,
  /Maximum call stack/i,
  /JSON\.parse/i,                  // JSON parse failures (LLM response extraction)
  /Unexpected end of JSON/i,
  /Invalid JSON/i,
];

// Executor-thrown input validation errors — test sent bad input, executor correctly rejected it.
// These are test_design issues (the negative/edge_case test worked as intended).
const INPUT_REJECTION_PATTERNS = [
  /Missing required input field/i,
  /Missing required field/i,
  /required.*field/i,
  /invalid input/i,
  /must provide/i,
  /is required/i,
  /expected.*string.*got/i,
  /expected.*number.*got/i,
];

// Phase-4 tail fix (2026-08-17): executor-thrown COMPLIANCE refusals — the
// executor deliberately declines an input shape because no compliant data
// path exists for it (e.g. polish-company-data.ts:150-157 refusing
// name-based search: "Polish company name search is unavailable: the only
// compliant data path is the KRS API by registration number. ..."). This is
// the same test_design class as INPUT_REJECTION_PATTERNS above — the test
// sent an unsupported input and the executor correctly refused it — but the
// phrasing doesn't contain "required"/"invalid input"/"must provide", so it
// needs its own pattern set. Not a capability bug and not an upstream
// failure: a correct refusal per DEC-20261023-A (formerly DEC-20260428-A) must not trip breakers or
// count against quality signal (feedback_refusal_is_not_a_fault.md).
//
// Phase-4 tail fix (2026-08-17 review, LOW-7): anchored on the fuller real
// prefix ("<X> search is unavailable: the only compliant data path is")
// instead of the bare substring "only compliant data path". The looser
// form would have matched an unrelated message like "only compliant data
// path returned HTTP 500" (a genuine upstream failure that happens to
// share that fragment) and misclassified it as a high-confidence
// test_design refusal instead of the real upstream_transient/
// capability_bug verdict.
const COMPLIANCE_REFUSAL_PATTERNS = [
  /search is unavailable: the only compliant data path is/i,
];

// Upstream returned empty/HTML instead of expected data — transient
const UPSTREAM_EMPTY_PATTERNS = [
  /Empty response/i,
  /No data returned/i,
  /No results found/i,
  /<!DOCTYPE/i,                   // HTML error page instead of JSON
  /<html/i,                       // HTML error page
  /Unexpected token.*</i,         // JSON.parse on HTML
  /unexpected.*<.*position 0/i,   // JSON.parse on HTML at position 0
];

// Markup evidence in a parse error: the body was an HTML page, not JSON.
const HTML_BODY_PATTERNS = [
  /<!DOCTYPE/i,
  /<html/i,
];

// Upstream API returned data but specific fields are wrong/missing
const VALIDATION_ASSERTION_PATTERNS = [
  /expected non-null/i,           // field was null when guaranteed
  /expected true, got false/i,    // boolean assertion failed
  /expected false, got true/i,
  /expected.*got/i,               // generic value mismatch
  /not_null.*failed/i,
];

const DATE_FIELD_PATTERNS = /year|date|from_date|to_date|check_date|expires|valid_until|expiry/i;

// ─── Classifier ─────────────────────────────────────────────────────────────

/**
 * Classify a test failure into one of 7 verdicts.
 *
 * @param failureReason  - The error/failure message string
 * @param executionSucceeded - True if the capability returned a result (no throw)
 * @param validationFailed   - True if the result was returned but checks didn't pass
 * @param testType           - The test type (schema_check, known_answer, etc.)
 * @param testInput          - The test input object (checked for stale dates)
 * @param previouslyPassed   - True if this test suite has passed before (from last_classification)
 * @param capabilityType     - The capability type (deterministic, stable_api, scraping, ai_assisted)
 */
export function classifyFailure(
  failureReason: string | null,
  executionSucceeded: boolean,
  validationFailed: boolean,
  testType: string,
  testInput: Record<string, unknown>,
  previouslyPassed = false,
  capabilityType?: string,
): ClassificationResult {
  const reason = failureReason ?? "";

  // ── 1. TEST_INFRASTRUCTURE ─────────────────────────────────────────────
  // Missing env vars, quota, geo-restriction, Browserless infra issues
  // The paid-call guard (lib/paid-call-guard.ts) stopped Strale's own test
  // before it spent money upstream: our infrastructure, not a capability signal.
  if (isPaidCallBlockedMessage(reason)) {
    return {
      verdict: "test_infrastructure",
      confidence: "high",
      reason: `Test stopped before a paid upstream call: ${truncate(reason, 120)}`,
    };
  }

  if (matchesAny(reason, INFRA_ENV_PATTERNS)) {
    return {
      verdict: "test_infrastructure",
      confidence: "high",
      reason: `Missing environment variable or API key: ${truncate(reason, 120)}`,
    };
  }

  if (matchesAny(reason, INFRA_QUOTA_PATTERNS)) {
    return {
      verdict: "test_infrastructure",
      confidence: "high",
      reason: `Quota or billing issue: ${truncate(reason, 120)}`,
    };
  }

  if (matchesAny(reason, INFRA_GEO_PATTERNS)) {
    return {
      verdict: "test_infrastructure",
      confidence: "high",
      reason: `Geo-restricted API: ${truncate(reason, 120)}`,
    };
  }

  if (matchesAny(reason, INFRA_BUDGET_PATTERNS)) {
    return {
      verdict: "test_infrastructure",
      confidence: "high",
      reason: `Scheduler skipped/failed due to exhausted test budget: ${truncate(reason, 120)}`,
    };
  }

  if (matchesAny(reason, INFRA_BROWSERLESS_PATTERNS)) {
    return {
      verdict: "test_infrastructure",
      confidence: "high",
      reason: `Browserless infrastructure issue: ${truncate(reason, 120)}`,
    };
  }

  // ── 2. UPSTREAM_TRANSIENT ──────────────────────────────────────────────
  // External service temporarily unavailable (timeouts, connection errors, 5xx)
  // The server-error wording counts only when the call threw: a tool whose
  // output merely contains "Internal Server Error" ran fine.
  if (
    matchesAny(reason, UPSTREAM_TRANSIENT_PATTERNS) ||
    (!executionSucceeded && isUpstreamServerError(reason))
  ) {
    return validateByCapabilityType({
      verdict: "upstream_transient",
      confidence: "high",
      reason: `External service issue: ${truncate(reason, 120)}`,
    }, capabilityType);
  }

  // ── 3. UPSTREAM_CHANGED / TEST_DESIGN ──────────────────────────────────
  // Execution succeeded but validation failed — either the API changed or test is wrong
  if (executionSucceeded && validationFailed) {
    if (previouslyPassed) {
      return validateByCapabilityType({
        verdict: "upstream_changed",
        confidence: "medium",
        reason: `Validation failed on previously-passing test: ${truncate(reason, 120)}`,
      }, capabilityType);
    }
    return {
      verdict: "test_design",
      confidence: "medium",
      reason: `Validation failed (test has never passed): ${truncate(reason, 120)}`,
    };
  }

  // ── 4. CAPABILITY_BUG ─────────────────────────────────────────────────
  // Internal code errors — highest signal, fully counts against SQS
  // A JSON.parse failure on a markup body is the upstream serving a web page
  // (maintenance, error page) where it promised JSON — step 6's verdict, which
  // `/unexpected token/i` here used to pre-empt, so step 6's HTML patterns
  // never fired. Requires markup evidence, so an LLM reply like "<thinking>"
  // still lands here.
  if (
    !executionSucceeded &&
    matchesAny(reason, CAPABILITY_BUG_PATTERNS) &&
    !matchesAny(reason, HTML_BODY_PATTERNS)
  ) {
    return {
      verdict: "capability_bug",
      confidence: "high",
      reason: `Internal code error: ${truncate(reason, 120)}`,
    };
  }

  // ── 5. INPUT REJECTION (test_design) ──────────────────────────────────
  // Executor correctly rejected invalid input — this is the test working as designed
  if (!executionSucceeded && matchesAny(reason, INPUT_REJECTION_PATTERNS)) {
    return {
      verdict: "test_design",
      confidence: "high",
      reason: `Executor rejected input (expected for negative/edge_case tests): ${truncate(reason, 120)}`,
    };
  }

  // ── 5b. COMPLIANCE REFUSAL (test_design) ───────────────────────────────
  // Executor correctly refused an input shape with no compliant data path
  // (e.g. polish-company-data refusing name-based search). Same class as
  // input rejection above: a correct refusal, not a fault.
  if (!executionSucceeded && matchesAny(reason, COMPLIANCE_REFUSAL_PATTERNS)) {
    return {
      verdict: "test_design",
      confidence: "high",
      reason: `Executor refused a non-compliant input shape (deliberate compliance refusal, not a bug): ${truncate(reason, 120)}`,
    };
  }

  // ── 6. UPSTREAM EMPTY/HTML (upstream_transient) ─────────────────────
  // Upstream returned empty body, HTML error page, or unparseable response
  if (matchesAny(reason, UPSTREAM_EMPTY_PATTERNS)) {
    return validateByCapabilityType({
      verdict: "upstream_transient",
      confidence: "medium",
      reason: `Upstream returned empty or invalid response: ${truncate(reason, 120)}`,
    }, capabilityType);
  }

  // ── 7. VALIDATION ASSERTION FAILURES (upstream_changed) ──────────────
  // Execution succeeded but a specific field check failed (value wrong, field missing)
  // If not caught by the executionSucceeded && validationFailed check above,
  // these are from error messages that include assertion details
  if (matchesAny(reason, VALIDATION_ASSERTION_PATTERNS)) {
    if (previouslyPassed) {
      return validateByCapabilityType({
        verdict: "upstream_changed",
        confidence: "medium",
        reason: `Field assertion failed (was previously passing): ${truncate(reason, 120)}`,
      }, capabilityType);
    }
    return {
      verdict: "test_design",
      confidence: "medium",
      reason: `Field assertion failed (test has never passed): ${truncate(reason, 120)}`,
    };
  }

  // ── 8. STALE_INPUT ─────────────────────────────────────────────────────
  // Input contains expired temporal data (past dates/years). Not when the
  // message is about the upstream's answer: `stale_input` raises no alert, so
  // a permanent format change would stay hidden.
  if (hasStaleInput(testInput) && !namesUpstreamAnswer(reason)) {
    return {
      verdict: "stale_input",
      confidence: "medium",
      reason: `Test input contains expired date/year: ${truncate(reason, 120)}`,
    };
  }

  // ── 9. QUOTA_EXCEEDED fallback ──────────────────────────────────────────
  // Catch quota patterns that don't match exact INFRA_QUOTA phrasing
  if (/QUOTA_EXCEEDED/i.test(reason) || /limit.*exceeded/i.test(reason)) {
    return {
      verdict: "test_infrastructure",
      confidence: "medium",
      reason: `API quota exceeded: ${truncate(reason, 120)}`,
    };
  }

  // ── 10. UNKNOWN ────────────────────────────────────────────────────────
  return validateByCapabilityType({
    verdict: "unknown",
    confidence: "low",
    reason: truncate(reason, 200) || "No failure reason provided",
  }, capabilityType);
}

/**
 * Post-classification validation: deterministic capabilities (zero external
 * dependencies) should never be classified as upstream failures. If pattern
 * matching produced an upstream verdict for a deterministic capability,
 * reclassify it — the failure is internal by definition.
 */
function validateByCapabilityType(
  result: ClassificationResult,
  capabilityType?: string,
): ClassificationResult {
  if (capabilityType !== "deterministic") return result;

  if (result.verdict === "upstream_transient" || result.verdict === "upstream_degraded") {
    return {
      verdict: "capability_bug",
      confidence: "medium",
      reason: `Reclassified: deterministic capability cannot have upstream failures. Original: ${result.reason}`,
    };
  }

  if (result.verdict === "upstream_changed") {
    return {
      verdict: "test_design",
      confidence: "medium",
      reason: `Reclassified: deterministic capability output is code-controlled. Original: ${result.reason}`,
    };
  }

  return result;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

function hasStaleInput(input: Record<string, unknown>): boolean {
  const currentYear = new Date().getFullYear();
  const today = new Date().toISOString().split("T")[0]; // YYYY-MM-DD

  for (const [key, value] of Object.entries(input)) {
    if (!DATE_FIELD_PATTERNS.test(key)) continue;

    if (typeof value === "number" && value >= 2000 && value < currentYear) {
      return true;
    }

    if (typeof value === "string") {
      // Check YYYY format
      if (/^\d{4}$/.test(value) && parseInt(value, 10) < currentYear) {
        return true;
      }
      // Check YYYY-MM-DD or ISO date format
      if (/^\d{4}-\d{2}/.test(value) && value < today) {
        return true;
      }
    }
  }

  return false;
}
