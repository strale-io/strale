// The title, main heading and meta description of every tool, bundled-check and country page, in the
// words a buyer searches with, and the structured data search engines read from the same pages.
//
// Hand-written tool pages (content/tool-pages.ts) keep their title; their heading is the title's first half.
// Every other page takes its words from content/search-titles.ts, or from content/search-titles-compliance.ts
// for the ones that screen someone or report a legal status. A tool or bundle without words there keeps its
// plain name; the test asks for an entry for every one on sale.
import { COMPLIANCE_BUNDLE_TITLES, COMPLIANCE_TOOL_TITLES } from "../content/search-titles-compliance.ts";
import { BUNDLE_TITLES, TOOL_TITLES } from "../content/search-titles.ts";
import { toolPages } from "../content/tool-pages.ts";
import { countryBundle } from "./country-bundles.ts";
import { formatEur, metaDescription } from "./format.ts";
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

/** The description with the price after it, when both fit. The description itself is never shortened to make room. */
function describe(description: string, price: string): string {
  const text = description.replace(/\s+/g, " ").trim();
  const full = `${text} ${price}`;
  return full.length <= DESCRIPTION_MAX ? full : metaDescription(text, DESCRIPTION_MAX);
}

export function toolSearchText(t: Pick<Tool, "slug" | "name" | "description" | "free" | "price_cents">): SearchText {
  const page = toolPages[t.slug];
  const approved = COMPLIANCE_TOOL_TITLES[t.slug];
  if (page) return { title: page.title, heading: approved === null ? t.name : page.title.split(" — ")[0], description: page.description };
  const words = t.slug in COMPLIANCE_TOOL_TITLES ? approved : TOOL_TITLES[t.slug];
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

type BundleFacts = Pick<Solution, "slug" | "name" | "description" | "price_cents">;

/** `all` is every bundle on sale: two can share one name (the DeFi pair), and then the slug tells their titles apart. */
export function bundleSearchText(s: BundleFacts, all: Pick<Solution, "slug" | "name">[]): SearchText {
  const country = countryBundle(s);
  // An entry is the last word, also when it is null: then nothing below may title the page.
  const words = s.slug in COMPLIANCE_BUNDLE_TITLES ? COMPLIANCE_BUNDLE_TITLES[s.slug] : (BUNDLE_TITLES[s.slug] ?? country?.words);
  if (!words) {
    const shared = all.some((x) => x.slug !== s.slug && x.name === s.name);
    return { title: shared ? `${s.name} (${s.slug})` : s.name, heading: s.name, description: metaDescription(s.description) };
  }
  const [heading, covers, description] = words;
  return { title: `${heading}: ${covers}`, heading, description: describe(description ?? country?.description ?? wholeSentences(s.description.trim(), DESCRIPTION_MAX), `${formatEur(s.price_cents)} per check.`) };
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
