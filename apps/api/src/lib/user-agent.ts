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
 * - STRALE_LIGHTHOUSE_USER_AGENTS are what page-speed-test's browser sends:
 *   STRALE_USER_AGENT, with the word "Mobile" for a phone test, so a site that
 *   serves phones another page can. It names no browser and no device.
 * - straleCapabilityUserAgent names a tool's page for the two executors that
 *   fetch pages on a customer's behalf and say why.
 */
export const STRALE_SITE_URL = "https://strale.io";

export const STRALE_USER_AGENT = `Mozilla/5.0 (compatible; StraleBot/1.0; +${STRALE_SITE_URL})`;

export const STRALE_LIGHTHOUSE_USER_AGENTS = {
  mobile: `${STRALE_USER_AGENT} Mobile`,
  desktop: STRALE_USER_AGENT,
} as const;

export const STRALE_REGISTRY_USER_AGENT = `Strale/1.0 (+${STRALE_SITE_URL})`;

export function straleCapabilityUserAgent(slug: string, purpose: string): string {
  return `StraleBot/1.0 (+${STRALE_SITE_URL}/capabilities/${slug}; ${purpose})`;
}
