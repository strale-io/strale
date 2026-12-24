/**
 * The language and region alternates a page states in its link tags. States
 * facts about the tags only: the alternates are not fetched.
 */
import { parseFragment } from "parse5";
import { tagAttributes, tagEnd } from "../../../lib/company-enrich/structured-metadata.js";
import type { Reading } from "./breaks.js";
import type { PageText } from "./head-values.js";
import { ISO_15924, ISO_3166_1, ISO_639_1 } from "./language-codes.js";

/** Most hreflang tags read, and most alternates returned. */
export const HREFLANG_TAG_LIMIT = 5_000;
export const ALTERNATE_LIMIT = 500;
const TAG_LENGTH_LIMIT = 8 * 1024;
export const ADDRESS_LIMIT = 2_048;
const CODE_LIMIT = 100;
const DUPLICATE_LIMIT = 100;

export type HreflangIssue =
  | "language_not_iso_639_1"
  | "script_not_iso_15924"
  | "region_not_iso_3166_1"
  | "format_not_supported"
  | "code_missing"
  | "address_missing"
  | "address_not_absolute"
  | "outside_head";

export interface HreflangReport {
  count: number;
  alternates: Array<{ language: string; url: string | null; issues: HreflangIssue[] }>;
  alternates_with_issues: number;
  x_default: boolean;
  duplicates: Array<{ language: string; times: number; distinct_addresses: number }>;
  self_reference: { found: boolean; matches: "page_address" | "canonical_url" | null } | null;
  not_checked: string;
}

export const HREFLANG_NOT_CHECKED =
  "Only link tags in the page's HTML are read. The HTTP Link header and the sitemap can state alternates too, and those are not read. " +
  "The alternates are not fetched, so whether each one links back is not checked.";

/** What is wrong with a code, by the form Google documents: language, optional script, optional region. */
export function codeIssues(code: string): HreflangIssue[] {
  if (!code) return ["code_missing"];
  if (code.toLowerCase() === "x-default") return [];
  const [language, ...rest] = code.toLowerCase().split("-");
  const issues: HreflangIssue[] = [];
  if (!/^[a-z]+$/.test(language!)) return ["format_not_supported"];
  if (!ISO_639_1.has(language!)) issues.push("language_not_iso_639_1");
  if (rest.length && /^[a-z]{4}$/.test(rest[0]!)) {
    if (!ISO_15924.has(rest.shift()!)) issues.push("script_not_iso_15924");
  }
  if (rest.length && /^(?:[a-z]{2}|\d{3})$/.test(rest[0]!)) {
    if (!ISO_3166_1.has(rest.shift()!)) issues.push("region_not_iso_3166_1");
  }
  if (rest.length) issues.push("format_not_supported");
  return issues;
}

/** An http(s) address without its fragment, or null. */
function comparable(address: string | null, base?: string): string | null {
  if (address === null || !URL.canParse(address, base)) return null;
  const url = new URL(address, base);
  url.hash = "";
  return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
}

/** An attribute's value as a browser reads it, every kind of character reference included. */
function decoded(value: string): string {
  if (!value.includes("&")) return value.trim();
  const [element] = parseFragment(`<i a="${value.replaceAll('"', "&quot;")}">`).childNodes;
  return (element && "attrs" in element ? element.attrs[0]?.value ?? value : value).trim();
}

/** Runs `visit` on each opening tag. A tag that does not end within the limit goes to `skipped`. */
function* eachTag(
  { html, lower }: PageText,
  name: string,
  visit: (tag: string, start: number) => boolean | void,
  skipped: (start: number) => void = () => {},
): Reading<void> {
  yield;
  let cursor = 0;
  for (let count = 1; ; count++) {
    if (count % 200 === 0) yield;
    const start = lower.indexOf(name, cursor);
    if (start < 0) return;
    cursor = start + name.length;
    if (!/[\s/>]/.test(lower[cursor] ?? "")) continue;
    const end = tagEnd(html, start, TAG_LENGTH_LIMIT);
    if (end < 0) {
      cursor = start + TAG_LENGTH_LIMIT;
      skipped(start);
      continue;
    }
    cursor = end + 1;
    if (visit(html.slice(start, end + 1), start) === true) return;
  }
}

const relOf = (attributes: Map<string, string>) => (attributes.get("rel") ?? "").toLowerCase().split(/\s+/);

/** Where the head ends as written: at "</head>" or at the body tag. */
function headEnd({ lower }: PageText): number {
  const ends = [lower.indexOf("</head"), lower.search(/<body[\s/>]/)].filter((at) => at >= 0);
  return ends.length ? Math.min(...ends) : lower.length;
}

/** The address that relative addresses on the page start from: its first base tag with an address, or its own. */
export function* readBase(page: PageText, pageAddress: string): Reading<string> {
  let base = pageAddress;
  yield* eachTag(page, "<base", (tag) => {
    const href = tagAttributes(tag).get("href");
    if (href === undefined) return;
    base = comparable(decoded(href), pageAddress) ?? pageAddress;
    return true;
  });
  return base;
}

