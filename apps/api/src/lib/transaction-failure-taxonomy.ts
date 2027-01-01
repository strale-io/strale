/**
 * Transaction-failure taxonomy — autonomy ladder L1 (Readiness P3,
 * DEC-20260812-A).
 *
 * Classifies a failed CUSTOMER TRANSACTION's error text so the quality floor
 * (and the platform-doctor report) can decompose failure rates into named
 * causes — and, critically, so failures CAUSED BY THE CALLER never count
 * against a capability's completion rate.
 *
 * Distinct from lib/failure-classifier.ts (TEST-result verdicts) AND from
 * circuit-breaker.ts's user-input list. Review H-2 (2026-08-12) proved the
 * breaker list cannot be reused wholesale here: it answers "should this trip
 * the breaker?" and deliberately includes target-site 5xx ("URL returned
 * HTTP 5", "The target site (host) returned a server error") — correct for breakers (the TARGET
 * site's outage isn't the capability's fault either), but fatal for the
 * floor: counting a month-long upstream outage as caller fault would report
 * 100% completion while every customer call fails. This module carries its
 * own curated caller-attributable list; upstream/timeout checks run BEFORE
 * the generic caller patterns.
 *
 * Pure string classification, no imports beyond the access-policy marker
 * predicate and the refusal authority.
 * Ordering matters and is pinned by tests both directions.
 */
import { isSettingFailureText } from "./settings-error-text.js";
import { isAccessPolicyRefusal, SITE_BLOCK_MARKER } from "./tos-blocklist.js";
import {
  CALLER_FIELD_REFUSAL_SOURCE,
  isRefusalMessage,
} from "./capability-refusal.js";

export type TransactionFailureClass =
  | "caller_input"   // bad/missing input, wrong identifier, unresolvable name
  | "target_blocked" // the TARGET SITE stopped us: its HTTP 401/403/407/429, a challenge page,
                     // robots.txt (SITE_BLOCK_MARKER; DEC-20261023-A). A site's answer, not a defect
  | "policy_blocked" // OUR OWN rule stopped the call: the ToS blocklist (TOS_REFUSAL_MARKER).
                     // A policy answer, not a defect
  | "config"         // missing key/credential/env on our side
  | "timeout"        // execution or upstream deadline exceeded
  | "upstream"       // vendor/upstream failure: 5xx, quota, unavailability
  | "own_account"    // OUR Anthropic account state (empty credit, refused key). Ours, but not
                     // the capability's fault: must not count against it
  | "internal"       // POSITIVELY identified as our own defect
  | "unclassified";  // no rule claimed it — an evidence shortfall, not a verdict

/** Classes that must NOT count against a capability's completion rate. */
export const CALLER_ATTRIBUTABLE: ReadonlySet<TransactionFailureClass> = new Set([
  "caller_input",
  "target_blocked",
  "policy_blocked",
]);

/**
 * The default is "unclassified", not "ours" — LESSONS.md F1 step 4.
 *
 * Six times between 2026-08-12 and 2026-08-22 this module's fallback scored a
 * failure as a capability defect on evidence that never said so: a correct
 * refusal, an environment, the caller's own input, our own harness's
 * bookkeeping. Each incident was repaired by adding one more string to the
 * caller-attributable list. The family reached seven incidents anyway, because
 * every repair widened *coverage* while the *default direction* stayed "ours" —
 * so each newly observed error string starts life misclassified and stays that
 * way until it costs something visible.
 *
 * Measured before changing it (`scripts/f1-failure-attribution.ts`, 90-day
 * window, 541 distinct strings over 280,945 calls): 47,582 calls landed in
 * `internal`, and rules that claim a string only on positive evidence it is NOT
 * a statement about our code account for **82.0% of them — a lower bound on
 * misattribution, not an estimate**. 29.2% is a bare `fetch failed` transport
 * error; 32.4% is caller input; 15.4% is a named third party; 5.1% is our own
 * guards refusing correctly.
 *
 * So `internal` is now reachable only through `INTERNAL_RE`, which matches our
 * own diagnostic signatures. Everything unclaimed becomes `unclassified`, which
 * behaves like the caller-attributable classes for scoring — it leaves the
 * denominator — but is deliberately a *different* class, because the two say
 * opposite things to an operator: "this was not the capability's fault" versus
 * "nothing here tells me whose fault this was". Consumers must surface the
 * second as a shortfall rather than silently discarding it; dropping it without
 * a trace would replace a false accusation with a blind spot.
 *
 * What this does NOT change: billing. Both branches of
 * `classifyExecutionOutcome` that a reclassified string can reach already set
 * `billable: false`, so no customer is charged differently. Verified as F1
 * step 3's falsification attempt before the change was written.
 */
