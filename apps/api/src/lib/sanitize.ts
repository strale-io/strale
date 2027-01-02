/**
 * Sanitize failure reasons before returning them to API consumers.
 * Strips provider names, hostnames, raw error codes, and internal jargon.
 */

import { sliceStorable } from "./storable-json.js";
import { namesOurSetting, quoteCallerNames, reasonWithoutSettingNames, SETTING_FAILURE_TEXT, SETTING_FAILURE_TEXT_NOT_CHARGED } from "./settings-error-text.js";

const NETWORK_ERROR_PATTERN =
  /\b(getaddrinfo|ENOTFOUND|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EPIPE|EAI_AGAIN)\b/i;

/**
 * Strale's own fixed phrase for the caller's site not answering
 * (upstream-result.ts targetUnavailable), in words instead of a resolver or
 * socket code. The code made the canned branch below replace the whole message
 * with "Service temporarily unreachable", so a buyer whose URL has a dead host
 * name was told that Strale's service was down, and the failure digest could
 * not say whose failure it was (2026-12-15 to 12-21: meta-extract 12,
 * url-to-text 9, link-extract 6). Any other message carrying such a code still
 * takes the canned branch.
 */
const TARGET_NOT_ANSWERING = /\bURL did not answer \((ENOTFOUND|ECONNRESET|EPIPE|ECONNREFUSED|ETIMEDOUT)\)(?:: its host name does not resolve)?/g;
const TARGET_NOT_ANSWERING_WORDS: Record<string, string> = {
  ENOTFOUND: "URL did not answer, its host name does not resolve",
  ECONNRESET: "URL did not answer, the site closed the connection",
  EPIPE: "URL did not answer, the site closed the connection",
  ECONNREFUSED: "URL did not answer, the site refused the connection",
  ETIMEDOUT: "URL did not answer, the connection timed out",
};

const URL_PATTERN =
  /https?:\/\/[^\s,)]+/gi;

const HOSTNAME_PATTERN =
  /\b[a-z0-9][-a-z0-9]*\.[a-z]{2,}(?:\.[a-z]{2,})?\b/gi;

