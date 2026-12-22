import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { remainingCallMs } from "../lib/call-cost.js";
import { assertPaidCallAllowed } from "../lib/paid-call-guard.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { COBALT_MONTHLY_CAP, reserveMonthlyVendorCall, type MonthlyCapReservation } from "../lib/vendor-monthly-cap.js";
import { registerCapability, type CapabilityInput } from "./index.js";

/**
 * US company registry lookup via Cobalt Intelligence (50-state Secretary
 * of State coverage).
 *
 * Vendor: Cobalt Intelligence (cobaltintelligence.com) — Tier-2 vendor-
 * mediated public records. Live SoS lookups, screenshot-grade primary-
 * source provenance. Founder confirmed clean redistribution rights
 * (DEC-20260430-A) and Swedish AB onboarding has no friction.
 *
 * Pricing: Cobalt charges USD 2.00 a lookup, pay as you go, month to month
 * (Cobalt's email of 2026-04-21). Strale sells the lookup at EUR 2.50 and
 * caps its own Cobalt spend at USD 50 a month, 25 lookups, counted across
 * every instance before the request is sent (lib/vendor-monthly-cap.ts).
 * Both approved by Petter on 2026-12-21 (DEC-20261221-C).
 *
 * Activation: requires COBALT_API_KEY in env, which Petter sets in Railway.
 * Until it is set the provider's credentialsRequired flag
 * (lib/dependency-manifest.ts) refuses every rail before payment, and
 * startup-migration block 0170 keeps the capability unlisted.
 *
 * Distinct from the existing `us-company-data` capability which is SEC
 * EDGAR only (~13k US public filers). Cobalt covers all 50 states' SoS
 * registries (~33M+ private LLCs/corporations).
 *
 * Two input modes:
 *   1. company_id + state: SoS-issued business ID, sent as Cobalt's `sosId`
 *   2. company_name + state: name search, sent as `searchQuery`
 *
 * Response contract (2026-12-22 review). Billing charges a resolved output and
 * never a throw (lib/execution-outcome.ts), so this executor resolves ONLY for
 * the two documented answers and throws, unbilled, for everything else:
 *
 *   - `status: "Complete"` with a `results` row that is the entity asked for
 *     (exact sosId, or the same name) -> found: true.
 *   - `status: "Complete"` with no exact match (`alternativeResults`, the "No
 *     result found with exact name" message, or results that name other
 *     companies) -> found: false, with up to five `alternatives`. Cobalt bills
 *     this live search, and it is a genuine answer.
 *   - Incomplete (202, a `retryId`): polled with the retryId inside the call's
 *     time budget (a poll is not a new search and takes no second slot); if it
 *     is still running when the budget ends, an unbilled throw that keeps the
 *     slot, because Cobalt bills the search whether or not it is collected.
 *   - Stored-data answers ("unable to complete a live search ... recent
 *     results", "down for maintenance ... recent results"): an unbilled throw.
 *     This is a live lookup and the manifest promises it never answers from a
 *     cache. The slot is kept when Cobalt documents the answer as charged.
 *   - Failed (`status: "Failed"`, statusCode >= 500 with "not been charged"),
 *     the stored "other businesses" a failed search attaches included: an
 *     unbilled throw; the slot is released, as Cobalt does not charge it.
 *   - Request errors (400, 404 state not available, 401/403 key, 429 throttle
 *     or usage cap, "Retry Id invalid"): unbilled throws; the slot is released
 *     (Cobalt documents none of them as charged) except for a retryId poll,
 *     whose search was already charged.
 *   - Anything else, malformed JSON and an unrecognised 2xx body included: an
 *     unbilled throw that KEEPS the slot. Strale cannot tell whether Cobalt
 *     billed an answer it does not recognise, and the monthly cap is the hard
 *     spend ceiling (vendor-monthly-cap.ts), so an unknown answer must not
 *     let it be exceeded.
 *
 * HTTP codes. Cobalt's help pages say the Incomplete answer ("The 202 is the
 * statusCode in the response body. The HTTP status itself is 200") and
 * "Retry Id invalid" (200 + statusCode 400) arrive as HTTP 200 with the code
 * in the body, and the sandbox (`test=` parameter) answers every scenario
 * that way. The API gateway's own refusals (403 Forbidden, 429 Too Many
 * Requests) carry no statusCode in the body, so their HTTP code is read. The
 * body's statusCode wins whenever it is present.
 *
 * Time budget. Cobalt holds a search open for about 20 s before answering
 * Incomplete, and asks for polls 15-30 s apart. Before a slot is taken, a call
 * whose remaining budget is under `minBudgetMs` (25 s: the 20 s Cobalt may
 * hold the first request, plus network and margin) is refused, unbilled, as
 * the caller's: with less, the first request could time out after Cobalt
 * billed it. Otherwise the call uses ALL of its remaining budget, up to
 * `maxBudgetMs` (55 s), not a fixed 30 s:
 *   - POST /v1/do (sync; this tool is not routed async, which would take it
 *     off x402): the caller's timeout_seconds, maximum 60. When the caller
 *     sends none, this tool's default is 60, not 30 (lib/do/timeout.ts), so
 *     every MCP entry point, which never sends one, gets the full budget. A
 *     caller value below 60 shortens it; under 25 is refused.
 *   - x402: the gateway sets no call deadline, so 55 s. That stays below the
 *     60 s at which common HTTP clients give up: the gateway settles the
 *     payment after the executor returns even when the client has gone, so a
 *     longer budget would widen the window in which a caller who gave up is
 *     still charged. Well inside the payment authorization's 300 s window.
 *     (Skipping settlement when the client has disconnected was considered
 *     and left out: it changes the payment-claim and replay handling of every
 *     x402 tool, not only this one.)
 *
 * Retries: every error thrown after a slot is kept says retryable: false, so
 * the rail's transient retry (lib/retry.ts) never sends a second search and
 * one caller call never takes two slots. A slot that was released may be
 * retried (Cobalt's 429 throttle), which again takes one slot in total.
 *
 * Vendor docs: https://help.cobaltintelligence.com/response-guide and the
 * Postman collection at https://documentation.cobaltintelligence.com/.
 */