export const UNATTRIBUTED: ReadonlySet<TransactionFailureClass> = new Set<
  TransactionFailureClass
>(["unclassified", "own_account"]);

/**
 * The single authority on "does this failure count against the capability".
 *
 * Exists so the quality floor, the fact writer and any future consumer cannot
 * answer it differently. Before this, each site spelled out
 * `!CALLER_ATTRIBUTABLE.has(...)`, which silently acquires the wrong answer the
 * moment a new non-attributing class is added — exactly what `unclassified` is.
 */
export function countsAgainstCapability(cls: TransactionFailureClass): boolean {
  return !CALLER_ATTRIBUTABLE.has(cls) && !UNATTRIBUTED.has(cls);
}

// ENV-var-shaped names (OPENREGISTER_API_KEY, COURTLISTENER_API_TOKEN,
// BROWSERLESS_URL…) — tight on purpose: env-key errors also contain the
// generic "is required", so config MUST be checked before caller patterns
// with a shape only our env errors have. Case-sensitive env-var shape,
// case-insensitive phrasings.
/**
 * The test harness's own fixture-staleness marker, emitted by
 * `test-runner.recordStaleFixture` when a fixture baseline predates its
 * suite's last edit and the suite costs money to re-run.
 *
 * Classified `config` — harness state on our side — so it joins
 * `ENVIRONMENTAL_FAILURE_CLASSES` and leaves the correctness denominator.
 * The result is deliberately recorded `passed: false` (we have no evidence
 * the capability works), but "no evidence" must never be scored as "evidence
 * of a defect": the message itself ends "Not evidence about the capability."
 *
 * Before 2026-08-19 this fell through to `internal` — "OUR bug until proven
 * otherwise" — which counted it against the capability's completion rate and
 * fired false `regression_detected` alerts. `eu-regulation-search` was
 * reported as regressing from 100% three times on 2026-08-18 while answering
 * correctly; the taxonomy is the reason. Matched on our own literal prefix,
 * so no third-party text can reach it.
 */
const FIXTURE_STALE_RE = /^fixture_refresh_required:/;

const CONFIG_ENV_RE = /\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)*_(?:KEY|TOKEN|SECRET|GUID|URL|PASSWORD)\b/;
// The Anthropic SDK's own error text (`400 {"type":"error",...}`) is our account's
// state, not the caller's: an empty credit balance or a refused key is ours to fix
// (failed-calls review 2026-12-21: translate and web-extract, 11 of 11 failed).
//
// The provider words "no money left" in several ways (platform.claude.com,
// "Errors" and "Rate limits", read 2026-12-24): an empty balance or a spend
// limit we set is a 400 `invalid_request_error`, a billing stop a 402
// `billing_error`, and the monthly cap a 429 with the error code
// `enforced_spend_limit_reached`. Each counts only as the provider's own answer:
// the whole error text, after a bundle's step slug at most, must open as the
// SDK writes it. The deciding field may stand anywhere in `error`: the fields
// before it are stepped over whole, strings included, so the same words from
// another vendor, or repeated inside any message, are not our account.
const JSON_STRING = String.raw`"[^"\\]*(?:\\.[^"\\]*)*"`;
const JSON_FIELDS_BEFORE =
  String.raw`(?:"[a-z0-9_]+":\s*(?:null|true|false|-?[\d.]+|${JSON_STRING}|[{[](?:[^{}[\]"]|${JSON_STRING})*[}\]])\s*,\s*)*`;