/** The beginning of a stack frame: ` at name (`. */
const STACK_FRAME_START = /(?<!\s)\s+at\s+[\w$.]+\s*\(/g;
const LINE_END = /[\r\n\u2028\u2029]/g;

/**
 * Removes each stack frame, from the space before `at` to the first `)` on the
 * line of its `(`. Reads the text once, whatever it holds.
 */
function withoutStackFrames(text: string): string {
  let out = "";
  let done = 0;
  let close = -1;
  let lineEnd = -1;
  for (const frame of text.matchAll(STACK_FRAME_START)) {
    if (frame.index < done) continue;
    const inside = frame.index + frame[0].length;
    if (close < inside) close = text.indexOf(")", inside);
    if (close === -1) break;
    if (lineEnd < inside) {
      LINE_END.lastIndex = inside;
      lineEnd = LINE_END.exec(text)?.index ?? text.length;
    }
    if (close > lineEnd) continue;
    out += text.slice(done, frame.index);
    done = close + 1;
  }
  return out + text.slice(done);
}

const PROVIDER_NAMES = [
  /\bBrowserless\b/gi,
  /\bSerper\b/gi,
  /\bAviationStack\b/gi,
  /\bCoinGecko\b/gi,
  /\bVoyage\s*AI\b/gi,
  /\b(?:Open-Meteo|MET Norway|Geoapify)\b/gi,
  /\bip-api\.com\b/gi,
];

/**
 * Hostname-shaped strings that must survive sanitization.
 *
 * The stripper exists to stop internal infrastructure hostnames leaking into
 * customer-facing errors, but it cannot tell those from a vendor name we
 * deliberately wrote into guidance. It ate one: the ToS refusal in
 * capabilities/lib/tos-blocklist.ts points callers at compliant review
 * platforms, and "Reviews.io" reached production as "[service]" — advice that
 * names nothing. Entries here are public product names appearing in authored
 * copy, never infrastructure.
 *
 * Matched case-insensitively against the WHOLE token, or a subdomain of it.
 * Substring matching was the original rule and it leaked: any hostname that
 * happened to CONTAIN an entry survived, so `mail.error.codeship.io` passed
 * through because it spells `error.code`.
 */
const HOSTNAME_ALLOWLIST = [
  "error.message",
  "error.code",
  "schema.org",
  // Compliant alternatives named by the ToS blocklist refusal messages.
  "reviews.io",
  "trustpilot.com",
  "glassdoor.com",
  "linkedin.com",
  "patents.google.com",
];

const WHOLE_HOST =
  /^(?:[\p{L}\p{N}_](?:[\p{L}\p{M}\p{N}_-]{0,61}[\p{L}\p{M}\p{N}_])?\.)+\p{L}(?:[\p{L}\p{M}\p{N}-]*[\p{L}\p{M}\p{N}])?$/u;
/**
 * Names that only exist inside a network, and code tokens that only look like a
 * host. Never shown, whoever typed them. No public site ends in one of these,
 * except rlwy.net, where our own host exposes its services. Hiding every
 * property of Node's process object has a price: each domain whose first label
 * is "process", on any ending, stays masked for its owner too.
 */
const NOT_A_PUBLIC_HOST = new RegExp(
  "\\.(?:" + [
    "internal|intranet|intra|local|localhost|localdomain|lan|home|corp|private",
    "home\\.arpa|consul|docker|svc|default|cluster|pod|rlwy\\.net",
    "js|mjs|cjs|ts|json|message|code|stack|status|headers|body|response|prototype|exports|length",
  ].join("|") + ")$|^process\\.",
);
/** A longest run of characters that can belong to a host name or an email address. */
const HOST_RUN = /[\p{L}\p{M}\p{N}_.@-]+/gu;
/** The host of a value that is a bare domain or one URL. Anchored, every part bounded. */
const VALUE_HOST = /^(?:[a-z][a-z0-9+.-]{0,30}:\/\/|\/\/)?([^\s/?#@:\\]{1,255})(?::\d{0,5})?(?=[/?#]|$)/i;

/** One email address: its domain is the caller's own too. */
const VALUE_EMAIL = /^[^\s@/?#:\\]{1,64}@([^\s@/?#:\\]{1,255})$/;
/** An input field that holds a host, by the names our tools declare: url, website, company_domain, domain2. */
const HOST_FIELD = /(?:^|_)(?:domain|host|hostname|url|uri|website|site|email)\d?$/;
/** More host fields than any tool declares (nine fields in all is the most today). */
const MAX_HOST_FIELDS = 16;

/**
 * The names reserved for documentation (RFC 2606). Nobody's service runs on
 * one, and our own refusals use them as the example of what to send:
 * `'domain' must be a hostname such as example.com.`
 */
const DOCUMENTATION_HOST = /(?:^|\.)example\.(?:com|org|net)$/;

/** A call as the caller sent it, with the input schema of the tool they called. */
export interface CallerCall {
  input: unknown;
  inputSchema: unknown;
}

/** A host in lower case, without its trailing dots. */
function plainHost(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === ".") end--;
  return text.slice(0, end).toLowerCase();
}

/**
 * Every whole host name in a text, with its position. `db.example.com`,
 * `example.com.internal` and `user@example.com` are each one run, so none of
 * them yields `example.com` as a host standing alone. The domain of an email
 * address comes with `inAddress` set.
 */
function* hostsIn(text: string): Generator<{ host: string; start: number; end: number; inAddress: boolean }> {
  for (const run of text.matchAll(HOST_RUN)) {
    const at = run[0].lastIndexOf("@") + 1;
    const host = plainHost(run[0].slice(at));
    if (host.length > 253 || !WHOLE_HOST.test(host) || NOT_A_PUBLIC_HOST.test(host)) continue;
    let end = run.index + run[0].length;
    while (text[end - 1] === ".") end--;
    yield { host, start: run.index + at, end, inAddress: at > 0 };
  }
}

/** The hosts in a text that stay readable: the caller's own, and the documentation names. */
function* readableHosts(text: string, callerHosts: ReadonlySet<string>) {
  for (const found of hostsIn(text)) {
    if (DOCUMENTATION_HOST.test(found.host) || (!found.inAddress && callerHosts.has(found.host))) yield found;
  }
}

/**
 * The hosts in a message that the caller named themselves.
 *
 * A refusal read `No DNS records found for "[service]"`: the domain the caller
 * had just asked about, hidden from them. A host counts as theirs only when it
 * is the WHOLE value of a field the tool declares for a host: as a domain, as
 * the host of one URL, or as the domain of one email address. One quoted inside
 * a longer text does not count, and neither does a field the tool does not
 * declare: it played no part in the call.
 *
 * The declared fields are looked up in the input, never the other way round.
 * The input can be megabytes with any number of fields, so it must cost a fixed
 * number of bounded looks and never become part of a pattern.
 */
function callerHostsIn(message: string, call: CallerCall | undefined): ReadonlySet<string> {
  const own = new Set<string>();
  const input = call?.input;
  const declared = (call?.inputSchema as { properties?: unknown } | null | undefined)?.properties;
  if (!input || typeof input !== "object" || !declared || typeof declared !== "object") return own;
  const candidates = new Set<string>();
  for (const { host, inAddress } of hostsIn(message)) if (!inAddress) candidates.add(host);
  if (candidates.size === 0) return own;

  for (const field of Object.keys(declared).filter((name) => HOST_FIELD.test(name)).slice(0, MAX_HOST_FIELDS)) {
    const value = Object.hasOwn(input, field) ? (input as Record<string, unknown>)[field] : undefined;
    if (typeof value !== "string" || value.length > 2048) continue;
    const text = value.trim();
    if (/\s/.test(text)) continue;
    const host = plainHost((VALUE_HOST.exec(text) ?? VALUE_EMAIL.exec(text))?.[1] ?? "");
    // dns-lookup and its neighbours drop a leading www. before they answer.
    for (const name of host.startsWith("www.") ? [host, host.slice(4)] : [host]) {
      if (candidates.has(name)) own.add(name);
    }
  }
  return own;
}

/**
 * Keys inside an audit body whose value is a failure message.
 *
 * `audit_trail` is free-form JSONB written by four different builders, so
 * there is no type to lean on, and this list is hand-maintained.
 *
 * ## What guards it, stated accurately
 *
 * An earlier version of this comment claimed a builder emitting an
 * error-bearing key outside this set was "caught at build time". That was
 * false: the only test behind the claim pinned the constant to itself, so it
 * failed when someone edited THIS set and was blind to what the builders
 * actually emit. Reviewer-found, and a claimed-but-absent guard is worse than
 * no guard.
 *
 * The real guard is `audit-key-coverage.test.ts`, which reads the builder
 * SOURCE and fails on an error-shaped key this set does not contain. It is a
 * source scan, so it sees literal keys and not computed ones — the honest
 * bound on what it can promise.
 */
const AUDIT_ERROR_KEYS = new Set(["error_message", "error"]);

/** Why a bundle stopped or was refunded. Written for the customer already, but older ones can name one of our settings. */
const AUDIT_REASON_KEYS = new Set(["reason", "refund_reason"]);

/**
 * Sanitise the failure messages inside a stored audit body, at the boundary.
 *
 * ## Why this exists at all, given the builders now sanitise
 *
 * `buildFailureAudit` sanitises when it writes, and that is the authority.
 * This is for the rows written before it did: 51 production rows carry a raw
 * `error_message`, and they cannot be rewritten, because `audit_trail` is
 * inside the integrity-chain payload and editing it would invalidate the
 * row's hash. Serving is the only place left to fix them.
 *
 * It is the same function, applied again, not a second sanitiser — and
 * `sanitizeFailureReason` is idempotent, so for anything written from now on
 * this is a no-op.
 *
 * Walks nested structures because solution audits carry `steps[].error`.
 * Leaves non-string values alone: a null error must stay null rather than
 * becoming the string "Unknown error", which is what sanitising a null would
 * produce and would be a fabricated failure on a row that had none.
 */
export function redactAuditTrail(auditTrail: unknown, depth = 0): unknown {
  // A stored body is fixed-shape and shallow, so this cannot be hit by any
  // current builder. It is here because the reachability argument depends on
  // that staying true, and an uncaught RangeError inside formatRow is a 500 on
  // a response the customer is entitled to. Reviewer-found: ~2-5k frames, and
  // a cyclic body would never terminate.
  if (depth > 64) return auditTrail;

  if (Array.isArray(auditTrail)) return auditTrail.map((v) => redactAuditTrail(v, depth + 1));
  if (!auditTrail || typeof auditTrail !== "object") return auditTrail;

  // Object.create(null), not {}. With a plain object, `out[key] = value` for
  // key === "__proto__" hits the Object.prototype accessor instead of creating
  // an own property: the key is SILENTLY DROPPED from a compliance record, and
  // the object handed to c.json gets its prototype replaced. Also reviewer-found.
  const out = Object.create(null) as Record<string, unknown>;
  for (const [key, value] of Object.entries(auditTrail as Record<string, unknown>)) {
    if (AUDIT_ERROR_KEYS.has(key) && typeof value === "string" && value !== "") {
      out[key] = sanitizeFailureReason(value);
    } else if (AUDIT_REASON_KEYS.has(key) && typeof value === "string") {
      out[key] = reasonWithoutSettingNames(value);
    } else {
      out[key] = redactAuditTrail(value, depth + 1);
    }
  }
  // Back to a normal object so JSON.stringify and downstream consumers behave.
  return { ...out };
}

/** The key set, exported so a test can prove it covers what the builders emit. */
export const AUDIT_ERROR_KEY_NAMES: readonly string[] = [...AUDIT_ERROR_KEYS];

/**
 * Everything that has to be removed before a message can face a customer.
 *
 * Extracted so it can run on EVERY path out of `sanitizeFailureReason`. It
 * used to be inline, after two early returns that skipped it entirely.
 */
function redact(input: string, callerHosts: ReadonlySet<string>): string {
  let msg = input;

  // Replace provider names
  for (const pattern of PROVIDER_NAMES) {
    msg = msg.replace(pattern, "External web service");
  }

  // Replace "upstream" in user-facing text
  msg = msg.replace(/\bupstream\s+issue/gi, "external service issue");
  msg = msg.replace(/\bupstream\b/gi, "external service");

  // Strip URLs
  msg = msg.replace(URL_PATTERN, "[service]");

  // Strip raw hostnames (but preserve common words that match the pattern)
  // Only strip if it looks like a real hostname (has dots, not just "error.message")
  const maskHostnames = (text: string) => text.replace(HOSTNAME_PATTERN, (match) => {
    // ANCHORED, not a substring test.
    //
    // `includes` let any hostname CONTAINING an allowlist entry through:
    // `mail.error.codeship.io` contains `error.code`, so an internal hostname
    // passed unredacted purely because of what it happened to spell. It also
    // meant a surviving token had no length bound, which is what the
    // truncation fix below assumed it had. Reviewer-found, both halves.
    //
    // A token now survives only if it IS an allowlisted name, or is a
    // subdomain of one - which is what "authored product name" actually means.
    const token = match.toLowerCase();
    if (HOSTNAME_ALLOWLIST.some((p) => token === p || token.endsWith(`.${p}`))) return match;
    return "[service]";
  });

  // Mask the text between the readable hosts, and leave those as they are.
  let out = "", from = 0;
  for (const { start, end } of readableHosts(msg, callerHosts)) {
    out += maskHostnames(msg.slice(from, start)) + msg.slice(start, end);
    from = end;
  }
  return out + maskHostnames(msg.slice(from));
}

/**
 * The capability-name prefix a canned message keeps, if there is one.
 *
 * `"Header Security Check — getaddrinfo ENOTFOUND ..."` keeps
 * `"Header Security Check — "` so the caller still knows which capability
 * failed. Everything before the first em-dash separator, which is an authored
 * prefix by convention and arbitrary upstream text in fact — which is exactly
 * why it has to be redacted like anything else.
 */
function namePrefix(msg: string): string {
  const dashIdx = msg.indexOf(" — ");
  return dashIdx >= 0 ? msg.slice(0, dashIdx) + " — " : "";
}

/**
 * ## Why the shape is "choose the message, then redact it"
 *
 * The two canned branches below used to `return` directly, carrying a prefix
 * captured BEFORE any stripping ran. That prefix is "everything before the
 * first ` — `" — by convention a capability name, but in fact whatever the
 * upstream error happened to start with. So
 *
 *     GET https://internal.vendor.test/x — getaddrinfo ENOTFOUND upstream
 *
 * came back as
 *
 *     GET https://internal.vendor.test/x — Service temporarily unreachable
 *
 * with the internal URL intact — the precise leak this function exists to
 * prevent, escaping through the branch that fires when an error is at its most
 * infrastructural.
 *
 * It also made the function **non-idempotent** in two independent ways: the
 * escaped prefix is stripped on a second application, and the early returns
 * skipped the collapse/truncate tail, so a prefix over 500 characters comes
 * back whole once and truncated the next time. That now matters beyond
 * tidiness: `lib/receipt/settle.ts` sanitises when building an execution
 * receipt, and a digest that depended on how many times this ran would not be
 * a commitment to anything.
 *
 * The fix is structural rather than a patch on each branch. The branches now
 * choose the *message*; redaction and normalisation run on whatever they
 * chose. A third canned branch added later cannot reintroduce this, because
 * there is no longer a path out of here that skips `redact`.
 *
 * Detection still runs on the pre-redaction text, so which branch fires is
 * unchanged — only what survives it.
 *
 * ## `call`
 *
 * Pass the call where the text goes to the caller who sent it, and a host they
 * named themselves in one of the tool's own fields stays readable ({@link callerHostsIn}). Every
 * surface that serves that caller the same failure must pass it, the receipt
 * included, or the texts differ. Leave it out on anything someone else can read
 * (audit bodies, trust pages, aggregates): then every host is masked. Passing it
 * also says that the failed call was not charged, so pass it for no other row.
 */
export function sanitizeFailureReason(raw: string | null, call?: CallerCall): string {
  if (!raw) return "Unknown error";
  if (call) raw = quoteCallerNames(raw, call.input);
  // Our own setting is the cause: nothing in the raw text helps a caller. Only
  // the call's own caller is told about the charge (settings-error-text.ts).
  if (namesOurSetting(raw)) return call ? SETTING_FAILURE_TEXT_NOT_CHARGED : SETTING_FAILURE_TEXT;

  // Strip stack traces first: they can contain both hostnames and the network
  // tokens the branches test for, and none of it should influence either.
  // A failed query of ours reads "Failed query: <SQL> params: <values>",
  // also after a prefix such as "Execution error: ", which is kept.
  let msg = withoutStackFrames(raw.replace(/Failed query: [\s\S]*/, "Our database did not answer"))
    .replace(TARGET_NOT_ANSWERING, (_, code: string) => TARGET_NOT_ANSWERING_WORDS[code]!);

  if (NETWORK_ERROR_PATTERN.test(msg)) {
    msg = `${namePrefix(msg)}Service temporarily unreachable`;
  } else if (/fetch failed/i.test(msg)) {
    msg = `${namePrefix(msg)}External service temporarily unavailable`;
  }

  const callerHosts = callerHostsIn(msg, call);
  msg = redact(msg, callerHosts);

  // Collapse multiple spaces and trim
  msg = msg.replace(/\s+/g, " ").trim();

  // Truncate on a WORD BOUNDARY.
  //
  // Cutting mid-token made the function non-idempotent, and in a way that
  // destroyed information rather than merely moving it. Hostname replacement
  // has already run by this point, so the only hostname-shaped tokens still
  // present are ALLOWLISTED ones - `reviews.io`, `patents.google.com` and the
  // rest. Split one of those across the cut and the remnant no longer matches
  // the allowlist, so a second application replaces it with `[service]`.
  //
  // That bounds the fix precisely: the longest allowlist entry is 18
  // characters, so backing the cut up to the nearest preceding space within a
  // 32-character window cannot leave a partial one. If there is no space in
  // that window the token is longer than any allowlist entry, so cutting it is
  // safe.
  //
  // Pre-existing, and unreachable in production today - no message has an
  // allowlisted token straddling offset 497 - but it is the same class as the
  // leak this PR fixes: latent is not the same as absent.
  if (msg.length > 500) {
    const hardCut = 497;
    const lastSpace = msg.lastIndexOf(" ", hardCut);
    let cut = lastSpace >= hardCut - 32 ? lastSpace : hardCut;
    // A readable host can be longer than that window: drop it whole.
    for (const { start, end } of readableHosts(msg, callerHosts)) {
      if (start < cut && cut < end) cut = start;
    }
    msg = sliceStorable(msg, cut).trimEnd() + "...";
  }

  return msg || "Unknown error";
}
