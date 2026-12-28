import { registerCapability, type CapabilityInput } from "./index.js";
import { discardBody, safeFetch } from "../lib/safe-fetch.js";
import { MAX_SCRAPED_CONTACT_BYTES, readTextTruncated } from "../lib/resource-limits.js";
import { assertTargetAllowed } from "./lib/tos-blocklist.js";
import { assertRedirectAllowed, assertRobotsAllowed } from "../lib/robots-txt.js";
import { assertNotBlockStatus, siteAccessRefusal, SiteAccessRefusedError } from "../lib/site-access.js";
import { targetUnavailable, UpstreamUnavailableError } from "../lib/upstream-result.js";
import { looksLikeJsChallenge } from "./lib/web-provider.js";
import { inputRefusal, isCapabilityRefusal } from "../lib/capability-refusal.js";
import { ROLE_PREFIXES } from "./email-validate.js";
import { straleCapabilityUserAgent } from "../lib/user-agent.js";
import { toFetchUrl } from "../lib/target-input.js";
import { livePage, openTags, textOf, type HtmlTag } from "./lib/html-tags.js";

/**
 * Domain Contact Extract — organisation-level public contact channels.
 *
 * Given a company domain, fetches that company's own public homepage
 * (and, if found, ONE linked contact page — 2 HTTP requests max, no
 * crawling) and extracts generic/role email addresses, phone numbers,
 * a postal address if detectable, the contact-page URL, and social
 * profile links.
 *
 * SCOPE BOUNDARY (do not weaken without a Decision — see the closely
 * related, currently-suspended email-pattern-discover precedent):
 *   - Input is a domain, never a person's name.
 *   - No candidate personal email addresses are generated, guessed, or
 *     permuted. Only addresses literally present in the fetched HTML
 *     are ever returned.
 *   - No employee enumeration is attempted.
 *   - Personal-looking addresses (firstname.lastname@) are NOT returned,
 *     even when the company itself published them — only their count, in
 *     `personal_addresses_withheld`. Until 2026-10-24 they were returned in
 *     `published_personal_addresses`; DEC-20261023-A puts reselling contact
 *     details about identifiable people in the never lane (item 3), and its
 *     exception covers officer facts published by statute, not contact pages.
 *
 * Zero external API cost — plain HTTP fetch + regex/JSON-LD parsing, no
 * vendor, no LLM. Every fetch goes through `safeFetch` (F-0-006 SSRF guard)
 * since `domain` is user-supplied.
 */

const USER_AGENT =
  straleCapabilityUserAgent("domain-contact-extract", "organisation contact lookup");
const FETCH_TIMEOUT_MS = 10_000;

// ReDoS-safe. The previous form was
//   /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g
// whose domain class `[a-zA-Z0-9.-]+` CONTAINS the `.` that the following
// `\.` also has to match. That overlap makes the match ambiguous, so on a
// long dot-free run the engine gives back one character at a time hunting
// for a dot — and the /g scan restarts that walk at every offset in the
// local-part. Cost is quadratic in body length: measured 28ms at 2KB,
// 479ms at 8KB, 1.9s at 16KB, 7.9s at 32KB — and this capability parses up
// to ~600KB (homepage + contact page, each capped at MAX_SCRAPED_CONTACT_BYTES).
//
// That is a remote DoS, not a slow path: the regex is synchronous, Node is
// single-threaded, and the executeWithHardTimeout guard in routes/do.ts is a
// Promise.race + setTimeout whose timer cannot fire while the event loop is
// blocked. A 5-cent x402 call against an attacker-controlled homepage of
// "a"*150000 + "@" + "b"*150000 would stall every other in-flight request,
// the health endpoint, and the scheduler.
//
// The fix removes the ambiguity: labels exclude `.`, so each `\.` is
// unambiguous and there is nothing to backtrack over. Same matches on real
// content (verified), 14ms at 32KB. Bounds follow RFC 5321 (64-char local
// part, 63-char labels).
export const EMAIL_RE = /[a-zA-Z0-9._%+-]{1,64}@(?:[a-zA-Z0-9-]{1,63}\.){1,8}[a-zA-Z]{2,24}/g;
const CONTACT_LINK_RE = /contact-us|get-in-touch|contact|kontakt/i;