const AI_OUT_OF_MONEY_SOURCE = [
  String.raw`^(?:[a-z0-9-]+: )?(?:\d{3} )?\{\s*"type":\s*"error",\s*"error":\s*\{\s*${JSON_FIELDS_BEFORE}(?:`,
  String.raw`"type":\s*"billing_error"`,
  String.raw`|"message":\s*"(?:your credit balance is too low|you have reached your (?:specified )?(?:workspace )?api usage limits)`,
  String.raw`|"details":\s*\{\s*${JSON_FIELDS_BEFORE}"error_code":\s*"enforced_spend_limit_reached"`,
  String.raw`)|^your credit balance is too low to access the anthropic api`,
].join("");
/** Part of `OWN_AI_ACCOUNT_RE` below, and what raises the credit alert (anthropic-client.ts). */
export const AI_OUT_OF_MONEY_RE = new RegExp(AI_OUT_OF_MONEY_SOURCE, "i");
const OWN_AI_ACCOUNT_SOURCE =
  `invalid x-api-key|"type":\\s*"(?:authentication|permission)_error"|${AI_OUT_OF_MONEY_SOURCE}`;
/**
 * Our own account state at the model vendor (no money left, refused key; the
 * "invalid x-api-key" wording is the SDK's, whoever sends it). Claimed by
 * `outcomeFromError` as fault "strale", not counted against the capability:
 * an empty balance must not trip the circuit breaker or quality floor of every
 * Claude-backed tool (same rule as the AI-spend pause).
 */
export const OWN_AI_ACCOUNT_RE = new RegExp(OWN_AI_ACCOUNT_SOURCE, "i");
const CONFIG_PHRASE_RE = /not configured|rejected the (?:api )?(?:key|token)|missing credential/i;

/**
 * Our own failures, claimed BEFORE the caller patterns, because they quote raw
 * third-party text that can contain literally any phrase. An LLM-truncation
 * error carrying a `Raw:` payload that happens to contain "not found" would
 * otherwise be excused as the caller's fault — the classifier would be reading
 * the model's prose, not our diagnosis. Matching our own signature first makes
 * that impossible.
 *
 * Deliberately NOT extended to cover screenshot-url's
 * `"waitForSelector" is not allowed` (Browserless rejecting a parameter we
 * send, and currently landing in `timeout` because the rejection JSON embeds a
 * `context` block containing that word). Both classes count against the
 * capability, so the misfiling costs the floor nothing and only mislabels a
 * report — and encoding one specific bug's string into a money-path classifier
 * to fix a label is a worse trade than fixing the bug. Tracked separately.
 */
/**
 * Our own code breaking, positively identified.
 *
 * Two groups. The first is the original: parse failures on a payload we were
 * reading, plus `failed to extract` - the house phrasing every capability's
 * `parseFailureError` uses when an LLM extraction produced nothing usable.
 * That one is claimed here for the same reason as the rest of its group: the
 * message frequently carries a `Raw:` payload of third-party text, so it has
 * to be claimed by our own signature before any pattern reads the vendor's
 * prose. The second group was added with LESSONS.md F1 step 4, and is the
 * reason that change is safe to make.
 *
 * Once `internal` stops being the fallback, it is reachable ONLY through this
 * expression - so anything this expression does not recognise stops counting
 * against the capability. Left as it was, a thrown `TypeError` would have
 * become `unclassified` and the floor would have lost sight of the single
 * largest class of genuine defect: our own code crashing. That trades F1's
 * false accusations for a real blindness, which is not the deal.
 *
 * The runtime shapes are V8 error names and V8 message text. A vendor payload
 * could in principle quote one back at us; if a third party is returning us a
 * JavaScript stack trace then something is broken on this side of the call
 * regardless, so the misfiling direction is the conservative one.
 *
 * Deliberately NOT included: a bare `internal`, which appears in plenty of
 * third-party prose - "internal server error" is upstream's, and UPSTREAM_RE
 * already claims it - and `Error:` alone, which prefixes almost every error
 * string ever written.
 *
 * This vocabulary is now the thing to GROW, and it grows from measurement
 * rather than from guessing: `scripts/f1-failure-attribution.ts` re-runs the
 * full 90-day census read-only, so the `unclassified` bucket can be read back
 * and any recurring shape in it that is genuinely ours added here with its
 * observed call count attached.
 */
const INTERNAL_RE =
  /\bin JSON at position\b|\bunterminated string\b|response parse failed|failed to parse\b|failed to extract\b|\b(?:TypeError|ReferenceError|RangeError|SyntaxError):|cannot read propert(?:y|ies) of (?:undefined|null)|is not a function\b|is not iterable\b|assertion failed/i;

