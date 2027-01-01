/**
 * A failed upstream must never look like an empty answer.
 *
 * Billing charges a capability call that resolves and never one that throws
 * (`lib/execution-outcome.ts`). So an executor that catches an upstream
 * failure and returns `[]`, `found: false` or `listed: false` sells the
 * customer a fabricated negative: it is charged, it is not retried
 * (`lib/retry.ts` retries only a throw), and the breaker and the quality floor
 * record it as a success, so monitoring cannot see it. The 2026-11-06 audit
 * (`archive/sessions/2026-11-06-swallowed-upstream-failures-audit.md`) found
 * 38 capabilities doing this.
 *
 * The rule these helpers implement: a real negative answer stays an answer,
 * and anything else throws `UpstreamUnavailableError`, which takes the proven
 * failure path on every rail (no charge, one retry, counted against the
 * capability's health as `provider_unavailable`).
 *
 * The error's wording is load-bearing. Error text is still classified by
 * string in several places (the failure taxonomy, the breaker's user-input
 * list, the retry policy's non-retryable list), so the message always opens
 * with "Upstream unavailable" (the taxonomy's `upstream` rule) and must never
 * contain "not found", "invalid", "missing" or "required", which would file it
 * as the caller's fault. `upstream-result.test.ts` pins that.
 */

import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { remainingCallMs } from "./call-cost.js";

export class UpstreamUnavailableError extends Error {
  /** The upstream that failed, in words an operator recognises ("DNS MX query", "ESMA MiCA CASP register"). */
  readonly upstream: string;
  /** The upstream's own failure code when it had one (`ETIMEOUT`, `ESERVFAIL`, `HTTP 503`). */
  readonly code: string | null;
  /**
   * Whether a retry could plausibly get an answer. False for a failure that is
   * deterministic for now (every monthly ESMA path answering 404), so the rail
   * does not spend a second round of upstream calls on it.
   */
  readonly retryable: boolean;
  /**
   * True when the failing site is the caller's own target (a URL the caller
   * chose), not a source Strale depends on. Still unbilled and still
   * breaker-exempt by its wording, but outcomeFromError records it with
   * fault "target" and counts_against_capability false, so one caller's
   * broken site does not count against the capability's quality floor
   * (PR #1018 review, S1). Set by targetUnavailable and by page-exists for a
   * redirect it cannot follow.
   */
  readonly targetFault: boolean;
  /**
   * True when the call was never sent because Strale's own outbound budget
   * for this upstream was used up, or could not be read
   * (capabilities/lib/vat-providers/rate-limit.ts). Nothing failed upstream:
   * Strale chose not to call. Unbilled like any upstream failure, but
   * outcomeFromError records it with fault "strale" and
   * counts_against_capability false, so a burst of demand cannot push the
   * capability under its quality floor (failure family F1).
   */
  readonly ownBudget: boolean;

  constructor(
    upstream: string,
    detail: string,
    options: { code?: string | null; retryable?: boolean; cause?: unknown; targetFault?: boolean; ownBudget?: boolean } = {},
  ) {
    super(`Upstream unavailable: ${upstream}: ${detail}`, { cause: options.cause });
    this.name = "UpstreamUnavailableError";
    this.upstream = upstream;
    this.code = options.code ?? null;
    this.retryable = options.retryable ?? true;
    this.targetFault = options.targetFault ?? false;
    this.ownBudget = options.ownBudget ?? false;
  }
}

/**
 * Resolver codes that ARE the answer. Everything else from `node:dns/promises`
 * (ETIMEOUT, ESERVFAIL, EREFUSED, ECONNREFUSED, ECANCELLED, EBADRESP, EOF, ...)
 * means the resolver could not answer, and is rethrown.
 *
 * - ENOTFOUND: NXDOMAIN, the name does not exist.
 * - ENODATA: the name exists and has no record of the queried type.
 * - EBADNAME: the name is malformed, so no record can exist. That is a fact
 *   about the caller's input, not an outage; filing it as upstream failure
 *   would count the caller's typo against the capability. It keeps today's
 *   negative output.
 */
