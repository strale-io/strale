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

/** What is left of a domain or URL without its scheme, credentials, path, query and fragment. */
function hostPart(raw: string): string {
  let v = String(raw ?? "").trim();
  if (v.length > MAX_URL_CHARS || /[\r\n\u2028\u2029]/.test(v)) return "";
  v = v.replace(HAS_SCHEME, "").replace(/^\/\//, "");
  const rest = v.search(/[/?#]/);
  if (rest !== -1) v = v.slice(0, rest);
  return v.slice(v.indexOf("@") + 1);
}

/** Cuts the port from `host:port` and `[v6]:port`. A bare IPv6 address has no port to cut. */
function withoutPort(host: string): string {
  const colon = host.lastIndexOf(":");
  const hostEnds = host.startsWith("[") ? host[colon - 1] === "]" : host.indexOf(":") === colon;
  return colon !== -1 && hostEnds && /^\d*$/.test(host.slice(colon + 1)) ? host.slice(0, colon) : host;
}

/**
 * A bare lowercase hostname from a domain or URL as typed: scheme, credentials,
 * path, query, fragment, port, trailing dots and a leading `www.` removed.
 * Returns the empty string when the value cannot hold one hostname: empty,
 * longer than a URL or a hostname may be, or spread over several lines.
 * Otherwise it does not validate.
 */
export function toBareHost(raw: string): string {
  let v = withoutPort(hostPart(raw)).toLowerCase();
  let end = v.length;
  while (end > 0 && v[end - 1] === ".") end--;
  v = v.slice(0, end).replace(/^www\./, "");
  return v.length > MAX_HOSTNAME_CHARS ? "" : v;
}

/**
 * The same host as typed: in its own letter case and with its port, `www.` and
 * trailing dots, for a tool where one of those changes the answer. Empty when
 * {@link toBareHost} is.
 */
export function toTypedHost(raw: string): string {
  return toBareHost(raw) && hostPart(raw);
}

/** The host one of the two readers returned; a refusal, unbilled, when the value held none. */
export function requireHost(host: string, field = "domain"): string {
  if (host) return host;
  throw inputRefusal(`'${field}' must be one domain name or URL: a host is required.`, field, `Send '${field}' as a DNS hostname such as example.com.`);
}
