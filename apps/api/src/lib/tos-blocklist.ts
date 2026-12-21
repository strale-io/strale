/**
 * Targets Strale will not fetch, because the site's Terms of Service forbid
 * automated access.
 *
 * ## Why this exists
 *
 * The platform already decided, site by site, that these hosts are off-limits
 * — but it enforced those decisions by deactivating the *named* capability
 * that targeted each one (`trustpilot-score`, `salary-benchmark`,
 * `employer-review-summary`, `linkedin-url-validate`, `patent-search`; see the
 * DEACTIVATED map in `../auto-register.ts`, and the trimmed PLATFORMS list in
 * `../social-profile-check.ts`).
 *
 * That is not sufficient. Capabilities which accept an *arbitrary* URL and run
 * it through Browserless or a direct fetch reach exactly the same targets, so
 * deactivating the named capability closes the front door and leaves the side
 * door open. Production bore this out: over 2026-07-20 → 2026-08-05, callers
 * sent `product-reviews-extract` 28 Trustpilot review URLs (all 403-ed) and
 * `tech-stack-detect` 19 linkedin.com domains (all *succeeded*) — i.e. the
 * platform was serving, for money, the precise automated access that
 * `linkedin-url-validate` had been deactivated for performing.
 *
 * The check belongs on the fetch path, not on the capability name. This module
 * is that single source of truth. It was written under DEC-20260428-A Tier 1
 * and DEC-20260420-H; since 2026-10-24 it implements DEC-20261023-A, the
 * risk-based data-access rule that superseded the three-tier doctrine. These
 * hosts are that rule's never lane, items 4 (platforms that forbid automated
 * access and actively enforce it) and 5 (commercial aggregators), and the
 * rule keeps this list as the only terms gate for customer-named pages.
 *
 * ## What it is not
 *
 * It is not a security control and not an SSRF guard — that is
 * `lib/url-validator.ts` / `lib/safe-fetch.ts`, which still run. This is a
 * compliance policy gate, and it is deliberately conservative: it blocks only
 * hosts the platform has already ruled on. Adding a host here is a policy
 * decision and needs a corresponding DEC entry.
 */

export interface ProhibitedTarget {
  /** Registrable host. Matches this host exactly and any subdomain of it. */
  host: string;
  /**
   * When set, only URLs whose path starts with this prefix are prohibited.
   * Used where the ruling covers one product rather than a whole domain —
   * google.com/search is ToS-prohibited for scraping, google.com is not.
   */
  pathPrefix?: string;
  /**
   * When set, matches the hostname by regex instead of exact/subdomain
   * equality — for rulings covering a domain FAMILY (google ccTLDs). `host`
   * then serves only as the display placeholder. Matches ALL subdomains —
   * hostname variation is the evasion this rule class exists to close.
   */
  hostRe?: RegExp;
  /** Concrete example hostname for hostRe rules — used by the integrity tests. */
  testHost?: string;
  /** Human-readable site name, used in the caller-facing message. */
  site: string;
  /** Governing decision. Internal provenance — never sent to callers. */
  decision: string;
  /** Caller-facing sentence naming compliant alternatives. */
  alternatives: string;
}

/**
 * The Google host family, in any market: `google.com`, `google.se`,
 * `www.google.co.uk`, `news.google.com`.
 *
 * Exported because two matchers need the same answer and a second copy
 * silently diverges ("one list, many matchers"). The DEC-20260427-H-4 rule
 * below uses it to refuse Google Search, and `serper-links.ts` uses it to
 * refuse treating a Google host as a search result's own domain. The suffix
 * is bounded to one or two short labels on purpose: a looser
 * `google(\.[a-z]+)+$` would call `google.com.phishing.example` a Google
 * host, and subdomain labels are anchored so only real labels prefix it.
 */
export const GOOGLE_HOST_RE = /^(?:[a-z0-9-]+\.)*google\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

/**
 * Amazon's shopping storefronts in every market: `amazon.com`, `amazon.de`,
 * `www.amazon.co.uk`, `smile.amazon.com`, `m.amazon.in`. Only the storefront
 * prefixes are matched, on purpose: `aws.amazon.com`, `docs.aws.amazon.com`
 * and `developer.amazon.com` are documentation, not the store, and
 * `amazonaws.com` is never matched (the label must be exactly `amazon`).
 */
export const AMAZON_STORE_HOST_RE = /^(?:(?:www|smile|m)\.)?amazon\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

/**
 * Ticketmaster in every market: `ticketmaster.com`, `www.ticketmaster.co.uk`,
 * `ticketmaster.de`. Bounded the same way as {@link GOOGLE_HOST_RE}, except
 * that the official Discovery API (`app.ticketmaster.com`) and the developer
 * portal (`developer.ticketmaster.com`) are not matched, and only those two
 * exact hosts: an official API is the preferred lane of DEC-20261023-A.
 */
export const TICKETMASTER_HOST_RE =
  /^(?!(?:app|developer)\.ticketmaster\.com$)(?:[a-z0-9-]+\.)*ticketmaster\.[a-z]{2,3}(?:\.[a-z]{2})?$/;

