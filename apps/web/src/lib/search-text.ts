// The title, main heading and meta description of every tool, bundled-check and country page, in the
// words a buyer searches with, and the structured data search engines read from the same pages.
//
// Hand-written tool pages (content/tool-pages.ts) keep their title; their heading is the title's first half.
// Every other page takes its words from content/search-titles.ts. A tool or bundle that is in
// neither gets a title from its own description, so a new one never goes out with a bare name.
import { BUNDLE_TITLES, TOOL_TITLES, type SearchTitle } from "../content/search-titles.ts";
import { toolPages } from "../content/tool-pages.ts";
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

/** Output fields that say nothing about what the tool is for. */
const PLAIN_FIELDS = /^(is|has)_|_(id|url|code|count|type|reason|note|notes|available|availability)$|^(query|input|result|results|matches|found|valid|mode|summary|data|note|notes|error|errors|url|id|type|page|value|operation|parameters)$/;

/**
 * A title for a tool or bundle nobody has written one for yet: its name, and what its description
 * says it returns or covers. A clause with a condition ("where available") is skipped rather than
 * cut, so the title never drops the condition and says more than the page.
 */
export function automaticTitle(name: string, description: string, outputFields: string[] = []): SearchTitle {
  const heading = withApi(name);
  const room = Math.max(TITLE_MAX - TITLE_SUFFIX.length - heading.length - 2, 18);
  const clauses = [/\bReturns (?:the |an? )?([^.:;()]+)/, /:\s*([^.:;()]+)/, /\b(?:including|with) ([^.:;()]+)/]
    .map((re) => description.match(re)?.[1])
    .filter((c): c is string => !!c && !/\b(where|when|if|no|not|without|may|up to|such as)\b/i.test(c));
  const fields = outputFields.filter((f) => !PLAIN_FIELDS.test(f)).map((f) => f.replaceAll("_", " "));
  for (const list of [...clauses, fields.join(", ")]) {
    const covers = fitList(list, room);
    if (covers) return [heading, covers];
  }
  return [heading, "inputs and price"];
}

/** The description with the price after it, when both fit. The description itself is never shortened to make room. */
function describe(description: string, price: string): string {
  const text = description.replace(/\s+/g, " ").trim();
  const full = `${text} ${price}`;
  return full.length <= DESCRIPTION_MAX ? full : metaDescription(text, DESCRIPTION_MAX);
}

export function toolSearchText(t: Pick<Tool, "slug" | "name" | "description" | "free" | "price_cents" | "output_schema">): SearchText {
  const page = toolPages[t.slug];
  if (page) return { title: page.title, heading: page.title.split(" — ")[0], description: page.description };
  const [heading, covers] = TOOL_TITLES[t.slug] ?? automaticTitle(t.name, t.description, Object.keys(t.output_schema?.properties ?? {}));
  return { title: `${heading}: ${covers}`, heading, description: describe(t.description, t.free ? "Free to try." : `${formatEur(t.price_cents)} per call.`) };
}

// ---------- bundled checks ----------

/**
 * The per-country families. Both parts reuse the family's approved wording, and each description is
 * read from the bundle itself, so a country whose bundle has no VAT step or no register lookup does not claim one.
 */
function countryBundle(s: Pick<Solution, "slug" | "name" | "description">): { words: SearchTitle; description: string } | null {
  const m = s.slug.match(/^(kyb-essentials|kyb-complete|invoice-verify)-[a-z]{2}$/);
  const [family, country] = s.name.split(" — ");
  if (!m || !country) return null;
  const d = s.description;
  const company = d.match(/^(?:Quick|Comprehensive) verification of (an? [^.]+? company)\./)?.[1];
  const from = d.match(/^Fraud detection for (invoices from [^.]+? companies)\./)?.[1];
  const filer = /\bSEC\b/.test(d);
  const list = (xs: (string | false)[]) => xs.filter(Boolean).join(", ").replace(/, ([^,]+)$/, " and $1");
  const heading = `${family} API — ${country}`;
  if (m[1] === "kyb-essentials" && company) {
    return {
      words: [heading, filer ? "SEC lookup, sanctions" : "registry, sanctions, LEI"],
      description: `Quick verification of ${company}: ${list([filer ? "SEC filer lookup" : "official registry", /VAT registration/.test(d) && "VAT registration", "sanctions lists", "LEI status", /BODACC/.test(d) && "BODACC insolvency notices"])}.`,
    };
  }
  // Who the PEP screening covers differs by country, so the description says it and the title leaves PEP out.
  const pep = d.match(/\bPEP screening of (?:up to \d+ company officers|a contact person you name)/)?.[0];
  if (m[1] === "kyb-complete" && company && pep) {
    return {
      words: [heading, filer ? "SEC lookup, sanctions" : "registry, sanctions, media"],
      description: `Comprehensive verification of ${company}: ${filer ? "SEC filer lookup" : "registry"}, sanctions, adverse media, ${pep.replace("company officers", "officers")}, and a risk narrative.`,
    };
  }
  if (m[1] === "invoice-verify" && from) {
    return {
      words: [heading, "invoice fraud detection"],
      description: `Fraud detection for ${from}: checks ${list([filer ? "the company among SEC filers" : "the company", /VAT\)/.test(d) ? "IBAN, BIC, VAT" : "IBAN, BIC", "sanctions", "adverse media", "sender domain"])}.`,
    };
  }
  return null;
}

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

export function bundleSearchText(s: Pick<Solution, "slug" | "name" | "description" | "price_cents">): SearchText {
  const family = countryBundle(s);
  const [heading, covers, written] = BUNDLE_TITLES[s.slug] ?? family?.words ?? automaticTitle(s.name, s.description);
  const price = `${formatEur(s.price_cents)} per check.`;
  return { title: `${heading}: ${covers}`, heading, description: describe(written ?? family?.description ?? wholeSentences(s.description.trim(), DESCRIPTION_MAX), price) };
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