const DNS_NEGATIVE_CODES = new Set(["ENOTFOUND", "ENODATA", "EBADNAME"]);

function errorCode(err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.length > 0 ? code : null;
}

/** True when a `node:dns/promises` rejection is a definitive "no such record". */
export function isDnsNegative(err: unknown): boolean {
  const code = errorCode(err);
  return code !== null && DNS_NEGATIVE_CODES.has(code);
}

/**
 * The error to throw for a DNS rejection that is not a negative answer.
 *
 * An error with no resolver code is returned unchanged: that is our own code
 * breaking (a TypeError, say), and relabelling it as an upstream outage would
 * hide a defect behind the provider.
 */
export function dnsUnavailable(err: unknown, label: string): Error {
  const code = errorCode(err);
  if (code === null) return err instanceof Error ? err : new Error(String(err));
  return new UpstreamUnavailableError(
    label,
    `the resolver gave no answer (${code}). This says nothing about the domain's records; retry shortly.`,
    { code, cause: err },
  );
}

/** Codes that a domain's dead or broken nameservers produce at a healthy resolver. */
const NAMESERVER_CODES = new Set(["ETIMEOUT", "ESERVFAIL"]);
export const isNameserverFailure = (err: unknown): boolean => NAMESERVER_CODES.has(errorCode(err) ?? "");

/** The circuit breaker and the failure taxonomy recognise this phrase; keep the three in step. */
const NAMESERVERS_SILENT = "the domain's own nameservers gave no answer";
const CONTROL_MS = 2_500;

/**
 * The control query: a new random label directly under .com, one per check.
 * Nobody has asked for it before, so no cache holds it, and a resolver that has
 * lost its upstream must fail it. The normal answer is NXDOMAIN, which counts.
 *
 * Why .com. Its name servers are among the most dependable there are, and a
 * resolver may not make up the NXDOMAIN itself. In a signed zone it may, from a
 * cached NSEC or NSEC3 range that covers the name (RFC 8198), and random labels
 * under the root or a small zone would soon fall in such a range. .com signs
 * with NSEC3 opt-out (flag 1, seen in its answers 2026-12-23): an opt-out range
 * may hide unsigned delegations, so it does not prove that a name is absent and
 * RFC 8198 does not let a resolver answer from it. The label sits directly
 * under the zone, so no cached NXDOMAIN of a parent covers it either (RFC 8020).
 */
const controlName = (): string => `${randomBytes(12).toString("hex")}.com`;

async function askControl(): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const resolver = new Resolver({ timeout: 2000, tries: 2 });
    timer = setTimeout(() => resolver.cancel(), remainingCallMs(CONTROL_MS));
    await resolver.resolveNs(controlName());
    return true;
  } catch (err) {
    // degraded-ok: NXDOMAIN and NODATA are answers; anything else, or no time left to ask, shows
    // nothing about our resolver, so the failure counts as ours.
    return isDnsNegative(err);
  } finally {
    clearTimeout(timer);
  }
}

/** One control query at a time: a batch of names that fail together asks once. */
let control: Promise<boolean> | null = null;

/** Does our own resolver answer? A timeout, SERVFAIL or anything but an answer is no. */
export function resolverIsUp(): Promise<boolean> {
  return control ??= askControl().finally(() => { control = null; });
}

/** The caller's own domain does not answer, and our resolver does: unbilled, and no fault of the tool or of any other caller's domain. */
export function nameserversSilent(label: string, code: string, cause?: unknown): UpstreamUnavailableError {
  return new UpstreamUnavailableError(
    label,
    `${NAMESERVERS_SILENT} (${code}). This says nothing about which records the domain has; retry later.`,
    { code, cause, targetFault: true },
  );
}