const TIMEOUT_RE = /timed? ?out|timeout|deadline|aborted due to timeout|operation was aborted/i;

// The caller's own page answered a plain client error, or its host does not
// resolve (the second wording is what lib/sanitize.ts makes of the first, and
// what the x402 rail stores): a bad address. 401/403/407/408/429 are excluded: those are a site
// refusing or limiting us, not a bad address.
const TARGET_ADDRESS_RE = /URL returned HTTP 4(?!01|03|07|08|29)\d\d, a client error status|URL did not answer(?: \(ENOTFOUND\)|, its host name does not resolve)/i;

// dns-lookup: the resolver works and the queried domain's own nameservers do
// not (capabilities/lib/bounded-dns.ts). Its text carries "Upstream
// unavailable" and ETIMEOUT, so it is claimed before the timeout rule.
const TARGET_NAMESERVERS_RE = /the domain's own nameservers gave no answer/i;

// Upstream/vendor failure. Checked BEFORE the caller-input patterns so
// target-site 5xx phrasings ("URL returned HTTP 503", "registry returned a
// server error (HTTP 503)") land here, not in caller_input (review H-2).
const UPSTREAM_RE = /HTTP 5\d\d|overloaded_error|API error 5\d\d|upstream|unavailable|rate.?limit(?:ed)?|too many requests|\b429\b|quota|service.*(?:down|error)|returned a server error|ECONNRESET|ECONNREFUSED|ENOTFOUND|socket hang up|connection (reset|refused)|anti-bot challenge/i;

