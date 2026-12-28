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
 * Absolute addresses of the matching links, in groups: one per test that any
 * link passed, the best test first, in page order within a group. A link counts
 * for the first test it passes. A test is given the part of the address that can
 * tell pages apart: path, query and fragment, and the host only when it is not
 * the page's own, so that on privacy.example not every link is a privacy link.
 */
export function policyLinks(html: string, pageUrl: string, ...tests: Array<(where: string, text: string) => boolean>): string[][] {
  const pageHost = new URL(pageUrl).hostname;
  const site = siteOf(pageHost);
  const own = tests.map(() => new Set<string>());
  const elsewhere = tests.map(() => new Set<string>());
  for (const tag of openTags(livePage(html), "a")) {
    const href = tag.attr("href");
    if (!href || href.startsWith("#") || !URL.canParse(href, pageUrl)) continue;
    const address = new URL(href, pageUrl);
    if (address.protocol !== "http:" && address.protocol !== "https:") continue;
    const host = withoutWww(address.hostname) === withoutWww(pageHost) ? "" : address.hostname;
    const where = host + address.pathname + address.search + address.hash;
    const text = textOf(tag.inner(), " ");
    const rank = tests.findIndex((matches) => matches(where, text));
    if (rank < 0) continue;
    const linkSite = siteOf(address.hostname);
    if (linkSite === site) own[rank]!.add(address.href);
    else if (!NOTICE_DOMAINS.has(linkSite) && !NOTICE_HOSTS.has(address.hostname)) elsewhere[rank]!.add(address.href);
  }
  const groups = own.some((links) => links.size) ? own : elsewhere;
  return groups.filter((links) => links.size).map((links) => [...links]);
}