/** `page` is the page without comments, scripts and styles; `base` is from readBase. */
export function* readHreflang(page: PageText, pageAddress: string, base: string, limitsReached: string[]): Reading<HreflangReport> {
  const bodyStart = headEnd(page);
  const ownAddress = comparable(pageAddress);
  const alternates: HreflangReport["alternates"] = [];
  const addresses = new Set<string>();
  const byCode = new Map<string, { language: string; times: number; addresses: Set<string> }>();
  let [count, withIssues, tags] = [0, 0, 0];
  let [xDefault, cutAddress, cutCode, skippedTag] = [false, false, false, false];
  // Read here and not taken from canonical_url, which misses some ways of writing the tag.
  let canonical: string | null = null;
  let [nextCode, nextClose] = [0, 0];

  yield* eachTag(page, "<link", (tag, start) => {
    if (canonical === null && /canonical/i.test(tag)) {
      const attributes = tagAttributes(tag);
      if (relOf(attributes).includes("canonical")) canonical = decoded(attributes.get("href") ?? "") || null;
    }
    if (!/hreflang/i.test(tag)) return;
    if (++tags > HREFLANG_TAG_LIMIT) {
      limitsReached.push(`hreflang: only the first ${HREFLANG_TAG_LIMIT.toLocaleString("en-US")} tags are read, so the counts cover those.`);
      return true;
    }
    const attributes = tagAttributes(tag);
    const hreflang = attributes.get("hreflang");
    if (hreflang === undefined) return;
    if (!relOf(attributes).includes("alternate")) return;
    // A feed in another language is a feed, and is in `feeds`.
    if (/(?:rss|atom)\+xml/i.test(attributes.get("type") ?? "")) return;

    count++;
    const language = decoded(hreflang);
    const href = decoded(attributes.get("href") ?? "");
    const address = href ? comparable(href, base) : null;
    const issues = codeIssues(language);
    if (!href) issues.push("address_missing");
    else if (!/^https?:\/\//i.test(href) || address === null) issues.push("address_not_absolute");
    if (start >= bodyStart) issues.push("outside_head");
    if (issues.length) withIssues++;

    const code = language.toLowerCase();
    if (code === "x-default") xDefault = true;
    if (address !== null) addresses.add(address);
    if (language.length > CODE_LIMIT) cutCode = true;
    if (code) {
      const seen = byCode.get(code) ?? { language: language.slice(0, CODE_LIMIT), times: 0, addresses: new Set<string>() };
      seen.times++;
      seen.addresses.add(address ?? href);
      byCode.set(code, seen);
    }
    if (alternates.length < ALTERNATE_LIMIT) {
      if (href.length > ADDRESS_LIMIT) cutAddress = true;
      alternates.push({ language: language.slice(0, CODE_LIMIT), url: href ? href.slice(0, ADDRESS_LIMIT) : null, issues });
    }
  }, (start) => {
    // A long link tag is mostly an icon written out in the page. Only one that names hreflang matters here.
    if (nextCode >= 0 && nextCode < start) nextCode = page.lower.indexOf("hreflang", start);
    if (nextClose >= 0 && nextClose < start) nextClose = page.lower.indexOf(">", start);
    if (nextCode >= 0 && (nextClose < 0 || nextCode < nextClose)) skippedTag = true;
  });

  const matchesPage = ownAddress !== null && addresses.has(ownAddress);
  const canonicalAddress = comparable(canonical, base);
  const matchesCanonical = canonicalAddress !== null && addresses.has(canonicalAddress);

  const repeated = [...byCode.values()].filter(({ times }) => times > 1);
  if (count > alternates.length) limitsReached.push(`hreflang.alternates: only the first ${ALTERNATE_LIMIT} are returned.`);
  if (cutAddress) limitsReached.push(`hreflang.alternates: an address was cut to ${ADDRESS_LIMIT.toLocaleString("en-US")} characters.`);
  if (cutCode) limitsReached.push(`hreflang: a language code was cut to ${CODE_LIMIT} characters.`);
  if (skippedTag) limitsReached.push(`hreflang: a link tag that does not end within ${TAG_LENGTH_LIMIT.toLocaleString("en-US")} characters was not read.`);
  if (repeated.length > DUPLICATE_LIMIT) limitsReached.push(`hreflang.duplicates: only the first ${DUPLICATE_LIMIT} are returned.`);
  return {
    count,
    alternates,
    alternates_with_issues: withIssues,
    x_default: xDefault,
    duplicates: repeated.slice(0, DUPLICATE_LIMIT)
      .map(({ language, times, addresses }) => ({ language, times, distinct_addresses: addresses.size })),
    self_reference: count === 0 ? null : {
      found: matchesPage || matchesCanonical,
      matches: matchesPage ? "page_address" : matchesCanonical ? "canonical_url" : null,
    },
    not_checked: HREFLANG_NOT_CHECKED,
  };
}