const COBALT_API = "https://apigateway.cobaltintelligence.com/v1";
const UPSTREAM = COBALT_MONTHLY_CAP.upstream;
const DATA_SOURCE = "Cobalt Intelligence (50-state SoS live)";

/**
 * The jurisdictions Cobalt's SoS search supports: the 50 states, DC and
 * Puerto Rico ("bad-state" in Cobalt's response guide), by 2-letter code.
 */
export const COBALT_STATES: ReadonlySet<string> = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA", "HI", "ID", "IL", "IN", "IA", "KS", "KY",
  "LA", "ME", "MD", "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ", "NM", "NY", "NC", "ND",
  "OH", "OK", "OR", "PA", "RI", "SC", "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
  "DC", "PR",
]);

/**
 * Timing (see "Time budget" above). Mutable only so tests can shorten the
 * waits.
 */
export const cobaltTiming = {
  /** Below this remaining budget the call is refused before a slot is taken. */
  minBudgetMs: 25_000,
  /** The most a call uses; also the budget when no call deadline is set (x402). Below common 60 s client timeouts. */
  maxBudgetMs: 55_000,
  /** Cobalt answers Incomplete after about 20 s; never wait longer than this. */
  firstRequestMaxMs: 30_000,
  /** Cobalt's guidance: poll 15-30 s apart. The last poll may come sooner, to fit the budget. */
  pollIntervalMs: 15_000,
  /** Time kept back from the deadline for building the answer. */
  marginMs: 500,
  /** A poll needs at least this long for its own request. */
  minPollMs: 3_000,
  maxPolls: 20,
};

/** This call's budget: its remaining deadline, up to maxBudgetMs. */
export function cobaltBudgetMs(): number {
  return remainingCallMs(cobaltTiming.maxBudgetMs);
}

