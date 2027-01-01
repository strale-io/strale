/**
 * Every reason an address can fail, in words for the person who sent it. The
 * shared code's own messages are written for another product, so they are never
 * shown: an error is recognised by its class and code and given one of these.
 */
import { ResourceLimitError } from "../../apps/api/src/lib/resource-limits.js";
import { SiteAccessRefusedError } from "../../apps/api/src/lib/site-access.js";
import { TOS_REFUSAL_MARKER } from "../../apps/api/src/lib/tos-blocklist.js";
import { UpstreamUnavailableError } from "../../apps/api/src/lib/upstream-result.js";
import { UrlValidationError } from "../../apps/api/src/lib/url-validator.js";

export const FAILURES = {
  invalid_address: "This is not a valid web address. Use one such as https://example.com/page.",
  not_public_address: "This address is not on the public internet, so it is not opened.",
  site_not_allowed: "This site's terms do not allow automated access, so it is not opened.",
  blocked_by_robots_txt: "The site's robots.txt does not allow automated visits to this page.",
  robots_txt_unreadable: "The site's robots.txt could not be read, so the page was not opened. Try again later.",
  site_refused: "The site refused the visit or asks for a login.",
  bot_check_page: "The site answered with a bot check instead of the page.",
  not_found: "The page does not exist.",
  http_error: "The site answered with an error instead of the page.",
  not_a_web_page: "The address returns a file or data, not a web page.",
  unsupported_port: "This tool only checks sites on the standard ports, 80 and 443.",
  too_large: "The page is larger than this tool reads.",
  too_many_redirects: "The address keeps redirecting.",
  host_not_found: "The host name does not exist or has no address.",
  timeout: "The site did not answer in time.",
  no_connection: "No connection could be made to the site.",
  certificate_error: "The site's certificate is not accepted, so no secure connection was made.",
  no_readable_text: "The HTML holds almost no text. The page may need JavaScript or a login to show its content.",
  too_complex: "The page's HTML is too large or too complex to convert.",
  page_too_heavy: "The page was still loading or busy when the time for it ended, so it was not scored.",
  page_not_measurable: "This could not be opened as a web page, so it was not scored. It may be missing, empty or a file.",
  check_failed: "The check did not finish because of a problem in this tool, not on the site. Try the address again.",
  not_started: "The run ended before this address was checked.",
} as const;

export type FailureCode = keyof typeof FAILURES;

/** A failure a tool names itself. `detail` is added to the fixed text and must hold nothing from the site. */
export class Failure extends Error {
  constructor(readonly code: FailureCode, readonly detail?: string) {
    super(detail ? `${FAILURES[code]} ${detail}` : FAILURES[code]);
    this.name = "Failure";
  }
}

