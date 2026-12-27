/**
 * The links on a page that may lead to the site's own terms or privacy policy.
 *
 * Links to the site's own registrable domain are its own. A link elsewhere
 * counts only when the page has none of its own (some policies are hosted by a
 * supplier), and never when it is a third party's notice, such as the Google
 * links under a reCAPTCHA form.
 */
import { getDomain } from "tldts";
import { livePage, openTags, textOf } from "./html-tags.js";

const NOTICE_DOMAINS = new Set([
  "facebook.com", "instagram.com", "linkedin.com", "twitter.com", "x.com", "youtube.com", "cloudflare.com", "hcaptcha.com",
]);
// Not all of google.com: a small company's own policy can live on sites.google.com or docs.google.com.
const NOTICE_HOSTS = new Set(["google.com", "www.google.com", "policies.google.com", "support.google.com", "tools.google.com"]);

const siteOf = (host: string) => getDomain(host, { allowPrivateDomains: true }) ?? host;

const withoutWww = (host: string) => host.replace(/^www\./, "");

/**
 * Absolute addresses of the matching links, in page order. `matches` is given
 * the part of the address that can tell pages apart: path, query and fragment,
 * and the host only when it is not the page's own, so that on privacy.example
 * not every link is a privacy link.
 */
export function policyLinks(html: string, pageUrl: string, matches: (where: string, text: string) => boolean): string[] {
  const pageHost = new URL(pageUrl).hostname;
  const site = siteOf(pageHost);
  const own = new Set<string>();
  const elsewhere = new Set<string>();
  for (const tag of openTags(livePage(html), "a")) {
    const href = tag.attr("href");
    if (!href || href.startsWith("#") || !URL.canParse(href, pageUrl)) continue;
    const address = new URL(href, pageUrl);
    if (address.protocol !== "http:" && address.protocol !== "https:") continue;
    const host = withoutWww(address.hostname) === withoutWww(pageHost) ? "" : address.hostname;
    const where = host + address.pathname + address.search + address.hash;
    if (!matches(where, textOf(tag.inner(), " "))) continue;
    const linkSite = siteOf(address.hostname);
    if (linkSite === site) own.add(address.href);
    else if (!NOTICE_DOMAINS.has(linkSite) && !NOTICE_HOSTS.has(address.hostname)) elsewhere.add(address.href);
  }
  return [...(own.size ? own : elsewhere)];
}