/** Whose failure a lookup of a name the caller chose is. For a name of ours or a supplier's, use `dnsUnavailable`. */
export async function dnsFailure(err: unknown, label: string): Promise<Error> {
  return isNameserverFailure(err) && (await resolverIsUp()) ? nameserversSilent(label, errorCode(err)!, err) : dnsUnavailable(err, label);
}

/**
 * Run a DNS query; a negative answer becomes `[]`, any other failure throws.
 *
 * Use it wherever an executor used to write `try { await dns.resolveX(d) }
 * catch { return [] }`. `whose`: a name the caller chose, unless the query goes
 * to a source of ours such as a blocklist, whose silence counts against the tool.
 */
export async function dnsOrEmpty<T>(fn: () => Promise<T[]>, label = "DNS query", whose: "caller" | "ours" = "caller"): Promise<T[]> {
  try {
    return await fn();
  } catch (err) {
    if (isDnsNegative(err)) return [];
    throw whose === "caller" ? await dnsFailure(err, label) : dnsUnavailable(err, label);
  }
}

/** `dnsOrEmpty` for the record types that resolve to one object (SOA). */
export async function dnsOrNull<T>(fn: () => Promise<T>, label = "DNS query"): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    if (isDnsNegative(err)) return null;
    throw await dnsFailure(err, label);
  }
}

/**
 * For a lookup that asks several independent sources: when every one of them
 * failed there is no answer at all, so throw rather than report the empty
 * union. Returns the fulfilled values, in order, when at least one leg
 * answered; the caller decides how to mark the legs that did not.
 *
 * An empty `results` list is returned as-is: no legs asked is not an outage.
 */
export function requireAnyLeg<T>(results: PromiseSettledResult<T>[], label: string): T[] {
  const fulfilled = results.filter((r): r is PromiseFulfilledResult<T> => r.status === "fulfilled");
  if (results.length > 0 && fulfilled.length === 0) {
    // Codes or error names only, never the legs' messages: a leg's text could
    // carry a phrase ("not found") that files the whole failure as the caller's.
    const reasons = results.map((r) => {
      const reason = (r as PromiseRejectedResult).reason;
      return errorCode(reason) ?? (reason instanceof Error ? reason.name : "error");
    });
    throw new UpstreamUnavailableError(
      label,
      `all ${results.length} sources failed (${[...new Set(reasons)].join(", ")}).`,
      { code: errorCode((results[0] as PromiseRejectedResult).reason) },
    );
  }
  return fulfilled.map((r) => r.value);
}

/**
 * The error for an upstream's non-OK HTTP answer that carries no answer to
 * the question asked. 429 and 5xx are transient (retryable); any other status
 * is deterministic for now, so the rail does not spend a retry on it.
 *
 * The caller decides first which statuses ARE the answer (a 404 "no such
 * product", say) and never passes those here.
 *
 * The status is quoted in the message, and the breaker classifies by message:
 * 429 and 5xx read as transient or unknown (both retryable there too), 401
 * and 403 as auth_expired. A caller whose 401 or 403 is really a rate limit
 * or another transient refusal (GitHub's) must not pass it here; it builds a
 * retryable error without the number, as github-repo-analyze does.
 */
export function httpUnavailable(upstream: string, status: number): UpstreamUnavailableError {
  const transient = status === 429 || status >= 500;
  return new UpstreamUnavailableError(upstream, `HTTP ${status}${transient ? "; retry shortly." : "."}`, {
    code: `HTTP ${status}`,
    retryable: transient,
  });
}

/**
 * The codes to quote in one error that stands for several failed legs.
 *
 * The breaker reads the message, not `retryable` (`categorizeFailureReason`
 * in lib/trust-helpers.ts files any "401" or "403" as auth_expired, which
 * opens the breaker at once for 30 minutes). So a combined error that is
 * retryable because one leg is transient quotes only the retryable legs'
 * codes, and no 401 or 403 among them: a retryable leg can carry one too
 * (GitHub's rate limit answers HTTP 403), and quoting it would turn a
 * retry-shortly outage into a half-hour suspension for every caller (PR #1015
 * delta review). When no leg is retryable every code is quoted, 401 and 403
 * included (PR #1017 review), so legs that failed with 401, 403, 404 or 410
 * give a message the breaker reads as non-retryable, as the error is. Other
 * non-retryable codes, such as `unparseable` or `HTTP 400`, classify
 * `unknown`, which the breaker treats as retryable; this function does not
 * change that. The status stays on each leg's own `code`.
 */
