// The title, main heading and meta description of every tool, bundled-check and country page, in the
// words a buyer searches with, and the structured data search engines read from the same pages.
//
// Hand-written tool pages (content/tool-pages.ts) keep their title; their heading is the title's first half.
// Every other page takes its words from content/search-titles.ts, or from content/search-titles-compliance.ts
// for the ones that screen someone or report a legal status. A tool or bundle that is in none of them gets a
// title from its own description, and keeps its plain name when the description gives no safe one.
import { COMPLIANCE_BUNDLE_TITLES, COMPLIANCE_TOOL_TITLES } from "../content/search-titles-compliance.ts";
import { BUNDLE_TITLES, TOOL_TITLES, type SearchTitle } from "../content/search-titles.ts";
import { COUNTRY_BY_PREFIX } from "../content/countries.ts";
import { toolPages } from "../content/tool-pages.ts";
import { countryBundle } from "./country-bundles.ts";
import { formatEur, metaDescription } from "./format.ts";
import { isRegulated } from "./regulated.ts";
import type { Tool } from "./site-data.ts";
import type { Solution } from "./types.ts";

/** What Base.astro adds to every page title but the home page's. */
export const TITLE_SUFFIX = " | Strale";
/** Search results cut a title at roughly this length; titles built here stay within it, suffix included. */
export const TITLE_MAX = 70;
const DESCRIPTION_MAX = 160;

export interface SearchText {
  /** Page title, without the suffix. */
  title: string;
  /** The page's main heading. */
  heading: string;
  description: string;
}

const withApi = (name: string) => (/\bAPI\b/.test(name) ? name : `${name} API`);

/** As many items of a comma-separated list as fit in `room` characters. */
function fitList(list: string, room: number): string {
  const items = list.split(/,\s*(?:and\s+)?|\s+and\s+/).map((x) => x.trim()).filter(Boolean);
  let out = "";
  for (const item of items) {
    const next = out ? `${out}, ${item}` : item;
    if (next.length > room) break;
    out = next;
  }
  return out;
}