/**
 * Organisational words a local part may be built from. An address is
 * returned only when EVERY token of its local part (split on ".", "-", "_")
 * is one of these or a role prefix from email-validate — `orders@`,
 * `press-team@`, `customer.service@`. Everything else is treated as a
 * person's address and withheld (DEC-20261023-A never lane, item 3).
 *
 * An allowlist, not a name detector: a first-pass version withheld only
 * `first.last@` shapes, which let `petter@`, `jdoe@`, `j.doe@` and
 * `anna-karin.svensson@` through as "role" addresses (independent review,
 * 2026-10-24). A person's address must never be the default outcome.
 */
const ORGANISATIONAL_TOKENS = new Set([
  "orders", "order", "shop", "store", "bookings", "booking", "reservations",
  "service", "services", "customer", "customers", "care", "client", "clients",
  "partners", "partner", "partnerships", "investor", "investors", "ir",
  "accounts", "accounting", "invoice", "invoices", "finance", "payments",
  "procurement", "purchasing", "privacy", "dpo", "gdpr", "data", "protection",
  "returns", "shipping", "delivery", "events", "pr", "news",
  "communications", "comms", "reception", "general", "mail", "email",
  "kontakt", "kundtjanst", "kundservice", "faktura", "ekonomi",
  "group", "desk", "line", "inbox", "requests", "request", "questions",
  "editor", "editorial", "redaktion", "recruitment", "recruiting", "talent",
  "vendors", "suppliers", "tenders", "licensing", "trust", "safety",
]);

