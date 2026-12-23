/**
 * The one place Strale's outbound fetch identity is written.
 *
 * Every request we make to a registry, vendor or customer-named site says who
 * we are and where to read about us. The public site is strale.io
 * (DEC-20261105-A); strale.dev redirects to it, so naming strale.dev in a
 * User-Agent points a registry operator at a retiring address.
 *
 * - STRALE_USER_AGENT (the crawler form) is re-exported by lib/site-access.ts,
 *   where its rationale lives.
 * - STRALE_REGISTRY_USER_AGENT is the short form the company-registry and
 *   open-data executors send.
 * - STRALE_LIGHTHOUSE_USER_AGENTS are what page-speed-test's browser sends: a
 *   phone or desktop browser string, so sites that serve a page by device serve
 *   the one being measured, ending in the same StraleBot name and address.
 * - straleCapabilityUserAgent names a tool's page for the two executors that
 *   fetch pages on a customer's behalf and say why.
 */
export const STRALE_SITE_URL = "https://strale.io";

export const STRALE_USER_AGENT = `Mozilla/5.0 (compatible; StraleBot/1.0; +${STRALE_SITE_URL})`;

/** Lighthouse replaces the Chrome version with that of the browser it drives. */
export const STRALE_LIGHTHOUSE_USER_AGENTS = {
  mobile: `Mozilla/5.0 (Linux; Android 11; moto g power (2022)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Mobile Safari/537.36 (compatible; StraleBot/1.0; +${STRALE_SITE_URL})`,
  desktop: `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36 (compatible; StraleBot/1.0; +${STRALE_SITE_URL})`,
} as const;

export const STRALE_REGISTRY_USER_AGENT = `Strale/1.0 (+${STRALE_SITE_URL})`;

export function straleCapabilityUserAgent(slug: string, purpose: string): string {
  return `StraleBot/1.0 (+${STRALE_SITE_URL}/capabilities/${slug}; ${purpose})`;
}