export function quotedLegCodes(failures: UpstreamUnavailableError[]): string {
  const retryable = failures.filter((f) => f.retryable);
  const legs = retryable.length > 0 ? retryable : failures;
  let codes = [...new Set(legs.map((f) => f.code ?? "error"))];
  if (retryable.length > 0) codes = codes.filter((c) => !AUTH_STATUS.test(c));
  return codes.length > 0 ? codes.join(", ") : "declined";
}

/** A status the breaker would read as expired credentials. */
const AUTH_STATUS = /\b40[13]\b/;

/**
 * Errno codes a bare Error from node's resolver or socket layer carries when
 * the host could not be reached. safe-fetch's robots.txt pre-check rethrows
 * the resolver's own Error (`getaddrinfo ENOTFOUND host`, code ENOTFOUND)
 * rather than undici's `TypeError: fetch failed` wrapper, so the code sits on
 * the error itself, not on its cause (PR #1018 review, B1). ESSRFBLOCKED,
 * our own SSRF refusal, is deliberately absent.
 */
const NETWORK_ERRNO = new Set([
  "ENOTFOUND",
  "EAI_AGAIN",
  "EAI_FAIL",
  "ECONNREFUSED",
  "ECONNRESET",
  "ECONNABORTED",
  "ETIMEDOUT",
  "EHOSTUNREACH",
  "EHOSTDOWN",
  "ENETUNREACH",
  "ENETDOWN",
  "EPIPE",
]);

/**
 * Strale's own SSRF refusal (safe-fetch's connect-time lookup, code
 * ESSRFBLOCKED), whether it arrives bare or as the cause of undici's
 * `fetch failed`. It is an input-safety refusal, never network weather, so it
 * is returned as itself and never worded "retry" (PR #1018 review round 2).
 */
export function ssrfBlocked(err: unknown): Error | null {
  for (const e of [err, (err as { cause?: unknown } | null)?.cause]) {
    if (e instanceof Error && (e as { code?: unknown }).code === "ESSRFBLOCKED") return e;
  }
  return null;
}

/**
 * True when a request failed at the network or TLS layer of the target
 * itself: any undici `fetch failed` / `terminated` wrapper (a refused or
 * reset connection, a TLS handshake or certificate failure) other than
 * Strale's own SSRF refusal, or a bare errno Error from the resolver or
 * socket, except a temporary failure of Strale's own resolver (EAI_AGAIN).
 * A probe that grades a target's reachability as its finding
 * (domain-reputation's HTTPS check) grades these; a refusal, a URL validation
 * error or a redirect loop says nothing about the target and is thrown
 * instead (promise-audit T1 follow-up 23). A timeout is not one: whether it
 * is a finding is the caller's call.
 */
export function isConnectionFailure(err: unknown): boolean {
  if (ssrfBlocked(err)) return false;
  // EAI_AGAIN is a temporary failure of Strale's own resolver, not the
  // target's: thrown and retried, as the DNS checks do (PR #1025 review).
  for (const e of [err, (err as { cause?: unknown } | null)?.cause]) {
    if ((e as { code?: unknown } | null)?.code === "EAI_AGAIN") return false;
  }
  if (err instanceof TypeError && (err.message === "fetch failed" || err.message === "terminated")) return true;
  const errno = (err as { code?: unknown } | null)?.code;
  return err instanceof Error && typeof errno === "string" && NETWORK_ERRNO.has(errno);
}