// Curated caller-attributable patterns. Route-level validation phrasings plus
// the subset of the circuit-breaker's user-input list that is genuinely the
// caller's doing. Deliberately ABSENT (they classify upstream above):
// "URL returned HTTP 5", "The target site (host) returned a server error",
// "could not be loaded".
const CALLER_INPUT_RE = new RegExp(
  [
    "missing required (?:input )?fields?",
    "provide one of:",
    "looks like you (?:passed|placed)",
    "is required",
    "invalid input",
    "must provide",
    "no dns records found",
    "domain may not exist",
    "url returned http 4",           // 4xx from the caller's own target URL
    "this site exists but blocks",
    "blocks automated access",
    "not found",
    "this url returns json",
    "this url points to a pdf",
    "this url points to an image",
    "could not repair json",

    // ── Added 2026-08-16 after a census of every distinct external failure
    // string in 90 days (188 strings, 491 calls). The list above encoded the
    // *intent* — the type says caller_input covers "bad/missing input, wrong
    // identifier, unresolvable name" — but only implemented the phrasings that
    // happened to be written when it was authored. 106 distinct strings were
    // landing in `internal` ("OUR bug until proven otherwise"), and because
    // QUALITY_FLOOR_ENFORCE is armed, that delisted capabilities for refusing
    // correctly. `us-company-data` was quarantined at "64% completion on 11
    // calls": 7 successes, 1 genuine SEC 500, and the rest caller input.
    //
    // The line drawn here, and it is the one to keep applying: a failure is
    // the caller's when the capability DID its job and the answer is "your
    // input is malformed" or "your input matches nothing". It is ours whenever
    // we could not complete the operation, whatever the cause. Every pattern
    // below is anchored to a string this census actually observed.

    // Malformed input. "Invalid URL format.", "Invalid IP address format.",
    // "Invalid JWT format.", "Invalid ABN format:", "Invalid label …".
    //
    // The subject is ENUMERATED rather than matched as `invalid \w+ format`,
    // and the match is anchored to the start of the message. The general form
    // also claims "Invalid response format" — a vendor payload we could not
    // read, which is ours. We know which inputs we validate; guessing from
    // shape buys nothing and costs the floor its sight.
    "^invalid (?:url|uri|ip address|ip|jwt|abn|vat|iban|email|domain|date|label|value|parameter|identifier|json)\\b",
    // "'from' and 'to' must be valid 3-letter ISO 4217 currency codes.",
    // "'purpose' must be 'work', 'study', or 'visit'."
    //
    // Anchored to a message that OPENS with a quoted field name, which is the
    // house style for caller-facing validation. A bare "must be " was tried
    // first and is far too broad — it excused "Response validation failed:
    // output must be an object", "Internal assertion failed: result must be
    // non-null" and "Config value must be set before use", every one of which
    // is our own defect. Found by probing the patterns against invented
    // internal-error shapes rather than only against the strings they were
    // written from; the tests did not catch it.
    CALLER_FIELD_REFUSAL_SOURCE,
    // NOT matched: "CSV must have at least a header row and one data row."
    // (schema-infer, 5 calls). There is no shape separating it from "Result
    // must have at least one row", which would be ours, so it stays counted.
    // If that refusal should be excused, the message needs to lead with its
    // quoted field the way the rest of the house style does — a cheaper fix
    // there than a looser rule here.
    // "Provide 'url' (e.g. …) or 'domain' (e.g. …) to detect the technology
    // stack." — a required-field message that never says "is required".
    "^provide ['\"]",
    // "Could not parse spec as JSON or YAML. Please provide valid OpenAPI spec."
    "as json or yaml",

    // Refusals: we looked, and the caller's identifier matches nothing. These
    // are the capability working, not failing — the same rule the circuit
    // breaker already applies. "No Estonian company found matching …",
    // "No Swiss company found for …", "No US company found matching …".
    "found (?:matching|for) ",
    // Scope refusals: the caller asked for something outside declared
    // coverage. "Country 'ZM' is not supported.", "Tax data not available for
    // 'ZM'.", '"us" is not supported — no licensed price source exists for it
    // yet.'
    //
    // A QUOTED SUBJECT is required, because that subject is the caller's
    // value. Bare `is not supported` also claims "Digest method is not
    // supported" and bare `not available (?:for|via)` also claims "Service is
    // temporarily not available via API" — an implementation regression and an
    // outage respectively, both of which must keep counting. Cost of the
    // stricter rule: charity-lookup-uk's "Name search is not available via
    // free APIs." (1 call) is no longer excused. Accepted — on this path,
    // over-counting is recoverable and under-counting is blindness.
    "['\"][^'\"]{1,40}['\"] is not supported",
    "not available (?:for|via) ['\"]",
    // "Unknown model 'claude-sonnet-4-5'. Supported: …",
    // "Cannot convert from 'usd' to 'eur'."
    "unknown (?:model|chain|country|currency|format|type)",
    "cannot convert from",

    // The caller's own resource is missing or blocked. 403 and 404 ONLY, and
    // only in a phrasing that names a fetch — a bare vendor 400 is frequently
    // a request WE malformed, and a 5xx is upstream (review H-2). Consistent
    // with "url returned http 4" and "blocks automated access" above, which
    // already treat the caller's target site as the caller's problem.
    // "Could not fetch X (HTTP 403)", "HTTP 404 fetching sitemap from X",
    // "Failed to fetch PDF: HTTP 404", "HTTP 403 from X".
    // The tell has to be that the fetched thing is the CALLER's, not merely
    // that a fetch 40x'd. A generic "(could not|failed to) fetch … HTTP 40[34]"
    // was tried first and excused "Could not fetch internal config (HTTP 404)"
    // and "Failed to fetch model list: HTTP 403" — our own outbound calls,
    // which is exactly how a systematically broken capability would look.
    //
    // "Could not fetch example.com (HTTP 403). Check the URL is correct and
    // publicly accessible." — the second sentence is the house phrasing for
    // "this was your address", and is unambiguous on its own.
    "check the url is correct",
    // "HTTP 404 fetching sitemap from …" — names the thing fetched.
    "http 40[34] fetching ",
    // "HTTP 403 from …", "HTTP 404 from …". The subject must look like a host
    // or a redacted service marker: "HTTP 403 from Companies House API" is a
    // vendor WE chose, and a credential expiring there would otherwise excuse
    // every call the capability makes.
    "http 40[34] from (?:https?://|\\[service\\]|[a-z0-9-]+\\.[a-z]{2,})",
    // "Failed to fetch invoice from URL: HTTP 404"
    "fetch \\w+ from url",
    // "Could not access repo X. It may be private."
    "may be private",
    // "Could not access website at X Verify the domain is correct."
    "verify the domain is correct",
    // Our SSRF guard refusing a caller-supplied address. The guard working is
    // the opposite of a defect, and counting it as one is the clearest case of
    // the rule this whole block exists to enforce.
    "targets a restricted address",

    // ── Added 2026-08-22. The caller's target page loaded and carried nothing
    // to work with. This is the "your input matches nothing" branch of the
    // rule above, applied to page CONTENT rather than to an identifier: the
    // fetch succeeded, the capability inspected what came back, and the
    // truthful answer is that the URL has no extractable text. That is the
    // capability working, in the same sense as "No US company found matching
    // …" — which this list already excuses.
    //
    // Both patterns are our own diagnostic phrasings, not third-party text, so
    // no vendor payload can reach them. Deliberately NOT generalised to
    // "could not be loaded (HTTP 4xx)", which is a different claim — there the
    // operation did not complete, and by this module's own rule it keeps
    // counting.
    //
    // Cost of leaving this out, measured: `url-to-markdown` — one of the 11
    // no-signup free-tier capabilities — was quarantined on 2026-08-22 at
    // "67% completion on 15 eligible calls/30d". Its five counted failures
    // were this refusal once, two target-site HTTP 400s and two target-site
    // HTTP 429s. Not one was a defect, and the quarantine took a front-door
    // capability off the catalogue.
    //
    // "This page returned almost no readable text (0 words). It may require
    // JavaScript to render its content, or the URL may point to a login page."
    //
    // Deliberately NOT extended to `structured-scrape`'s "Page at [service]
    // returned too little content." A prior review pinned that one as ours
    // and it is right to: it makes no claim about what was inspected, so it
    // reads equally as our fetch having under-read the page. The string below
    // reports a measured word count and names the two conditions that produce
    // it — it is a diagnosis of the target, not a shrug.
    "returned almost no readable text",

    // Registry name-search refusals used to be spread into this regex as
    // trimmed pattern SOURCES — a third matching implementation over the same
    // array, unanchored and case-insensitive where `isRefusalMessage` is
    // anchored and case-sensitive (#436). They are now claimed by that one
    // authority, called at this rule's precedence in classifyTransactionFailure
    // below, so there is nothing left here to drift from it.
  ].join("|"),
  "i",
);