/** Places and conditions that limit what a tool covers. */
const PLACES = [...new Set(Object.values(COUNTRY_BY_PREFIX).map((c) => c.inSentence.replace(/^the /, ""))), "UK", "US", "EU", "EEA", "England", "Scotland", "Wales", "Nordic", "Europe", "European"];
const places = (text: string) => [...PLACES.filter((p) => new RegExp(`\\b${p}\\b`).test(text)), ...(text.match(/\b[A-Z][a-z]*(?:ish|ian|ean|ese|nch|tch|iss|zech|reek)\b/g) ?? [])];
const CONDITION = /\b(where|when|if|no|not|without|may|up to|such as|only|optional(?:ly)?|currently)\b/i;
/** Quotes, questions and raw field names ("trade_name") do not belong in a title. */
const NOT_PROSE = /["“”?`_]|(?:^|\s)['‘]|['’](?:\s|$)|[a-z][A-Z]/;

/**
 * A title for a tool or bundle nobody has written one for yet: its name, and what its description
 * says it returns or covers. Null when the description gives no list that can stand alone: one with a
 * condition ("where available"), a quote or a question in it, or a description that names a country the
 * title would leave out. Then the page keeps its plain name, so a title never says more than the page.
 */
export function automaticTitle(name: string, description: string): SearchTitle | null {
  const heading = withApi(name);
  const room = TITLE_MAX - TITLE_SUFFIX.length - heading.length - 2;
  const clauses = [/\bReturns (?:the |an? )?([^.:;()]+)/, /:\s*([^.:;()]+)/, /\b(?:including|with) ([^.:;()]+)/].map((re) => description.match(re)?.[1]);
  for (const clause of clauses) {
    if (!clause || CONDITION.test(clause) || NOT_PROSE.test(clause)) continue;
    const covers = fitList(clause, room);
    if (covers && places(description).every((p) => places(`${heading} ${covers}`).includes(p))) return [heading, covers];
  }
  return null;
}

/** The description with the price after it, when both fit. The description itself is never shortened to make room. */
function describe(description: string, price: string): string {
  const text = description.replace(/\s+/g, " ").trim();
  const full = `${text} ${price}`;
  return full.length <= DESCRIPTION_MAX ? full : metaDescription(text, DESCRIPTION_MAX);
}

export function toolSearchText(t: Pick<Tool, "slug" | "name" | "description" | "category" | "free" | "price_cents">): SearchText {
  const page = toolPages[t.slug];
  if (page) return { title: page.title, heading: page.title.split(" — ")[0], description: page.description };
  const words = TOOL_TITLES[t.slug] ?? COMPLIANCE_TOOL_TITLES[t.slug] ?? (isRegulated(t) ? null : automaticTitle(t.name, t.description));
  if (!words) return { title: t.name, heading: t.name, description: metaDescription(t.description) };
  const [heading, covers] = words;
  return { title: `${heading}: ${covers}`, heading, description: describe(t.description, t.free ? "Free to try." : `${formatEur(t.price_cents)} per call.`) };
}

// ---------- bundled checks ----------

/** Whole sentences of a longer text, as many as fit; cut at a word only when the first does not. */
function wholeSentences(text: string, max: number): string {
  const sentences = text.match(/[^.!?]+(?:[.!?]+(?!\s|$)[^.!?]+)*[.!?]+['"]?/g)?.map((x) => x.trim()) ?? [text];
  let out = "";
  for (const s of sentences) {
    const next = out ? `${out} ${s}` : s;
    if (next.length > max) break;
    out = next;
  }
  return out || metaDescription(text, max);
}

type BundleFacts = Pick<Solution, "slug" | "name" | "description" | "category" | "price_cents">;

/** `all` is every bundle on sale: two can share one name (the DeFi pair), and then the slug tells their titles apart. */
export function bundleSearchText(s: BundleFacts, all: Pick<Solution, "slug" | "name">[]): SearchText {
  const country = countryBundle(s);
  const written = BUNDLE_TITLES[s.slug] ?? COMPLIANCE_BUNDLE_TITLES[s.slug] ?? country?.words;
  const words = written ?? (isRegulated(s) ? null : automaticTitle(s.name, s.description));
  const suffix = !written && all.some((x) => x.slug !== s.slug && x.name === s.name) ? ` (${s.slug})` : "";
  if (!words) return { title: `${s.name}${suffix}`, heading: s.name, description: metaDescription(s.description) };
  const [heading, covers, description] = words;
  return { title: `${heading}: ${covers}${suffix}`, heading, description: describe(description ?? country?.description ?? wholeSentences(s.description.trim(), DESCRIPTION_MAX), `${formatEur(s.price_cents)} per check.`) };
}

// ---------- country pages ----------

export function countrySearchText(c: { inSentence: string }): SearchText {
  const heading = `Company Data API for ${c.inSentence}`;
  return {
    title: `${heading}: lookup and price`,
    heading,
    description: `Look up company records in ${c.inSentence} from your app or AI agent: accepted input, the fields that come back, the source, the price and how to call it.`,
  };
}

// ---------- structured data ----------

export interface Crumb {
  name: string;
  /** Site path. */
  path: string;
}

/** The page's visible breadcrumb, for search engines. */
export function breadcrumbLd(crumbs: Crumb[], site: URL | string): Record<string, unknown> {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: new URL(c.path, site).href })),
  };
}

interface PricedPage {
  heading: string;
  description: string;
  slug: string;
  path: string;
  priceCents: number;
  /** What one price buys, as the page says it. */
  unit: "call" | "check";
  /** For a free tool: the free allowance as the page states it. The price then applies to each call after it. */
  free?: string;
}

const offer = (cents: number, url: string, unit: string, description?: string) => ({
  "@type": "Offer",
  url,
  price: (cents / 100).toFixed(2),
  priceCurrency: "EUR",
  ...(description ? { description } : {}),
  priceSpecification: { "@type": "UnitPriceSpecification", price: (cents / 100).toFixed(2), priceCurrency: "EUR", unitText: unit },
});

/** The product and the price the page shows. Never a rating, a review or an example answer. */
export function productLd(p: PricedPage, site: URL | string): Record<string, unknown> {
  const url = new URL(p.path, site).href;
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: p.heading,
    description: p.description,
    sku: p.slug,
    url,
    brand: { "@type": "Brand", name: "Strale" },
    offers: p.free ? [offer(0, url, p.unit, p.free), offer(p.priceCents, url, p.unit, "Each call after the free ones, with an API key")] : offer(p.priceCents, url, p.unit),
  };
}
