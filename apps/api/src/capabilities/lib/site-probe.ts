/**
 * Shared by the tools whose product is "does this site answer?"
 * (uptime-check, api-health-check). They charge for "no, and here is why", so
 * they must only say it when it is true of the site. A request Strale never
 * sent, or a failure on Strale's side, is thrown instead, which is not charged.
 */
import { inputRefusal, isCapabilityRefusal } from "../../lib/capability-refusal.js";
import { ssrfBlocked } from "../../lib/upstream-result.js";
import { SiteAccessRefusedError } from "../../lib/site-access.js";
import { UrlValidationError } from "../../lib/url-validator.js";

/** Ports fetch refuses to connect to (the Fetch standard's "bad port" list). site-probe.test.ts compares it with the running Node. */
export const BLOCKED_PORTS: ReadonlySet<number> = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79, 87, 95, 101, 102, 103, 104, 109, 110,
  111, 113, 115, 117, 119, 123, 135, 137, 139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061,
  6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080,
]);

/** Refuse a URL that fetch would never send, before any request, naming what to change. */
export function assertSendable(url: string, credentialsFix = "Send 'url' without the user name and password (everything before the @)."): void {
  if (!URL.canParse(url)) {
    throw inputRefusal("'url' must be a complete web address.", "url", "Send 'url' as an address such as https://example.com/path.");
  }
  const { username, password, port } = new URL(url);
  if (username || password) {
    throw inputRefusal("'url' must be an address without a user name or password.", "url", credentialsFix);
  }
  if (BLOCKED_PORTS.has(Number(port))) {
    throw inputRefusal(
      `'url' must be an address on a port web requests may use; port ${port} is reserved for another service.`,
      "url",
      "Send 'url' with the port the website answers on, or without a port for the standard one.",
    );
  }
}

const HTTP_TOKEN = /^[A-Z0-9!#$%&'*+.^_`|~-]+$/;
/** Methods fetch refuses to send. */
const UNSENDABLE_METHODS = new Set(["CONNECT", "TRACE", "TRACK"]);

/** The method to send, or a refusal before any request that does not repeat what was sent. */
export function readMethod(value: unknown): string {
  if (value === undefined || value === null) return "GET";
  const method = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!HTTP_TOKEN.test(method) || UNSENDABLE_METHODS.has(method)) {
    throw inputRefusal(
      "'method' must be an HTTP method such as GET or HEAD.",
      "method",
      "Send 'method' as GET or HEAD, or omit it for GET.",
    );
  }
  return method;
}

/** Headers the connection sets itself and refuses from a caller. site-probe.test.ts compares them with the running undici. */
export const CONNECTION_HEADERS: ReadonlySet<string> = new Set(["expect", "keep-alive", "transfer-encoding", "upgrade"]);

/**
 * The caller's headers as they can be sent, or a refusal before any request
 * that names the entry by its place and never repeats it: a header can hold a key.
 * Content-Length is left out once checked, because fetch adds its own.
 */
export function readHeaders(value: unknown, body: string | undefined): Record<string, string> {
  const entries = value === undefined || value === null ? [] : Object.entries(value);
  if (entries.length > 0 && (typeof value !== "object" || Array.isArray(value))) {
    throw inputRefusal("'headers' must be an object of header names and values.", "headers", "Send 'headers' as an object such as {\"Accept\": \"application/json\"}.");
  }
  const sendable: Record<string, string> = {};
  for (const [i, [name, raw]] of entries.entries()) {
    let sent: string | null = null;
    try {
      sent = new Headers([[name, String(raw)]]).get(name);
    } catch {
      // degraded-ok: a name or value Headers does not take stays null and is refused below, without the text.
    }
    if (sent === null || /[^\t\x20-\x7e\x80-\xff]/.test(sent)) {
      throw inputRefusal(
        `'headers' must be names and values HTTP allows; entry ${i + 1} has a character it does not, such as a space in the name or a line break in the value.`,
        "headers",
        "Send 'headers' with names made of letters, digits and hyphens, and values on one line.",
      );
    }
    const lower = name.toLowerCase();
    if (CONNECTION_HEADERS.has(lower)) {
      throw inputRefusal(
        "'headers' must be without Expect, Keep-Alive, Transfer-Encoding and Upgrade, which belong to the connection.",
        "headers",
        "Send 'headers' without Expect, Keep-Alive, Transfer-Encoding and Upgrade.",
      );
    }
    if (lower === "content-length") {
      if (!/^\d+$/.test(sent) || (body !== undefined && Number(sent) !== Buffer.byteLength(body))) {
        throw inputRefusal(
          "'headers' must be without a Content-Length that differs from the length of the body.",
          "headers",
          "Send 'headers' without Content-Length; it is worked out from the body.",
        );
      }
      continue;
    }
    sendable[name] = sent;
  }
  return sendable;
}

/** The refusal to throw when a failed request says nothing about the site, or null. See also couldNotAsk. */
export function refusalFor(err: unknown): Error | null {
  if (isCapabilityRefusal(err)) return err as Error;
  // Strale's refusal of a private address or another scheme, whether it came
  // from the URL check or from the connection itself (a name that changed its
  // address in between).
  if (err instanceof UrlValidationError || ssrfBlocked(err)) {
    return inputRefusal(
      "'url' must be a public http or https address, and so must every address it redirects to; this one leads to a restricted address or another scheme.",
      "url",
      "Send a 'url' that is public and does not redirect to a private or internal address.",
    );
  }
  const { message, code, cause } = (err ?? {}) as { message?: string; code?: unknown; cause?: { message?: string } };
  // The site answered with a redirect no request can be made for. The caller's
  // URL was checked by assertSendable, so these can only come from a redirect.
  if (code === "ERR_INVALID_URL" || /URL that includes credentials/.test(message ?? "") || cause?.message === "bad port") {
    return inputRefusal(
      "'url' must be an address whose redirects can be followed; this one redirects to an address that is malformed, contains a user name or password, or uses a blocked port.",
      "url",
      "Send 'url' as the address the redirect should lead to.",
    );
  }
  return null;
}