/**
 * The error for a request to an upstream that threw: a timeout, a network
 * error (undici's `fetch failed` wrapper or a bare errno Error), or a body
 * that did not parse. Anything else is returned unchanged:
 * Strale's own vendor-account state (`VendorUnavailableError`), a refusal, a
 * size cap or our own defect keeps its own class rather than being relabelled
 * as the upstream's outage.
 */
export function fetchUnavailable(upstream: string, err: unknown): Error {
  if (err instanceof UpstreamUnavailableError) return err;
  const ssrf = ssrfBlocked(err);
  if (ssrf) return ssrf;
  const name = (err as { name?: unknown } | null)?.name;
  const message = err instanceof Error ? err.message : String(err);
  if (name === "TimeoutError" || name === "AbortError") {
    return new UpstreamUnavailableError(upstream, "timeout; retry shortly.", { code: "timeout", cause: err });
  }
  if (err instanceof TypeError && (message === "fetch failed" || message === "terminated")) {
    const cause = (err as { cause?: { code?: unknown } }).cause;
    const code = typeof cause?.code === "string" ? cause.code : null;
    return new UpstreamUnavailableError(upstream, `network error${code ? ` (${code})` : ""}; retry shortly.`, { code, cause: err });
  }
  const errno = (err as { code?: unknown } | null)?.code;
  if (err instanceof Error && typeof errno === "string" && NETWORK_ERRNO.has(errno)) {
    return new UpstreamUnavailableError(upstream, `network error (${errno}); retry shortly.`, { code: errno, cause: err });
  }
  if (err instanceof SyntaxError) {
    return new UpstreamUnavailableError(upstream, "the response did not parse.", { code: "unparseable", retryable: false, cause: err });
  }
  return err instanceof Error ? err : new Error(message);
}

/**
 * The caller's own site failed: a status it cannot be read from (a 5xx or
 * 408, or any other non-block status; see targetStatusUnavailable), a timeout, a network error,
 * a host name that does not resolve (not retryable) or a redirect loop (not
 * retryable). Still unbilled, but worded as the target's failure ("URL returned
 * HTTP 5", "URL did not answer"), which the breaker's USER_INPUT_ERROR_PATTERNS
 * in lib/circuit-breaker.ts recognise, as for url-to-markdown: one caller's
 * broken site retried three times must not suspend the capability for
 * everyone (PR #1015 review). Every error it builds carries `targetFault`, so
 * it does not count against the capability's quality floor either (PR #1018
 * review, S1), except a resolver that fails for now (EAI_AGAIN) and a network
 * error with no code, which stay retryable, unbilled and counted against the
 * capability (promise-audit T1 follow-up 34). Neither code says whose failure
 * it was: EAI_AGAIN is most often Strale's own resolver, but getaddrinfo also
 * returns it when the site's own nameservers fail. They are counted, as
 * isConnectionFailure and the DNS checks treat EAI_AGAIN (PR #1025 review),
 * under the fixed label TARGET_NETWORK and never the caller's host name: the
 * breaker categorises a counted failure by its message, and a host name
 * containing "403" or "gone" would read as a permanent failure and suspend
 * the capability for everyone on one call. Called by cookie-scan, page-exists,
 * port-check, og-image-check, domain-contact-extract, header-security-check
 * and domain-reputation. pricing-page-extract's `unreadablePage` keeps
 * the target wording but is deliberately not target-marked, so it counts
 * against that capability. Anything else passes through as fetchUnavailable
 * leaves it.
 */
/**
 * The upstream named for a failure targetUnavailable counts against the
 * capability. A fixed phrase, never the caller's input, so the breaker's
 * categorizeFailureReason reads only Strale's own words.
 */
export const TARGET_NETWORK = "the network path to the requested site";

