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

/**
 * A bare lowercase hostname from a domain or URL as typed: scheme, credentials,
 * path, query, fragment, port, trailing dots and a leading `www.` removed.
 * Returns the empty string for empty input; it does not validate.
 */
export function toBareHost(raw: string): string {
  let v = String(raw ?? "").trim().toLowerCase();
  v = v.replace(HAS_SCHEME, "").replace(/^\/\//, "");
  v = v.replace(/[/?#].*$/, "");
  v = v.replace(/^[^@]*@/, "");
  v = v.replace(/:\d*$/, "");
  v = v.replace(/\.+$/, "");
  v = v.replace(/^www\./, "");
  return v;
}