export const PROHIBITED_TARGETS: readonly ProhibitedTarget[] = [
  {
    host: "trustpilot.com",
    site: "Trustpilot",
    decision: "DEC-20260427-H-2",
    alternatives:
      "Supported review sources include Reviews.io, Feefo and Yotpo pages, and first-party product pages.",
  },
  {
    host: "glassdoor.com",
    site: "Glassdoor",
    decision: "DEC-20260427-H-3 / DEC-20260427-H-4",
    alternatives:
      "For salary data try the job-board-search or salary-related capabilities backed by licensed sources.",
  },
  {
    host: "linkedin.com",
    site: "LinkedIn",
    decision: "DEC-20260427-H-5",
    alternatives:
      "Use the company's own website for company data, or company-enrich for firmographics.",
  },
  {
    host: "patents.google.com",
    site: "Google Patents",
    decision: "DEC-20260427-H-1",
    alternatives: "Compliant patent sources are EPO OPS, USPTO PEDS and Lens.org.",
  },
  {
    host: "google.com",
    pathPrefix: "/search",
    site: "Google Search",
    decision: "DEC-20260427-H-4",
    alternatives: "Use the google-search capability, which runs on a licensed search API.",
  },
  {
    // Money-integrity 2026-08-12: the H-4 ruling covers Google Search, not
    // one hostname — google.se/.de/.co.uk /search were still executable
    // (product-search exploited exactly this). ccTLD family, same path rule.
    hostRe: GOOGLE_HOST_RE,
    testHost: "www.google.se",
    host: "google.<ccTLD>",
    pathPrefix: "/search",
    site: "Google Search",
    decision: "DEC-20260427-H-4",
    alternatives: "Use the google-search capability, which runs on a licensed search API.",
  },
  // Removed from social-profile-check's PLATFORMS list under DEC-20260420-H:
  // these platforms forbid automated access including existence probes.
  {
    host: "facebook.com",
    site: "Facebook",
    decision: "DEC-20260420-H",
    alternatives: "Use the organisation's own website instead.",
  },
  {
    host: "instagram.com",
    site: "Instagram",
    decision: "DEC-20260420-H",
    alternatives: "Use the organisation's own website instead.",
  },
  {
    host: "twitter.com",
    site: "X (Twitter)",
    decision: "DEC-20260420-H",
    alternatives: "Use the organisation's own website instead.",
  },
  {
    host: "x.com",
    site: "X (Twitter)",
    decision: "DEC-20260420-H",
    alternatives: "Use the organisation's own website instead.",
  },
  // DEC-20261023-A never lane, item 4: Reddit forbids automated access and is
  // litigating it (Reddit v. SerpApi / Perplexity, S.D.N.Y., 2026). Added once
  // social-profile-check stopped probing reddit.com, so this refusal cannot
  // be read there as "profile does not exist". redd.it, redditmedia.com and
  // redditstatic.com are Reddit's link, media and asset hosts.
  {
    host: "reddit.com",
    site: "Reddit",
    decision: "DEC-20261023-A",
    alternatives: "Reddit's licensed Data API is the only route; Strale does not hold a licence for it.",
  },
  {
    host: "redd.it",
    site: "Reddit",
    decision: "DEC-20261023-A",
    alternatives: "Reddit's licensed Data API is the only route; Strale does not hold a licence for it.",
  },
  {
    host: "redditmedia.com",
    site: "Reddit",
    decision: "DEC-20261023-A",
    alternatives: "Reddit's licensed Data API is the only route; Strale does not hold a licence for it.",
  },
  {
    host: "redditstatic.com",
    site: "Reddit",
    decision: "DEC-20261023-A",
    alternatives: "Reddit's licensed Data API is the only route; Strale does not hold a licence for it.",
  },
  // DEC-20261023-A never lane, item 5: commercial aggregators of registry
  // data, "even per call". Strale stopped calling both itself under
  // DEC-20260427-I; this closes the customer-URL route to them too.
  {
    host: "allabolag.se",
    site: "Allabolag",
    decision: "DEC-20261023-A",
    alternatives: "Use swedish-company-data, which reads Bolagsverket's official register.",
  },
  {
    host: "northdata.com",
    site: "North Data",
    decision: "DEC-20261023-A",
    alternatives: "Use the company-data capability for the company's country, which reads its official register.",
  },
  {
    host: "northdata.de",
    site: "North Data",
    decision: "DEC-20261023-A",
    alternatives: "Use the company-data capability for the company's country, which reads its official register.",
  },
  // DEC-20261221-B (Petter, 2026-12-21: "Yes to all of them" to blocking
  // amazon.com, Ticketmaster and equasis.org), applying the DEC-20261023-A
  // never lane. The session extended "amazon.com" to Amazon's storefronts in
  // every market and its short links, and Ticketmaster to every market.
  // - Amazon sued Perplexity over its AI shopping agent (Nov 2025); a district
  //   court enjoined the agent in March 2026, and the case status after appeal
  //   is unverified. Amazon is a platform that forbids and enforces against
  //   agent access (docs/research/2026-12-21-agentic-commerce-rules.md).
  // - Ticketmaster: reported (news source, its terms not read here) to bar bots
  //   and enforce against them (docs/research/2026-12-21-agent-verticals-screen.md).
  //   Its official API hosts (app., developer.) are not matched.
  // - Equasis: secondary sources report that its terms rule out web robots and
  //   reuse; its own terms were not read (research PR strale-io/strale#1174).
  {
    hostRe: AMAZON_STORE_HOST_RE,
    testHost: "www.amazon.de",
    host: "amazon.<market>",
    site: "Amazon",
    decision: "DEC-20261221-B",
    alternatives:
      "Use the seller's own product page, or a product-data capability backed by a licensed feed.",
  },
  {
    host: "amzn.to",
    site: "Amazon",
    decision: "DEC-20261221-B",
    alternatives:
      "Use the seller's own product page, or a product-data capability backed by a licensed feed.",
  },
  {
    host: "amzn.eu",
    site: "Amazon",
    decision: "DEC-20261221-B",
    alternatives:
      "Use the seller's own product page, or a product-data capability backed by a licensed feed.",
  },
  {
    hostRe: TICKETMASTER_HOST_RE,
    testHost: "www.ticketmaster.co.uk",
    host: "ticketmaster.<market>",
    site: "Ticketmaster",
    decision: "DEC-20261221-B",
    alternatives: "Use the event organiser's or venue's own website instead.",
  },
  {
    host: "equasis.org",
    site: "Equasis",
    decision: "DEC-20261221-B",
    alternatives:
      "Use the flag state's or classification society's own published ship register instead.",
  },
];