function isOrganisationalLocalPart(localPart: string): boolean {
  const base = localPart.split("+")[0];
  if (ROLE_PREFIXES.has(base)) return true;
  const tokens = base.split(/[._-]+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((t) => ROLE_PREFIXES.has(t) || ORGANISATIONAL_TOKENS.has(t));
}

const SOCIAL_PATTERNS: Record<string, RegExp> = {
  // Company and school pages only: a team page's linkedin.com/in/<person>
  // link is a personal profile (DEC-20261023-A never lane, item 3).
  linkedin: /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/(?:company|school|showcase)\/[^\s"'<>)]+/i,
  twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^\s"'<>)]+/i,
  facebook: /https?:\/\/(?:www\.)?facebook\.com\/[^\s"'<>)]+/i,
  instagram: /https?:\/\/(?:www\.)?instagram\.com\/[^\s"'<>)]+/i,
  youtube: /https?:\/\/(?:www\.)?youtube\.com\/[^\s"'<>)]+/i,
};

/**
 * Decode JSON `\uXXXX` escape sequences into the characters they represent.
 *
 * Modern sites embed markup inside JSON payloads (Next.js flight data, inlined
 * state, script-tag JSON). In that form a `>` is not a `>` — it is the six
 * literal characters backslash, u, 0, 0, 3, e. That escaped text sits in the
 * HTML we parse, and none of our extractors understand it.
 *
 * The concrete failure: a production call for stripe.com returned
 * `role_emails: ["u003esales@stripe.com"]`. The page contained the escaped
 * form immediately before the address. EMAIL_RE's local-part class accepts
 * letters and digits but not backslashes, so the match began at the `u` of the
 * escape and swallowed `u003e` into the local part.
 *
 * This is region-dependent and was invisible locally: Railway (US East) is
 * served the escaped variant, while the same URL fetched from Sweden returns a
 * literal `>`. Decoding here — once, at the single point where fetched bytes
 * enter the capability — means every downstream extractor sees the same text
 * the browser would, regardless of which variant the origin served.
 *
 * Linear, no backtracking. Surrogate pairs decode correctly because each half
 * is converted independently and concatenated.
 */
export function decodeJsonUnicodeEscapes(s: string): string {
  if (!s.includes("\\u")) return s;
  return s.replace(/\\u([0-9a-fA-F]{4})/g, (whole, hex: string) => {
    const code = parseInt(hex, 16);
    // Leave C0 controls encoded — decoding them would inject raw control
    // characters into text we hand back to callers, and nothing we extract
    // needs them.
    return code < 0x20 ? whole : String.fromCharCode(code);
  });
}

/** Every page is read by itself: one cut short inside a script must not hide the next. */
function pageTags(pages: string[]): HtmlTag[] {
  return pages.flatMap((html) => openTags(livePage(html), "*"));
}

/** The value of an itemprop element: its content attribute, or else its text. */
function itemValues(tags: HtmlTag[], property: string): string[] {
  return tags
    .filter((tag) => tag.attr("itemprop")?.toLowerCase() === property.toLowerCase())
    .flatMap((tag) => (tag.attr("content") ?? tag.following()).trim() || []);
}

function percentDecoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    // degraded-ok: not a fetch; a tel: link with a broken escape is read as written.
    return value;
  }
}

/**
 * Phone-number extraction from AUTHORITATIVE MARKUP ONLY.
 *
 * Two sources, both of which are the page author explicitly declaring "this
 * string is a phone number": `tel:` links, and schema.org `telephone` in
 * JSON-LD or microdata. There is no free-text fallback — see the long note
 * inside the function for why one cannot work here.
 */
export function extractPhones(...pages: string[]): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const tags = pageTags(pages);

  for (const tag of tags) {
    const href = tag.attr("href");
    if (!href || !/^tel:/i.test(href)) continue;
    const num = percentDecoded(href.slice(4)).trim();
    const digits = num.replace(/[^\d]/g, "");
    if (digits.length < 7 || digits.length > 15) continue;
    if (seen.has(num)) continue;
    seen.add(num);
    results.push(num);
  }
  // Second authoritative source: schema.org `telephone`, in JSON-LD or
  // microdata. Like a tel: link, this is the site author explicitly declaring
  // "this string is a phone number" — not us inferring it from shape.
  for (const num of extractSchemaTelephones(pages.join("\n"), tags)) {
    const digits = num.replace(/[^\d]/g, "");
    if (digits.length < 7 || digits.length > 15) continue;
    if (seen.has(num)) continue;
    seen.add(num);
    results.push(num);
  }

  // DELIBERATELY NO FREE-TEXT FALLBACK.
  //
  // There used to be one: it scanned visible text for digit runs that looked
  // phone-shaped (7-15 digits, plus a leading "+" or >=2 separators). It was
  // tightened twice during onboarding — first to exclude "." so decimals and
  // version strings stopped matching, then to require real separator
  // structure — and it still shipped false positives to production on its
  // first real call. Against stripe.com it returned "72-9098-2766" and
  // "24155-3298-4"; neither digit sequence appears anywhere on the page.
  //
  // The mechanism: under our bot User-Agent the site serves different markup
  // than a browser, the read truncates at MAX_SCRAPED_CONTACT_BYTES mid-document,
  // and the heuristic reads the resulting fragment as numbers. No amount of
  // additional shape-tightening fixes that, because the input itself is
  // garbage — the heuristic is being asked to distinguish a phone number from
  // arbitrary truncated markup using only digit grouping, which is not
  // decidable.
  //
  // Returning invented contact details is strictly worse than returning none:
  // an empty `phones` array is honest and the caller can act on it, whereas a
  // plausible-looking wrong number is acted on and fails silently. On a
  // platform selling verified data, that trade is not close. If a site
  // publishes a phone number without tel: markup or schema.org, we report
  // nothing and say so in the manifest limitations.
  return results.slice(0, 10);
}

/**
 * Pull `telephone` values out of schema.org markup — JSON-LD blocks first,
 * then microdata attributes. Mirrors extractPostalAddress's approach.
 */
function extractSchemaTelephones(html: string, tags: HtmlTag[]): string[] {
  const found: string[] = [];

  const jsonLdBlocks = html.matchAll(
    /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );
  for (const block of jsonLdBlocks) {
    try {
      collectTelephoneNodes(JSON.parse(block[1]), found);
    } catch {
      // Malformed JSON-LD on the page — skip, not our job to fix their markup.
    }
  }

  found.push(...itemValues(tags, "telephone"));

  return found;
}

/** Recursively collect schema.org `telephone` string values. */
function collectTelephoneNodes(node: unknown, out: string[], depth = 0): void {
  if (depth > 4 || node == null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectTelephoneNodes(item, out, depth + 1);
    return;
  }
  const obj = node as Record<string, unknown>;
  if (typeof obj.telephone === "string" && obj.telephone.trim()) {
    out.push(obj.telephone.trim());
  }
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val && typeof val === "object") collectTelephoneNodes(val, out, depth + 1);
  }
}