const MIN_NAME_CHARS = 3; // Cobalt: "searchQuery must be at least 3 characters long."
const MIN_ID_CHARS = 2;
const MAX_ALTERNATIVES = 5;

type Body = Record<string, unknown>;

type Classified =
  | { kind: "found"; body: Body; results: Body[] }
  | { kind: "no_match"; body: Body }
  | { kind: "pending"; retryId: string | null }
  | { kind: "stored"; charged: boolean }
  | { kind: "failed" }
  | { kind: "bad_request"; callerField: string | null }
  | { kind: "retry_invalid" }
  | { kind: "state_unavailable" }
  | { kind: "key_refused"; status: number }
  | { kind: "usage_cap" }
  | { kind: "throttled" }
  | { kind: "unknown"; detail: string };

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** Absent, a string, or a finite number. */
function isScalarInput(v: unknown): boolean {
  return v === undefined || v === null || typeof v === "string" || (typeof v === "number" && Number.isFinite(v));
}

function scalarText(v: unknown): string {
  return v === undefined || v === null ? "" : String(v).trim();
}

function isObject(v: unknown): v is Body {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** The body's statusCode when it carries a real one (the sandbox always does). */
function bodyStatusCode(body: Body | null): number | null {
  if (!body) return null;
  const raw = body.statusCode;
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\d{3}$/.test(raw.trim()) ? Number(raw) : NaN;
  return Number.isInteger(n) && n >= 100 && n <= 599 ? n : null;
}

/**
 * Read one Cobalt answer into the documented shapes. Exported for tests.
 * `body` is the parsed JSON object, or null when the body was not a JSON
 * object (malformed, an array, oversized, unreadable).
 */
export function classifyCobaltResponse(httpStatus: number, body: Body | null): Classified {
  const inBody = bodyStatusCode(body);
  // A failing HTTP status wins over a body that claims success.
  const code = inBody !== null && !(httpStatus >= 400 && inBody < 400) ? inBody : httpStatus;
  const status = str(body?.status)?.toLowerCase() ?? null;
  const message = str(body?.message) ?? "";
  const results = Array.isArray(body?.results) ? (body!.results as unknown[]).filter(isObject) : null;
  const hasResults = results !== null && results.length > 0;

  if (httpStatus === 401 || httpStatus === 403 || code === 401 || code === 403) {
    return { kind: "key_refused", status: code === 401 || code === 403 ? code : httpStatus };
  }
  if (code === 429) {
    // The usage cap and the trial limit carry status/statusCode in the body;
    // the gateway's throttle has only {"message":"Too Many Requests"}.
    return inBody !== null || /cap exceeded|limit exceeded/i.test(message) ? { kind: "usage_cap" } : { kind: "throttled" };
  }
  if (code === 404) return { kind: "state_unavailable" };
  if (code === 400) {
    if (status === "retry id invalid" || /retry ?id/i.test(message)) return { kind: "retry_invalid" };
    if (/searchQuery must be at least/i.test(message)) return { kind: "bad_request", callerField: "company_name" };
    return { kind: "bad_request", callerField: null };
  }
  if (code >= 500 || status === "failed") {
    // Documented failures say "You have not been charged"; a gateway 5xx with
    // no such body is not documented and may have been billed.
    if (body && (status === "failed" || /not been charged/i.test(message))) return { kind: "failed" };
    return { kind: "unknown", detail: `HTTP ${code}` };
  }
  if (code >= 400 || httpStatus >= 300 || httpStatus < 200) return { kind: "unknown", detail: `HTTP ${httpStatus}` };
  if (!body) return { kind: "unknown", detail: "an answer that is not a JSON object" };

  if (code === 202 || httpStatus === 202 || status === "incomplete" || (str(body.retryId) !== null && !hasResults)) {
    return { kind: "pending", retryId: str(body.retryId) };
  }
  if (code !== 200 || status !== "complete") {
    return { kind: "unknown", detail: `status ${JSON.stringify(status)} with statusCode ${code}` };
  }
  // Stored-data answers to a live search (liveData=true): not a live lookup.
  if (/unable to complete a live search/i.test(message)) return { kind: "stored", charged: true };
  if (/down for maintenance/i.test(message)) return { kind: "stored", charged: false };
  if (/no business found in database/i.test(message)) return { kind: "stored", charged: false };
  if (hasResults) return { kind: "found", body, results: results! };
  if (Array.isArray(body.alternativeResults) || /no result found with exact name/i.test(message)) {
    return { kind: "no_match", body };
  }
  return { kind: "unknown", detail: "a complete answer with neither results nor alternativeResults" };
}

/** Case, accents, punctuation and spacing folded; legal-form words kept. */
function looseName(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function looseId(s: string): string {
  return s.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^0+(?=.)/, "");
}

/**
 * The registered name a result row is matched on: `title`, the state's
 * record name. searchResultTitle and businessName are display text (the
 * portal's search-list line, a filing's label) and are shown in
 * `alternatives`, never used to decide that a row is the company asked for.
 */
function titleOf(r: Body): string | null {
  return str(r.title);
}

/** Every name a row carries, title first: for display only. */
function namesOf(r: Body): string[] {
  return [str(r.title), str(r.searchResultTitle), str(r.businessName)].filter((n): n is string => n !== null);
}

/**
 * The row that is the entity asked for, or null. An id lookup needs the same
 * sosId. A name lookup takes the row with the same name; failing that, the one
 * row whose name matches once one final legal-form word is dropped from each
 * side. Never the vendor's first row on its own: that is how a different
 * company would be sold as the one asked for.
 */
function pickMatch(results: Body[], companyId: string, companyName: string): Match {
  if (companyId) {
    const wanted = looseId(companyId);
    const row = results.find((r) => str(r.sosId) !== null && looseId(str(r.sosId)!) === wanted);
    return row ? { row } : { row: null, candidates: [] };
  }
  const wanted = looseName(companyName);
  const exact = results.filter((r) => titleOf(r) !== null && looseName(titleOf(r)!) === wanted);
  if (exact.length > 0) return oneEntity(exact);
  const formWanted = withoutLegalForm(companyName);
  if (!formWanted) return { row: null, candidates: [] };
  const close = results.filter((r) => titleOf(r) !== null && withoutLegalForm(titleOf(r)!) === formWanted);
  return close.length > 0 ? oneEntity(close) : { row: null, candidates: [] };
}

/**
 * The matching rows name one entity only when they share one sosId. Two
 * registrations with the same name (a forfeited LLC and its active
 * successor, say) are different companies: the call answers found: false
 * and lists them, rather than sell the first as the one asked for. A row
 * without a sosId counts as its own entity.
 */
function oneEntity(rows: Body[]): Match {
  const ids = new Set(rows.map((r, i) => (str(r.sosId) !== null ? looseId(str(r.sosId)!) : `row-${i}`)));
  return ids.size === 1 ? { row: rows[0] } : { row: null, candidates: rows };
}

type Match = { row: Body } | { row: null; candidates: Body[] };

/**
 * Legal-form words that may be dropped from the end of a name, at most ONE
 * per name. Deliberately not the wider suffix list of
 * lib/company-name-match.ts, which also drops "holdings", "group",
 * "company", "co" and "the": "Acme Roofing Holdings LLC" is not "Acme
 * Roofing LLC", and "The Acme Group Company" is not "Acme Inc".
 *
 * PA, PC, LP and PLC are never dropped: they are also ordinary name words
 * (a state, a computer, a record), so "Acme PC" is not "Acme LLC". They
 * still match their dotted spelling ("Acme, L.P." is "Acme LP"), because
 * dots are removed before comparing. Dropping only one word keeps "Acme PA
 * Inc" from becoming "Acme Inc" and "Acme LP LLC" from becoming "Acme LLC".
 */
const DROPPABLE_LEGAL_FORMS = new Set([
  "llc", "inc", "incorporated", "corp", "corporation", "ltd", "limited", "llp", "lllp", "pllc",
]);

function withoutLegalForm(name: string): string {
  const words = name
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .replace(/\./g, "") // L.L.C. -> llc
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (words.length > 1 && DROPPABLE_LEGAL_FORMS.has(words[words.length - 1])) words.pop();
  return words.join(" ");
}

function alternativesOf(rows: unknown[]): Array<{ name: string | null; company_id: string | null; status: string | null }> {
  return rows
    .filter(isObject)
    .slice(0, MAX_ALTERNATIVES)
    .map((r) => ({ name: namesOf(r)[0] ?? null, company_id: str(r.sosId), status: str(r.status) }));
}

function joinAddress(r: Body, prefix: string): string | null {
  const parts = ["Street", "City", "State", "Zip"].map((p) => str(r[`${prefix}${p}`])).filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

function officersOf(r: Body): Array<Record<string, string | null>> | null {
  if (!Array.isArray(r.officers)) return null;
  const rows = r.officers.filter(isObject).slice(0, 50).map((o) => ({
    name: str(o.name),
    title: str(o.title),
    address: [str(o.streetAddress), str(o.city), str(o.state), str(o.zip)].filter(Boolean).join(", ") || null,
    current: str(o.current),
  }));
  return rows.length > 0 ? rows : null;
}

function filingsOf(r: Body): Array<Record<string, string | null>> | null {
  if (!Array.isArray(r.documents)) return null;
  const rows = r.documents.filter(isObject).slice(0, 25).map((d) => ({
    name: str(d.name),
    date: str(d.date),
    url: str(d.url),
    comment: str(d.comment),
  }));
  return rows.length > 0 ? rows : null;
}

function notFoundOutput(companyName: string, companyId: string, state: string, alternatives: ReturnType<typeof alternativesOf>) {
  // found: false carries no officers/filings — empty arrays would claim "the
  // entity has no officers" when the truth is "we didn't find an entity to
  // query" (DEC-20260428-B).
  return {
    found: false,
    company_name: companyName || null,
    company_id: companyId || null,
    state,
    status: null,
    entity_type: null,
    formed_date: null,
    address: null,
    registered_agent: null,
    alternatives,
    data_source: DATA_SOURCE,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The cause code of a fetch rejection (undici puts it on `cause`). */
function causeCode(err: unknown): string | null {
  const cause = (err as { cause?: { code?: unknown } } | null)?.cause;
  return typeof cause?.code === "string" ? cause.code : null;
}

/** Connection failures that prove the request never reached Cobalt. */
const NEVER_SENT = new Set(["ECONNREFUSED", "ENOTFOUND", "EAI_AGAIN"]);

/**
 * fetch refused to build the request (a bad header value or URL): a TypeError
 * with no network cause. undici puts every network failure ("fetch failed")
 * on `cause`, so a causeless TypeError means nothing was sent.
 */
function requestNotBuilt(err: unknown): boolean {
  return err instanceof TypeError && (err as { cause?: unknown }).cause === undefined;
}

registerCapability("us-company-data-cobalt", async (input: CapabilityInput) => {
  // Trimmed: a pasted value with a trailing newline would otherwise make fetch
  // throw on the header after a slot of the monthly cap was taken.
  const apiKey = process.env.COBALT_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "COBALT_API_KEY is required for US company-data lookups. Sign up at https://cobaltintelligence.com and configure the API key.",
    );
  }

  // Strings (or numbers, for an id) only: String() of an object would send
  // "[object Object]" to Cobalt as a paid search.
  const rawId = input.company_id ?? input.business_id;
  const rawName = input.company_name ?? input.business_name;
  if (!isScalarInput(rawId)) {
    throw inputRefusal("'company_id' must be a string.", "company_id", "Send 'company_id' as the state's registration number, as a string.");
  }
  if (!isScalarInput(rawName)) {
    throw inputRefusal("'company_name' must be a string.", "company_name", "Send 'company_name' as the company's name, as a string.");
  }
  if (!isScalarInput(input.state)) {
    throw inputRefusal("'state' must be a string.", "state", "Send 'state' as a 2-letter US state code string, e.g. \"CA\".");
  }
  const companyId = scalarText(rawId);
  const companyName = companyId ? "" : scalarText(rawName);
  const state = scalarText(input.state).toUpperCase();

  // Principle B: every check that can refuse runs before a slot of the monthly
  // cap is taken or Cobalt is called.
  if (!companyId && !companyName) {
    throw new Error("'company_id' or 'company_name' is required.");
  }
  if (companyId && companyId.length < MIN_ID_CHARS) {
    throw inputRefusal(`'company_id' must be at least ${MIN_ID_CHARS} characters.`, "company_id", "Send 'company_id' as the state's registration number for the company (at least 2 characters), or 'company_name' instead.");
  }
  if (companyName && companyName.length < MIN_NAME_CHARS) {
    throw inputRefusal(
      `'company_name' must be at least ${MIN_NAME_CHARS} characters.`,
      "company_name",
      "Send 'company_name' as the company's full name (at least 3 characters), or 'company_id' as its state registration number.",
    );
  }
  if (!state) {
    throw new Error("'state' is required (2-letter US state code, e.g. \"CA\").");
  }
  if (!COBALT_STATES.has(state)) {
    throw inputRefusal(
      `'state' must be a 2-letter US state code (one of the 50 states, DC or PR), e.g. "CA".`,
      "state",
      "Send 'state' as the 2-letter code of the state the company is registered in, e.g. \"CA\", \"DC\" or \"PR\".",
    );
  }
  if (companyId && state === "SC") {
    throw inputRefusal(
      "'company_id' must be omitted for South Carolina (SC): its registry is searched by company name only.",
      "company_id",
      "Send 'company_name' instead of 'company_id' for South Carolina.",
    );
  }

  // Refuse a budget too short for Cobalt's first answer before a slot is
  // taken: with less, the search could be billed and never collected.
  const budgetMs = cobaltBudgetMs();
  if (budgetMs < cobaltTiming.minBudgetMs) {
    const seconds = Math.ceil(cobaltTiming.minBudgetMs / 1000);
    throw new CapabilityRefusalError(
      `'timeout_seconds' must be at least ${seconds} for this lookup: a state's registry can take 20 seconds to answer.`,
      {
        field: "timeout_seconds",
        fix: "Send 'timeout_seconds': 60, or leave it out (this tool's default is 60 seconds); nothing was charged.",
        retryable: false,
      },
    );
  }
  const deadline = Date.now() + budgetMs;
  const headers = { "x-api-key": apiKey, Accept: "application/json" };
  const query = companyId ? `sosId=${encodeURIComponent(companyId)}` : `searchQuery=${encodeURIComponent(companyName)}`;
  const searchUrl = `${COBALT_API}/search?${query}&state=${state}&liveData=true`;

  assertPaidCallAllowed("cobalt"); // billed per call; never from Strale's own tests
  // Monthly hard cap (DEC-20261221-C): one slot per search sent to Cobalt,
  // taken atomically in the database before the request; throws, unbilled,
  // when this month's calls are used up. retryId polls take no slot.
  const slot: MonthlyCapReservation = await reserveMonthlyVendorCall(COBALT_MONTHLY_CAP);

  /** Throw unbilled; `release` gives the slot back (Cobalt did not bill it). */
  async function fail(release: boolean, detail: string, code: string, retryable = false): Promise<never> {
    if (release) await slot.release();
    throw new UpstreamUnavailableError(UPSTREAM, detail, { code, retryable });
  }

  async function send(url: string, polled: boolean): Promise<{ status: number; body: Body | null }> {
    const timeoutMs = Math.max(1, Math.min(cobaltTiming.firstRequestMaxMs, deadline - Date.now() - cobaltTiming.marginMs));
    let res: Response;
    try {
      res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      const cc = causeCode(err);
      if (!polled && requestNotBuilt(err)) {
        // Nothing left this process: give the slot back. Not retryable, as
        // the same request would be refused the same way.
        await slot.release();
        throw new UpstreamUnavailableError(UPSTREAM, "the request to the lookup service could not be built, so nothing was sent. You were not charged.", { code: "request_not_built", retryable: false, cause: err });
      }
      if (!polled && cc !== null && NEVER_SENT.has(cc)) {
        // Nothing reached Cobalt: give the slot back; the rail may retry.
        await slot.release();
        throw new UpstreamUnavailableError(UPSTREAM, `the lookup service could not be reached (${cc}), so nothing was sent; retry shortly.`, { code: cc, retryable: true, cause: err });
      }
      // The request may have reached Cobalt and been billed: keep the slot,
      // and never let the rail retry (a retry would take a second slot).
      const timedOut = (err as { name?: string } | null)?.name === "TimeoutError";
      throw new UpstreamUnavailableError(
        UPSTREAM,
        timedOut
          ? `Cobalt did not answer within ${Math.round(timeoutMs / 1000)} s. You were not charged.`
          : `the connection to Cobalt failed (${cc ?? "network error"}). You were not charged.`,
        { code: timedOut ? "timeout" : (cc ?? "network"), retryable: false, cause: err },
      );
    }
    let body: Body | null = null;
    try {
      const parsed = await readJsonWithLimit<unknown>(res);
      body = isObject(parsed) ? parsed : null;
    } catch {
      // degraded-ok: an unreadable or malformed body classifies as unknown below and throws, unbilled.
      body = null;
    }
    return { status: res.status, body };
  }

  let answer = await send(searchUrl, false);
  let verdict = classifyCobaltResponse(answer.status, answer.body);
  let polled = false;
  let retryId: string | null = verdict.kind === "pending" ? verdict.retryId : null;
  let polls = 0;

  while (verdict.kind === "pending") {
    // The search is running and Cobalt bills it whether or not it is
    // collected, so the slot stays taken. Poll with the retryId from the first
    // answer (later 202s omit it) while the budget allows; never resend the
    // search, which would be a second charged lookup.
    const left = deadline - Date.now() - cobaltTiming.marginMs;
    if (!retryId || polls >= cobaltTiming.maxPolls || left < cobaltTiming.minPollMs) {
      return fail(
        false,
        "the state's registry is slow and the lookup was still running when this call's time ran out. You were not charged; try again later (on POST /v1/do, leave timeout_seconds out or send 60).",
        "incomplete",
      );
    }
    // Cobalt's spacing, shortened only so the last poll still fits the budget.
    await sleep(Math.max(0, Math.min(cobaltTiming.pollIntervalMs, left - cobaltTiming.minPollMs)));
    polls++;
    polled = true;
    answer = await send(`${COBALT_API}/search?retryId=${encodeURIComponent(retryId)}`, true);
    verdict = classifyCobaltResponse(answer.status, answer.body);
    if (verdict.kind === "pending" && verdict.retryId) retryId = verdict.retryId;
  }

  switch (verdict.kind) {
    case "found":
    case "no_match":
      break;
    case "stored":
      return fail(
        !verdict.charged,
        "the state's registry could not be searched live, and this lookup does not answer from stored records. You were not charged; try again later.",
        "stored_data_only",
      );
    case "failed":
      return fail(true, "the state's registry search failed. You were not charged; try again in a few minutes.", "search_failed");
    case "bad_request":
      if (verdict.callerField && !polled) {
        await slot.release();
        throw inputRefusal(
          `'company_name' must be at least ${MIN_NAME_CHARS} characters.`,
          "company_name",
          "Send 'company_name' as the company's full name (at least 3 characters), or 'company_id' as its state registration number.",
        );
      }
      return fail(!polled, "Cobalt refused the request Strale sent. You were not charged.", "HTTP 400");
    case "retry_invalid":
      // Only a poll can meet this, and the search it polls was charged.
      return fail(!polled, "Cobalt no longer holds the running lookup's result. You were not charged; try again later.", "retry_id_rejected");
    case "state_unavailable":
      return fail(!polled, `Cobalt cannot search ${state} right now. You were not charged.`, "state_unavailable");
    case "key_refused":
      return fail(!polled, `Cobalt rejected the API key (HTTP ${verdict.status}). You were not charged.`, `HTTP ${verdict.status}`);
    case "usage_cap":
      return fail(!polled, "Strale's account with the lookup service has reached its usage limit. You were not charged.", "vendor_usage_cap");
    case "throttled":
      // The gateway refused before a lookup ran, so the slot is given back
      // and a retry takes one slot in total. A throttled poll is not retried:
      // its search is already paid for.
      return fail(!polled, "Cobalt is rate-limiting requests (HTTP 429); retry shortly. You were not charged.", "HTTP 429", !polled);
    case "unknown":
      return fail(false, `Cobalt sent an answer this lookup does not recognise (${verdict.detail}). You were not charged.`, "unrecognised_answer");
  }

  const body = verdict.body;
  const results = verdict.kind === "found" ? verdict.results : [];
  const match = verdict.kind === "found" ? pickMatch(results, companyId, companyName) : null;
  const result = match?.row ?? null;
  const verificationId = str(body.verificationId);
  const fetchedAt = new Date().toISOString();

  if (!result) {
    // A live search found no business with that exact name or id: a genuine,
    // billed answer. The close matches go back so the caller can choose and
    // search again by company_id.
    // Rows that matched but name more than one entity come first.
    const ambiguous = match && match.row === null ? match.candidates : [];
    const rows = [
      ...ambiguous,
      ...(verdict.kind === "found" ? results.filter((r) => !ambiguous.includes(r)) : []),
      ...(Array.isArray(body.alternativeResults) ? body.alternativeResults : []),
      ...(Array.isArray(body.possibleAlternatives) ? body.possibleAlternatives : []),
    ];
    return {
      output: notFoundOutput(companyName, companyId, state, alternativesOf(rows)),
      provenance: {
        source: "cobaltintelligence.com",
        fetched_at: fetchedAt,
        ...(verificationId ? { source_note: `Cobalt verification id ${verificationId}` } : {}),
      },
    };
  }

  const name = namesOf(result)[0] ?? null;
  const entityType = str(result.entityType);
  const address = joinAddress(result, "physicalAddress") ?? joinAddress(result, "mailingAddress");
  const sosUrl = str(result.url);
  return {
    output: {
      found: true,
      company_name: name,
      company_id: str(result.sosId) ?? (companyId || null),
      state,
      status: str(result.status),
      normalized_status: str(result.normalizedStatus),
      entity_type: entityType,
      formed_date: str(result.normalizedFilingDate) ?? str(result.filingDate),
      inactive_date: str(result.inactiveDate),
      address,
      registered_agent: str(result.agentName),
      // Cobalt's response shape varies by US state — some SoS feeds carry
      // officers/filings, some don't. Null is the honest answer to "this
      // state's feed didn't surface this data" (DEC-20260428-B).
      officers: officersOf(result),
      filings: filingsOf(result),
      sos_url: sosUrl,
      last_verified_at: str(result.lastVerifiedAt),
      data_source: DATA_SOURCE,
      // Evidence Tier 1 canonical aliases (DEC-20260518-A)
      legal_name: name,
      legal_form: entityType,
      registered_address: address,
      // Evidence Tier framework labels (DEC-20260518-A)
      tier_2_available: true,
      tier_2_available_reason: "Cobalt Intelligence exposes officers and filing documents per state; signing_authority not currently extracted",
      ubo_availability: "unavailable_no_registry",
      ubo_availability_reason: "US has no federal UBO register operational at v1; CTA implementation deferred; verification pending per-state register evaluation",
    },
    provenance: {
      source: "cobaltintelligence.com",
      fetched_at: fetchedAt,
      acquisition_method: "vendor_aggregation" as const,
      upstream_vendor: "cobaltintelligence.com",
      attribution: "Data sourced live from US Secretary of State portals via Cobalt Intelligence",
      ...(sosUrl ? { primary_source_reference: sosUrl } : {}),
      ...(verificationId ? { source_note: `Cobalt verification id ${verificationId}` } : {}),
    },
  };
});