/**
 * Stable substring of every message {@link assertTargetAllowed} throws.
 *
 * `lib/circuit-breaker.ts` matches on this so a policy refusal does not count
 * as a capability failure — the executor worked correctly and declined a
 * target it must decline. Without it, a burst of Trustpilot calls would trip
 * the breaker and take the capability down for everyone.
 */
export const TOS_REFUSAL_MARKER = "Terms of Service prohibit automated access";

/**
 * Stable substring of every refusal `lib/site-access.ts` issues when a site
 * itself refuses the fetch: HTTP 401/403/407/429, an anti-bot challenge page,
 * or robots.txt. DEC-20261023-A ("allowed with checks" lane) requires the fetch
 * path to stop there rather than retry through another route.
 *
 * Lives here, beside {@link TOS_REFUSAL_MARKER}, because this module imports
 * nothing: `capability-refusal.ts` and the failure taxonomy can read both
 * markers without an import cycle.
 */
export const SITE_BLOCK_MARKER = "Strale stops at a site's block";

/**
 * Is this message an access-policy refusal — the blocklist declining a host,
 * or the target site declining Strale? Either way the executor worked and the
 * answer is a policy answer, not a capability fault.
 *
 * Substring rather than prefix match, like {@link TOS_REFUSAL_MARKER} always
 * was: several executors wrap fetch errors in their own sentence, and both
 * markers are Strale's own wording, which no caller-quoted text produces by
 * accident.
 */
export function isAccessPolicyRefusal(message: string): boolean {
  return message.includes(TOS_REFUSAL_MARKER) || message.includes(SITE_BLOCK_MARKER);
}

/** Normalize a possibly scheme-less input the way the executors do. */
function toUrl(rawUrl: string): URL | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    // Scheme match MUST be case-insensitive: `new URL()` and fetch()
    // normalize "HTTPS://" but a case-sensitive startsWith("http") would
    // prepend a second scheme, making the hostname parse as "https" and the
    // gate pass a prohibited host (P2 review H-1 — this one-character-class
    // defect bypassed every enforcement point).
    return new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
  } catch {
    return null;
  }
}

/**
 * The prohibited-target rule matching this URL, or null if the target is
 * allowed. An unparseable URL returns null — malformed input is the caller's
 * own validation problem, not a policy hit.
 */
export function findProhibitedTarget(rawUrl: string): ProhibitedTarget | null {
  const parsed = toUrl(rawUrl);
  if (!parsed) return null;

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");

  for (const rule of PROHIBITED_TARGETS) {
    const hostMatches = rule.hostRe
      ? rule.hostRe.test(hostname)
      : hostname === rule.host || hostname.endsWith(`.${rule.host}`);
    if (!hostMatches) continue;
    if (rule.pathPrefix && !parsed.pathname.startsWith(rule.pathPrefix)) continue;
    return rule;
  }
  return null;
}

/**
 * Throw if the URL targets a site whose ToS forbids automated access.
 *
 * Call this BEFORE any network work so a prohibited target costs no
 * Browserless render, no LLM tokens, and no wall-clock — and so the caller
 * gets a straight answer instead of the target's 403 dressed up as our error.
 */
export function assertTargetAllowed(rawUrl: string): void {
  const rule = findProhibitedTarget(rawUrl);
  if (!rule) return;

  throw new Error(
    `${rule.site} is not a supported source: its ${TOS_REFUSAL_MARKER}, so Strale does not fetch it. ` +
      `This is a policy limit rather than a transient error — retrying the same URL will not succeed. ` +
      rule.alternatives,
  );
}