/** What is wrong with a certificate, by the code Node gives. */
const CERTIFICATE: Record<string, string> = {
  CERT_HAS_EXPIRED: "It has expired.",
  CERT_NOT_YET_VALID: "It is not valid yet.",
  ERR_TLS_CERT_ALTNAME_INVALID: "It is for another host name.",
  DEPTH_ZERO_SELF_SIGNED_CERT: "It is self-signed.",
  SELF_SIGNED_CERT_IN_CHAIN: "Its chain ends in a self-signed certificate.",
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: "The server does not send the whole chain.",
  UNABLE_TO_GET_ISSUER_CERT: "The server does not send the whole chain.",
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: "The server does not send the whole chain, or its issuer is not trusted.",
  CERT_REVOKED: "It was revoked.",
};
const NO_HOST = new Set(["ENOTFOUND", "ENODATA", "EBADNAME"]);
const TIMEOUT = new Set(["timeout", "ETIMEDOUT", "ETIMEOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

/** The error, what caused it, and so on; undici wraps the useful one in "fetch failed". */
function* chainOf(err: unknown): Generator<Error & { code?: unknown }> {
  let current = err;
  for (let depth = 0; depth < 5 && current instanceof Error; depth++) {
    yield current;
    current = current.cause;
  }
}

export function httpFailure(status: number): Failure {
  if (status === 404 || status === 410) return new Failure("not_found", `(HTTP ${status})`);
  if ([401, 403, 407, 429].includes(status)) return new Failure("site_refused", `(HTTP ${status})`);
  return new Failure("http_error", `(HTTP ${status})`);
}

function byRefusal({ block }: SiteAccessRefusedError): Failure {
  switch (block.kind) {
    case "http": return httpFailure(block.status);
    case "challenge": return new Failure("bot_check_page");
    case "robots_disallow": return new Failure("blocked_by_robots_txt");
    case "robots_unavailable": return new Failure("robots_txt_unreadable");
  }
}

/** The failure for one of Node's error codes, or null for a code that says nothing about the site. */
export function byCode(code: string): Failure | null {
  const status = /^HTTP (\d{3})$/.exec(code);
  if (status) return httpFailure(Number(status[1]));
  if (code === "ESSRFBLOCKED") return new Failure("not_public_address");
  if (code === "ERR_INVALID_URL") return new Failure("invalid_address");
  if (code === "redirect loop") return new Failure("too_many_redirects");
  if (code === "page_load_timeout" || code === "out_of_memory") return new Failure("page_too_heavy");
  if (code === "browser_not_supported") return new Failure("page_not_measurable");
  if (NO_HOST.has(code)) return new Failure("host_not_found");
  if (TIMEOUT.has(code)) return new Failure("timeout");
  if (code in CERTIFICATE) return new Failure("certificate_error", CERTIFICATE[code]);
  if (code.startsWith("ERR_SSL_") || code === "EPROTO") return new Failure("no_connection", "The secure connection failed.");
  if (/^(?:E[A-Z]+|UND_ERR_SOCKET)$/.test(code)) return new Failure("no_connection");
  return null;
}

/** Words in the shared code's plain errors. Checked last, and only for errors without a class or code of their own. */
const BY_MESSAGE: Array<[RegExp, FailureCode]> = [
  [/must be a page Lighthouse can load/, "page_not_measurable"],
  [/^Too many redirects/, "too_many_redirects"],
  [/\bHTTP 4(?:04|10)\b/, "not_found"],
  [/\bHTTP [45]\d\d\b/, "http_error"],
  [/PDF file|points to an image|JSON data|not a web page|must be an HTML page/, "not_a_web_page"],
  [/almost no readable text|returned no readable content|empty page/, "no_readable_text"],
  [/^Invalid URL|must be a valid web address|is not a valid URL/, "invalid_address"],
  [/must be \d+ characters or less/, "invalid_address"],
  [/took too long|timed out/, "timeout"],
  [/does not exist or has no DNS records/, "host_not_found"],
  [/^Could not connect|^fetch failed$/, "no_connection"],
];

/** The converter's own limits; every other limit is one on size. */
const BY_LIMIT: Record<string, FailureCode> = {
  HtmlTooComplexError: "too_complex",
  ConversionBusyError: "check_failed",
  ConversionCallerCooldownError: "check_failed",
};

/** The reason to show for any error a check throws. Nothing from the error's own text is passed on. */
export function toFailure(err: unknown): Failure {
  const chain = [...chainOf(err)];
  for (const error of chain) {
    if (error instanceof Failure) return error;
    if (error instanceof SiteAccessRefusedError) return byRefusal(error);
    if (error instanceof ResourceLimitError) return new Failure(BY_LIMIT[error.name] ?? "too_large");
    if (error instanceof UrlValidationError) {
      return new Failure(/restricted/.test(error.message) ? "not_public_address" : "invalid_address");
    }
    if (error.message.includes(TOS_REFUSAL_MARKER)) return new Failure("site_not_allowed");
  }
  // The deepest code says most: CERT_HAS_EXPIRED under "fetch failed".
  for (const error of chain.reverse()) {
    const failure = typeof error.code === "string" ? byCode(error.code) : null;
    if (failure) return failure;
    if (error instanceof AggregateError) {
      for (const inner of error.errors as Array<{ code?: unknown }>) {
        const reason = typeof inner?.code === "string" ? byCode(inner.code) : null;
        if (reason) return reason;
      }
    }
    if (error.name === "TimeoutError" || error.name === "AbortError") return new Failure("timeout");
  }
  for (const error of chain) {
    if (error instanceof UpstreamUnavailableError && error.targetFault) return new Failure("no_connection");
    const match = BY_MESSAGE.find(([pattern]) => pattern.test(error.message));
    if (match) return new Failure(match[1]);
  }
  return new Failure("check_failed");
}
