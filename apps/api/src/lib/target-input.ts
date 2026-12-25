import { domainToASCII } from "node:url";
import { getDomain } from "tldts";

/**
 * Shared input normalisation for tools that take a web address or a domain.
 *
 * Failed-calls review (2026-12-21): `startsWith("http")` was used to decide
 * whether a value already had a scheme. It treats the bare domain
 * `httpbin.org` as a URL ("httpbin.org" starts with "http") and sends it
 * without a scheme, and it does not see `HTTPS://Example.com`. Those calls
 * failed for a reason that was ours, then landed in the caller's column.
 *
 * Nothing here gets around a block. It only turns what a person typed into the
 * address they meant.
 */

import { inputRefusal } from "./capability-refusal.js";

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
/** `https:/example.com`, `http:example.com`: a web scheme missing its slashes. */
const WEB_SCHEME_NO_SLASHES = /^https?:(?!\/\/)/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/**
 * A fetchable URL from a URL or a bare domain. A value with a scheme keeps it,
 * lower-cased (`HTTPS://Example.com` becomes `https://Example.com`, so callers
 * that test `startsWith("https://")` see it). An http or https scheme typed
 * without its two slashes is completed by the URL parser rather than given a
 * second scheme; if the parser cannot read it, it is returned as typed (scheme
 * lower-cased) for the caller's own validation to refuse.
 */
export function toFetchUrl(raw: string): string {
  const v = String(raw ?? "").trim();
  if (!v) return v;
  const lowerScheme = (u: string) => u.replace(SCHEME, (m) => m.toLowerCase());
  if (HAS_SCHEME.test(v)) return lowerScheme(v);
  if (WEB_SCHEME_NO_SLASHES.test(v)) {
    return URL.canParse(v) ? new URL(v).href : lowerScheme(v);
  }
  return `https://${v.replace(/^\/\//, "")}`;
}

/** Longest URL a host is read from. Generous: browsers and proxies cap near this. */
export const MAX_URL_CHARS = 8192;
/** Longest DNS hostname in text form, without its trailing dot (RFC 1035). */
export const MAX_HOSTNAME_CHARS = 253;

/**
 * An http or https scheme with however many slashes follow it, as URL parsers
 * read it: `https:/example.com` and `https:///example.com` are both
 * example.com. `http:8080` is left alone: a host named http and its port.
 */
const WEB_SCHEME = /^https?:(?!\d+(?:[/\\?#]|$))[/\\]*/i;
/** All that is left of `ftp:` or `https://https://…`: a scheme, not a host with an empty port. */
const SCHEME_ONLY = /^[a-z][a-z0-9+-]*:$/i;

/**
 * What is left of a domain or URL without its scheme, credentials, path, query
 * and fragment. It cuts where a URL parser does (a backslash is a slash, the
 * last `@` ends the credentials), so it names the host that would be fetched.
 */
function hostPart(raw: string): string {
  let v = String(raw ?? "").trim();
  if (v.length > MAX_URL_CHARS || /[\r\n\u2028\u2029]/.test(v)) return "";
  const web = WEB_SCHEME.exec(v)?.[0];
  v = web ? v.slice(web.length) : v.replace(HAS_SCHEME, "").replace(/^\/\//, "");
  const rest = v.search(/[/\\?#]/);
  if (rest !== -1) v = v.slice(0, rest);
  v = v.slice(v.lastIndexOf("@") + 1);
  // With the wrong number of slashes, `https:///path` has lost its host, and
  // `https:///example.com` has not: only a full name or an address counts.
  if (web && !web.endsWith("://") && !/[.[]/.test(v)) return "";
  // A URL parser decodes `%` and refuses a space, so either would leave one
  // tool asking about two hosts, or about a name that cannot exist.
  return SCHEME_ONLY.test(v) || /[\s%]/.test(v) ? "" : v;
}

/**
 * `host:port` and `[v6]:port` in two parts, the port empty when none was typed.
 * A bare IPv6 address has no port: its last group is not one.
 */
export function splitPort(host: string): { host: string; port: string } {
  const colon = host.lastIndexOf(":");
  const hostEnds = host.startsWith("[") ? host[colon - 1] === "]" : host.indexOf(":") === colon;
  return colon !== -1 && hostEnds && /^\d*$/.test(host.slice(colon + 1))
    ? { host: host.slice(0, colon), port: host.slice(colon + 1) }
    : { host, port: "" };
}

/**
 * An IPv6 address without brackets, as the URL parser judges it, so that this
 * shared file needs no network module. The first test keeps out what the parser
 * would read as more than an address (`::1]/x`) or drop (a tab, a line break).
 * A zone (`fe80::1%eth0`) is not one: no host read here can hold a `%`.
 */
const isIpv6 = (v: string) => /^[\da-f:.]+$/i.test(v) && URL.canParse(`http://[${v}]/`);

/**
 * `[2001:db8::1]` as a socket takes it: without the brackets a URL puts around
 * it. Anything else stays as it is: `[]` cut to nothing would mean localhost.
 */
export function socketHost(host: string): string {
  const inner = host.slice(1, -1);
  return host === `[${inner}]` && isIpv6(inner) ? inner : host;
}

/**
 * A bare lowercase hostname from a domain or URL as typed: scheme, credentials,
 * path, query, fragment, port, trailing dots and a leading `www.` removed.
 * Returns the empty string when the value cannot hold one hostname: empty, a
 * scheme or `www.` alone, longer than a URL or a hostname may be, spread over
 * several lines, or with a space or a `%` in the host.
 * Otherwise it does not validate.
 */
export function toBareHost(raw: string): string {
  let v = splitPort(hostPart(raw)).host.toLowerCase();
  let end = v.length;
  while (end > 0 && v[end - 1] === ".") end--;
  v = v.slice(0, end).replace(/^www\./, "");
  return v === "www" || v.length > MAX_HOSTNAME_CHARS ? "" : v;
}

/**
 * The same host as typed: in its own letter case and with its port, `www.` and
 * trailing dots, for a tool where one of those changes the answer. Empty when
 * {@link toBareHost} is.
 */
export function toTypedHost(raw: string): string {
  return toBareHost(raw) && hostPart(raw);
}

/** The host one of the two readers returned from `raw`; a refusal, unbilled, when it held none. */
export function requireHost(host: string, field = "domain", raw = ""): string {
  if (host) return host;
  const problem = raw.trim().length > MAX_URL_CHARS
    ? `'${field}' is too long: it can have at most ${MAX_URL_CHARS} characters.`
    : `'${field}' must be one domain name or URL: a host is required.`;
  throw inputRefusal(problem, field, `Send '${field}' as a DNS hostname such as example.com.`);
}

/**
 * The domain a registry holds, from anything toBareHost reads:
 * `https://shop.example.co.uk/x` is `example.co.uk`. A registry asked about
 * the host below it answers "not registered", which is false of the domain the
 * caller means. Null for an ending on its own, an IP address or other text.
 */
export function toRegistrableDomain(raw: string): string | null {
  return getDomain(domainToASCII(toBareHost(raw)));
}