/**
 * The caller's site answered a status the capability cannot read a page from,
 * after the caller has refused the block statuses (assertNotBlockStatus):
 *
 * - a 5xx or 408: the site failing for now, retryable;
 * - another 4xx (404, 410, 400, ...): the site's own answer about that URL,
 *   not retryable;
 * - a 1xx or a 3xx that was not followed (no usable Location): not retryable,
 *   and the status goes on `code` only, as page-exists does.
 *
 * Every one is the caller's target (`targetFault`), so it is unbilled and
 * never reaches the breaker or the quality floor. The wording also opens with
 * "URL returned HTTP" or "URL did not answer", which the breaker's
 * USER_INPUT_ERROR_PATTERNS recognise if the message ever reaches it by string
 * alone (promise-audit T1 follow-up 39). Before, domain-contact-extract and
 * og-image-check threw a plain error naming the caller's host and the status,
 * which was counted: a homepage answering 404 or 301 read as endpoint_gone or
 * permanent_move and suspended the capability for everyone on one call.
 */
function targetStatusUnavailable(site: string, status: number): UpstreamUnavailableError {
  const code = `HTTP ${status}`;
  if (status >= 500 || status === 408) {
    const what = status === 408 ? "the site timed out the request" : "a server error on the site itself";
    return new UpstreamUnavailableError(site, `URL returned HTTP ${status}, ${what}; retry later.`, {
      code,
      retryable: true,
      targetFault: true,
    });
  }
  if (status >= 400) {
    return new UpstreamUnavailableError(site, `URL returned HTTP ${status}, a client error status, so there was no page to read.`, {
      code,
      // Today's callers refuse a 429 first (assertNotBlockStatus); this guards a future caller.
      retryable: status === 429,
      targetFault: true,
    });
  }
  return new UpstreamUnavailableError(site, "URL did not answer with a page (a redirect without a usable location, or an informational status).", {
    code,
    retryable: false,
    targetFault: true,
  });
}

export function targetUnavailable(site: string, failure: number | unknown): Error {
  if (typeof failure === "number") return targetStatusUnavailable(site, failure);
  // safe-fetch reports a redirect loop as a plain Error. It is the caller's
  // site, not ours and not an upstream we depend on (PR #1015 delta review).
  if (failure instanceof Error && failure.message.startsWith("Too many redirects")) {
    return new UpstreamUnavailableError(site, "URL did not answer (it kept redirecting).", {
      code: "redirect loop",
      retryable: false,
      cause: failure,
      targetFault: true,
    });
  }
  const err = fetchUnavailable(site, failure);
  if (!(err instanceof UpstreamUnavailableError)) return err;
  // A resolver failing for now (EAI_AGAIN) and a network error with no code
  // do not say whose failure it was, so they are counted against the
  // capability (promise-audit T1 follow-up 34), under TARGET_NETWORK: a
  // counted failure's message reaches the breaker, and the caller's host name
  // must not (see the docstring). An UpstreamUnavailableError passed in keeps
  // the handling below.
  if (err !== failure && (err.code === "EAI_AGAIN" || err.code === null)) {
    const detail = `network error${err.code ? ` (${err.code})` : ""}; retry shortly.`;
    return new UpstreamUnavailableError(TARGET_NETWORK, detail, { code: err.code, retryable: err.retryable, cause: failure });
  }
  // A name the resolver says does not resolve will not start resolving on a
  // retry (Node reports NXDOMAIN and NODATA alike as ENOTFOUND).
  if (err.code === "ENOTFOUND") {
    return new UpstreamUnavailableError(site, "URL did not answer (ENOTFOUND): its host name does not resolve.", {
      code: err.code,
      retryable: false,
      cause: failure,
      targetFault: true,
    });
  }
  if (!err.retryable) {
    return new UpstreamUnavailableError(site, `URL did not answer with a readable response (${err.code ?? "error"}).`, {
      code: err.code,
      retryable: false,
      cause: failure,
      targetFault: true,
    });
  }
  return new UpstreamUnavailableError(site, `URL did not answer (${err.code ?? "network error"}); retry later.`, {
    code: err.code,
    retryable: true,
    cause: failure,
    targetFault: true,
  });
}