/** Name lookups that failed without saying whether the name exists. ETIMEOUT is a lookup without an answer; ETIMEDOUT is a connection. */
const LOOKUP_CODES: ReadonlySet<string> = new Set(["EAI_AGAIN", "EAI_FAIL", "ETIMEOUT"]);
/** No route from here to the site's address, such as an IPv6-only site from a network without IPv6. */
const NO_ROUTE_CODES: ReadonlySet<string> = new Set(["ENETUNREACH", "EAFNOSUPPORT", "EADDRNOTAVAIL"]);
/** Strale's own machine had no connection to give (sockets, memory, network down, not permitted), whatever the site. */
const OWN_MACHINE_CODES: ReadonlySet<string> = new Set(["EMFILE", "ENFILE", "ENOBUFS", "ENOMEM", "ENETDOWN", "EPERM", "EACCES"]);
const NOT_THE_SITE = (code: string) => LOOKUP_CODES.has(code) || NO_ROUTE_CODES.has(code) || OWN_MACHINE_CODES.has(code);

/**
 * The failure codes in an error: its own or its cause's. A site with several
 * addresses gives one code per address tried (an AggregateError, whose own
 * code is only that of the first); "" for an attempt without a code.
 */
function failures(err: unknown): Array<{ code: string; address: string }> {
  const read = (e: unknown) => {
    const { code, address } = (e ?? {}) as { code?: unknown; address?: unknown };
    return { code: typeof code === "string" ? code : "", address: typeof address === "string" ? address : "" };
  };
  for (const e of [err, (err as { cause?: unknown } | null)?.cause]) {
    const { errors } = (e ?? {}) as { errors?: unknown };
    if (Array.isArray(errors) && errors.length > 0) return errors.map(read);
    if (read(e).code) return [read(e)];
  }
  return [];
}
const failureCodes = (err: unknown) => failures(err).map(({ code }) => code);

export interface CouldNotAsk {
  detail: string;
  code: string;
  ours: boolean;
  /** The same call fails again until the site changes; the caller is told so. */
  final: boolean;
}

/**
 * What to throw when the failure happened before the site was asked, or null.
 * That is not "down", so it is not charged and can be retried. With several
 * addresses it holds only when every attempt failed that way: one that the
 * site refused is the site's answer.
 *
 * `ours` is true only when the failure is certainly Strale's, such as a machine
 * without sockets to give, and then it counts against the tool. Otherwise the
 * code does not say whose it was: a domain whose own name servers fail, or one
 * with only IPv6 addresses, gives the same code as a fault of Strale's, and
 * these tools are asked about broken sites all day, so three calls about one
 * such domain would suspend the tool for everyone.
 *
 * Each tool throws the error itself, beside its own fetch, so that
 * target-status-accept.test.ts checks the fetch of every file that files a
 * failure as the target's.
 */
export function couldNotAsk(err: unknown): CouldNotAsk | null {
  const tried = failures(err);
  const codes = tried.map(({ code }) => code);
  if (codes.length === 0 || !codes.every(NOT_THE_SITE)) return null;
  const own = codes.find((code) => OWN_MACHINE_CODES.has(code));
  if (own) return { code: own, ours: true, final: false, detail: `Strale could not open a connection for now (${own}), so the site was not asked; retry shortly.` };
  const code = codes[0]!;
  if (LOOKUP_CODES.has(code)) return { code, ours: false, final: false, detail: "URL did not answer: its host name could not be looked up for now; retry shortly." };
  // Every address the connection was given is IPv6 and none has a route: trying again changes nothing.
  if (tried.every(({ address }) => address.includes(":"))) {
    return {
      code,
      ours: false,
      final: true,
      detail: `URL did not answer: its host has only IPv6 addresses, which Strale's network cannot reach (${code}), so the site was not asked. A site without an IPv4 address cannot be checked.`,
    };
  }
  return { code, ours: false, final: false, detail: `URL did not answer: Strale's network has no route to its address (${code}), so the site was not asked; retry shortly.` };
}

/**
 * The site's robots.txt could not be fetched at all: no connection, or no
 * answer in time. The endpoint may be down as well, so ask it before saying
 * anything. A robots.txt that answered, with a rule or with an error status,
 * is the site speaking and stays a refusal.
 */
export function robotsGaveNoAnswer(err: unknown): boolean {
  return err instanceof SiteAccessRefusedError && err.block.kind === "robots_unavailable" && err.block.status === 0;
}

/** Why the site gave no answer, without repeating any URL: one can carry a password or a token. */
export function failureText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err);
  const loop = /^Too many redirects \(>(\d+)\)/.exec(message);
  if (loop) return `the site kept redirecting (more than ${loop[1]} redirects)`;
  return message.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[url]");
}

/** failureText plus the cause: fetch says only "fetch failed", and the code of its cause says why (ENOTFOUND, CERT_HAS_EXPIRED). */
export function downReason(err: unknown): string {
  const message = failureText(err);
  if (message.includes("abort")) return "timeout";
  // Of several addresses, name the one the site answered for, not one Strale could not try.
  const cause = (err as { cause?: unknown } | null)?.cause;
  const code = cause ? failureCodes(cause).find((c) => c !== "" && !NOT_THE_SITE(c)) : undefined;
  return code ? `${message} (${code})` : message;
}
