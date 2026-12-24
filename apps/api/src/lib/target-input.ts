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
 * A bare lowercase hostname from a domain or URL as typed: scheme, credentials,
 * path, query, fragment, port, trailing dots and a leading `www.` removed.
 * Returns the empty string when the value cannot hold one hostname: empty,
 * longer than a URL or a hostname may be, or spread over several lines.
 * Otherwise it does not validate.
 */
export function toBareHost(raw: string): string {
  let v = String(raw ?? "").trim();
  if (v.length > MAX_URL_CHARS || /[\r\n\u2028\u2029]/.test(v)) return "";
  v = v.toLowerCase().replace(HAS_SCHEME, "").replace(/^\/\//, "");
  const rest = v.search(/[/?#]/);
  if (rest !== -1) v = v.slice(0, rest);
  v = v.slice(v.indexOf("@") + 1);
  v = v.replace(/:\d*$/, "");
  let end = v.length;
  while (end > 0 && v[end - 1] === ".") end--;
  v = v.slice(0, end).replace(/^www\./, "");
  return v.length > MAX_HOSTNAME_CHARS ? "" : v;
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