export function classifyTransactionFailure(error: string | null | undefined): TransactionFailureClass {
  const msg = (error ?? "").trim();
  // No error text at all. This used to return `internal` — a failed call with
  // no message became evidence of our defect purely because nothing else
  // matched. It is the emptiest possible input and the clearest case for the
  // shortfall class.
  if (!msg) return "unclassified";
  // Both markers are refusals and neither counts against the capability; they
  // are told apart only so a report can say whose rule stopped the call. The
  // site marker wins when both appear (a blocklisted host that also blocked us).
  if (isAccessPolicyRefusal(msg)) return msg.includes(SITE_BLOCK_MARKER) ? "target_blocked" : "policy_blocked";
  // Our own harness marker, claimed before every other pattern: the message
  // embeds suite metadata and timestamps that must never be pattern-matched
  // as though they were a capability's error text.
  if (FIXTURE_STALE_RE.test(msg)) return "config";
  if (OWN_AI_ACCOUNT_RE.test(msg)) return "own_account";
  if (CONFIG_ENV_RE.test(msg) || CONFIG_PHRASE_RE.test(msg) || isSettingFailureText(msg)) return "config";
  // Before timeout/upstream/caller: these messages quote raw third-party text
  // that can contain any phrase, so they must be claimed by their own
  // signature rather than matched on their payload.
  if (INTERNAL_RE.test(msg)) return "internal";
  if (TARGET_NAMESERVERS_RE.test(msg)) return "caller_input";
  if (TIMEOUT_RE.test(msg)) return "timeout";
  // The caller's own page answered with a client error (404, 410, 400, ...) or its
  // host name does not resolve: the address is the caller's, though the wording
  // carries "Upstream unavailable" (targetUnavailable). A 408 or 429 is not
  // matched: the site timing out or limiting us is not a bad address.
  if (TARGET_ADDRESS_RE.test(msg)) return "caller_input";
  if (UPSTREAM_RE.test(msg)) return "upstream";
  // Same precedence the spread patterns had — after the fault signatures
  // that quote raw third-party text, before the unclassified default.
  if (CALLER_INPUT_RE.test(msg) || isRefusalMessage(msg)) return "caller_input";
  // The default. NOT `internal` — see UNATTRIBUTED above. Reaching this line
  // means no rule in this module recognised the string, which is a statement
  // about this module, not about the capability.
  return "unclassified";
}