/** Recursively search parsed JSON-LD for a schema.org PostalAddress node. */
function findPostalAddressNode(node: unknown, depth = 0): string | null {
  if (depth > 4 || node == null || typeof node !== "object") return null;
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findPostalAddressNode(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  const obj = node as Record<string, unknown>;
  const isPostalAddress =
    obj["@type"] === "PostalAddress" || (typeof obj.streetAddress === "string" && typeof obj.addressLocality === "string");
  if (isPostalAddress) {
    const parts = [obj.streetAddress, obj.addressLocality, obj.postalCode, obj.addressCountry].filter(
      (v): v is string => typeof v === "string" && v.trim().length > 0,
    );
    if (parts.length > 0) return parts.join(", ");
  }
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val && typeof val === "object") {
      const found = findPostalAddressNode(val, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/** Best-effort postal address: JSON-LD PostalAddress first, then schema.org itemprop microdata. */
function extractPostalAddress(...pages: string[]): string | null {
  const html = pages.join("\n");
  const jsonLdBlocks = html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi);
  for (const block of jsonLdBlocks) {
    try {
      const parsed = JSON.parse(block[1]);
      const found = findPostalAddressNode(parsed);
      if (found) return found;
    } catch {
      // Malformed JSON-LD on the page — skip, not our job to fix their markup.
    }
  }

  const tags = pageTags(pages);
  const microdataParts = ["streetAddress", "addressLocality", "postalCode", "addressCountry"]
    .flatMap((property) => itemValues(tags, property).slice(0, 1));
  if (microdataParts.length > 0) return microdataParts.join(", ");

  return null;
}

/**
 * The linked contact page's HTML, or null when the page is not there to read:
 * robots.txt disallows it, or it answers a client error such as 404 (a dead
 * link). The homepage answer is then the product, and `fetched_urls` shows
 * the contact page was not read.
 *
 * Everything else fails the call, unbilled (2026-11-06 swallowed-failures
 * audit, row 32). Before, any failure here was swallowed and the result was
 * billed with whatever the homepage alone held, usually no contacts at all,
 * which reads as "this company publishes none". A block (401, 403, 407, 429,
 * a challenge page, an unreadable robots.txt) is a refusal, as it is for the
 * homepage. A 5xx, a 408, a timeout or a network error is the caller's site
 * failing: `targetUnavailable`, unbilled and retryable, not counted against
 * this capability.
 */
async function fetchContactPage(contactPageUrl: string, hostname: string): Promise<string | null> {
  const site = `website ${hostname}`;
  let resp: Response;
  try {
    // Same origin, so this reads the verdict cached a moment ago.
    await assertRobotsAllowed(contactPageUrl);
    resp = await safeFetch(contactPageUrl, {
      headers: { "User-Agent": USER_AGENT },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
  } catch (err) {
    // degraded-ok: robots.txt disallows this one path (a redirect hop included), so the contact page may not be read; the homepage answer is returned and fetched_urls omits the contact page. Every other failure throws.
    if (err instanceof SiteAccessRefusedError && err.block.kind === "robots_disallow") return null;
    if (isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }
  if (!resp.ok) {
    await discardBody(resp, "domain-contact-extract: contact page non-2xx");
    assertNotBlockStatus(contactPageUrl, resp.status);
    if (resp.status >= 500 || resp.status === 408) throw targetUnavailable(site, resp.status);
    return null;
  }
  let html: string;
  try {
    html = decodeJsonUnicodeEscapes(await readTextTruncated(resp, MAX_SCRAPED_CONTACT_BYTES));
  } catch (err) {
    // The connection dropped or timed out mid-body.
    if (isCapabilityRefusal(err)) throw err;
    throw targetUnavailable(site, err);
  }
  if (looksLikeJsChallenge(html)) throw siteAccessRefusal(contactPageUrl, { kind: "challenge" });
  return html;
}

registerCapability("domain-contact-extract", async (input: CapabilityInput) => {
  const raw =
    (input.domain as string) ??
    (input.url as string) ??
    (input.website as string) ??
    (input.site as string) ??
    "";
  const trimmed = typeof raw === "string" ? raw.trim() : "";

  if (!trimmed || trimmed.length < 3) {
    throw new Error(
      "'domain' is required (e.g. stripe.com). domain-contact-extract accepts a company domain only — " +
        "not a person's name; it returns organisation-level contact channels, not personnel data.",
    );
  }

  let hostname: string;
  try {
    hostname = new URL(toFetchUrl(trimmed)).hostname;
  } catch {
    // Not readable as an address at all (a space in the host, a stray
    // bracket): refuse it as the caller's input, unbilled, instead of
    // fetching the raw text as a host name.
    throw inputRefusal(
      `'${trimmed}' does not look like a valid domain (e.g. stripe.com).`,
      "domain",
      "Send 'domain' as a bare company domain such as stripe.com.",
    );
  }
  hostname = hostname.replace(/^www\./i, "").toLowerCase();

  if (hostname.length < 3 || !hostname.includes(".")) {
    throw new Error(`'${trimmed}' does not look like a valid domain (e.g. stripe.com).`);
  }

  const fetchedUrls: string[] = [];
  const homepageUrl = `https://${hostname}/`;
  const site = `website ${hostname}`;
  let homepageHtml = "";

  // DEC-20260427-H / commit 87b84db: refuse ToS-prohibited targets BEFORE
  // fetching. That commit closed the "front door" on capabilities with a
  // fixed target list and explicitly named the remaining gap — "a capability
  // that accepts an arbitrary URL reaches the same hosts, so that closed the
  // front door and left the side door open." This capability takes an
  // arbitrary caller-supplied domain and fetches it with a bot User-Agent, so
  // it is exactly that side door. Throwing here also carries the refusal
  // marker, which keeps circuit-breaker.ts from counting a policy refusal as
  // a capability fault.
  assertTargetAllowed(homepageUrl);

  try {
    // DEC-20261023-A: robots.txt before the request, and a block (401/403/
    // 407/429) is a refusal rather than an error. The user agent above is
    // already an honest StraleBot one; its product token is what robots.txt
    // groups are matched on.
    await assertRobotsAllowed(homepageUrl);
    // F-0-006: user-supplied domain → safeFetch guards SSRF (validates URL,
    // re-checks resolved IP at connect time, re-validates every redirect hop).
    const resp = await safeFetch(homepageUrl, {
      headers: { "User-Agent": USER_AGENT },
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    if (!resp.ok) {
      await discardBody(resp, "domain-contact-extract: homepage non-2xx");
      assertNotBlockStatus(homepageUrl, resp.status);
      // The caller's own site: unbilled, and never counted against this
      // capability (promise-audit T1 follow-up 39).
      throw targetUnavailable(site, resp.status);
    }
    // Decode at the boundary so every extractor below sees one canonical
    // form, whichever variant the origin served this region.
    try {
      await assertRedirectAllowed(homepageUrl, resp.url);
    } catch (err) {
      await discardBody(resp, "domain-contact-extract: redirect target disallowed by robots.txt");
      throw err;
    }
    homepageHtml = decodeJsonUnicodeEscapes(await readTextTruncated(resp, MAX_SCRAPED_CONTACT_BYTES));
    if (looksLikeJsChallenge(homepageHtml)) throw siteAccessRefusal(homepageUrl, { kind: "challenge" });
    fetchedUrls.push(homepageUrl);
  } catch (err) {
    // Refusals, and the status errors built above, pass through unchanged.
    // Everything else from the homepage request is the caller's site failing,
    // as for the contact page. Before, it was rewrapped as a plain error
    // naming the host, which was counted against the capability, and the
    // breaker read a host containing "403" or "gone" as a permanent failure
    // (promise-audit T1 follow-up 39).
    if (isCapabilityRefusal(err) || err instanceof UpstreamUnavailableError) throw err;
    throw targetUnavailable(site, err);
  }

  // Locate at most one contact-page link and follow it (cap: 2 requests total).
  let contactPageUrl: string | null = null;
  let contactHtml = "";
  for (const tag of openTags(livePage(homepageHtml), "a")) {
    const href = tag.attr("href");
    if (!href) continue;
    if (!CONTACT_LINK_RE.test(href) && !CONTACT_LINK_RE.test(textOf(tag.inner()))) continue;
    try {
      const resolved = new URL(href, homepageUrl);
      if (resolved.hostname.replace(/^www\./i, "").toLowerCase() !== hostname) continue; // same-host only
      contactPageUrl = resolved.toString();
      break;
    } catch {
      // Malformed href — skip.
    }
  }

  if (contactPageUrl) {
    const page = await fetchContactPage(contactPageUrl, hostname);
    if (page !== null) {
      contactHtml = page;
      fetchedUrls.push(contactPageUrl);
    }
  }

  const combinedHtml = `${homepageHtml}\n${contactHtml}`;

  // ─── Emails: classify, never generate ─────────────────────────────────────
  const foundEmails = Array.from(
    new Set(
      (combinedHtml.match(EMAIL_RE) || [])
        .map((e) => e.toLowerCase())
        .filter((e) => e.split("@")[1] === hostname),
    ),
  );

  const roleEmails: string[] = [];
  let personalAddressesWithheld = 0;
  for (const email of foundEmails) {
    if (isOrganisationalLocalPart(email.split("@")[0])) {
      roleEmails.push(email);
    } else {
      // Anything not built from organisational words is treated as a
      // person's address: counted, never returned — see SCOPE BOUNDARY.
      personalAddressesWithheld++;
    }
  }

  const phones = extractPhones(homepageHtml, contactHtml);

  const socialLinks: Record<string, string> = {};
  for (const [platform, re] of Object.entries(SOCIAL_PATTERNS)) {
    const match = combinedHtml.match(re);
    if (match) socialLinks[platform] = match[0].replace(/["'<>)]+$/, "");
  }

  const postalAddress = extractPostalAddress(homepageHtml, contactHtml);

  return {
    output: {
      domain: hostname,
      fetched_urls: fetchedUrls,
      role_emails: roleEmails.slice(0, 20),
      personal_addresses_withheld: personalAddressesWithheld,
      phones,
      social_links: socialLinks,
      contact_page_url: contactPageUrl,
      postal_address: postalAddress,
      has_contact_page: contactPageUrl !== null,
    },
    provenance: {
      source: "domain-contact-extract:http",
      fetched_at: new Date().toISOString(),
    },
  };
});
