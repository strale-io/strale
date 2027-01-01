// One coarse word for how a visitor reached the site, sent with a sign-up as `src`. Only our own fixed
// names: never an address, a path, a query value or a name for one visitor. Nothing is stored in the browser.
import { KNOWN_VENUES, PUBLISHED_SOURCE_TAGS, resolveDiscoverySource } from "../../../api/src/lib/discovery-source.ts";
import { campaignFromUrl, publicCampaignPath } from "./campaign.ts";

const LABELS = new Set<string>([...KNOWN_VENUES, ...PUBLISHED_SOURCE_TAGS]);
/** Came straight here, or the browser did not say from where. */
export const NO_REFERRER = "website";
const OTHER_SITE = "other-site";

const SITES: [RegExp, string][] = [
  [/^((www|m)\.)?google\.[a-z.]+$|(^|\.)(bing\.com|duckduckgo\.com|ecosia\.org|kagi\.com|startpage\.com|qwant\.com|baidu\.com|search\.brave\.com|search\.yahoo\.com)$|(^|\.)yandex\.[a-z.]+$/, "search-engine"],
  [/^t\.co$|(^|\.)(x|twitter)\.com$/, "x"],
  [/(^|\.)linkedin\.com$|^lnkd\.in$/, "linkedin"],
  [/(^|\.)reddit\.com$/, "reddit"],
  [/^news\.ycombinator\.com$/, "hacker-news"],
  [/(^|\.)youtube\.com$|^youtu\.be$/, "youtube"],
];

function siteLabel(host: string): string {
  const site = SITES.find(([pattern]) => pattern.test(host));
  if (site) return site[1];
  const venue = resolveDiscoverySource({ referer: `https://${host}` })?.tag;
  return venue && LABELS.has(venue) ? venue : OTHER_SITE;
}

/** The label for this page view: our own tag on the link, then the campaign, then the site that linked here. */
export function signupLabel(href: string, referrer: string): string {
  try {
    const url = new URL(href);
    const src = url.searchParams.get("src")?.toLowerCase();
    if (src && LABELS.has(src)) return src;
    const campaign = campaignFromUrl(href).utm_source;
    if (campaign) return campaign;
    // Some sites name themselves here instead of sending a referrer (utm_source=chatgpt.com).
    const utm = url.searchParams.get("utm_source")?.toLowerCase();
    if (utm && LABELS.has(utm)) return utm;
    if (utm && /^[a-z0-9.-]+\.[a-z]+$/.test(utm) && siteLabel(utm) !== OTHER_SITE) return siteLabel(utm);
    if (!referrer) return NO_REFERRER;
    const from = new URL(referrer);
    if (from.hostname === url.hostname || /(^|\.)strale\.(io|dev)$/.test(from.hostname)) return NO_REFERRER;
    return siteLabel(from.hostname);
  } catch { return NO_REFERRER; }
}

/** Carry the label to the next public page, so a sign-up two pages later still has it. A campaign link already carries its own. */
export function labelledLink(href: string, base: string, label: string): string {
  if (!href || href.startsWith("#") || label === NO_REFERRER || campaignFromUrl(base).utm_source) return href;
  try {
    const url = new URL(href, base);
    if (url.origin !== new URL(base).origin || !publicCampaignPath(url.pathname) || url.searchParams.has("src")) return href;
    url.searchParams.set("src", label);
    return `${url.pathname}${url.search}${url.hash}`;
  } catch { return href; }
}
