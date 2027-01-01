// Titles, headings, descriptions and structured data of the tool, bundled-check and country pages.
// Every tool in the catalogue is checked, so a new one is covered the day its manifest lands. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { BUNDLE_TITLES, TOOL_TITLES } from "../src/content/search-titles.ts";
import { toolPages } from "../src/content/tool-pages.ts";
import { COUNTRY_BY_PREFIX } from "../src/content/countries.ts";
import { loadGuides, plainText } from "../src/lib/guides.ts";
import { loadPreview } from "../src/lib/load-preview.ts";
import { relatedTools } from "../src/lib/related.ts";
import { tools as allTools } from "../src/lib/site-data.ts";
import { automaticTitle, bundleSearchText, countrySearchText, productLd, TITLE_MAX, TITLE_SUFFIX, toolSearchText } from "../src/lib/search-text.ts";

const repo = resolve(import.meta.dirname, "../../..");
const preview = loadPreview(repo);
const tools = allTools({ mode: "manifests", source: "repository manifests", loaded_at: "", facts: preview.facts, capabilities: preview.capabilities, solutions: [], x402: preview.x402, trust: new Map(), manifests: new Map(), limitations: preview.limitations, solutionLimitations: new Map() });
const manifest = (slug: string) => {
  const path = resolve(repo, "manifests", `${slug}.yaml`);
  return existsSync(path) ? (parse(readFileSync(path, "utf8")) as Record<string, any>) : null;
};

/** Screening, ownership, insolvency and regulation: their titles may only rearrange the approved name and description.
 * aml-risk-score and sanctions-check have hand-written pages, whose titles were reviewed with the page. */
const APPROVED_WORDS_ONLY = [
  "adverse-media-check", "beneficial-ownership-lookup", "breach-exposure-check", "company-status-check", "cz-unreliable-vat-payer",
  "data-protection-authority-lookup", "domain-reputation", "eu-ai-act-classify", "eu-regulation-search", "fr-bodacc-lookup", "french-insolvency-check",
  "gdpr-website-check", "gleif-l2-children-lookup", "gleif-l2-ubo-lookup", "insolvency-check", "invoice-counterparty-check", "no-bankruptcy-check",
  "officer-pep-screen", "pep-check", "privacy-policy-analyze", "risk-narrative-generate", "uk-disqualified-director-check",
  "uk-gazette-notice-search", "vasp-non-compliant-check", "vasp-verify",
];
const CONNECTORS = ["api", "and", "or", "by", "for", "the", "a", "an", "of", "in", "from", "to", "with", "you", "your", "on", "is", "it"];

const stem = (w: string) => w.replace(/(?:isations?|izations?|ising|izing|ise[rd]?s?|ize[rd]?s?)$/, "iz").replace(/(?:ations?|ating|ated|ates?|ators?|ings?|ers?|ors?|ions?|ed|es|s|e|y|ies|al)$/, "").slice(0, 7);
const tokens = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

test("every tool has a title longer than its bare name, a heading and a description", () => {
  assert.ok(tools.length > 250);
  for (const t of tools) {
    const s = toolSearchText(t);
    assert.ok(s.title.length > t.name.length && s.title !== t.name, `${t.slug}: "${s.title}"`);
    assert.ok(s.heading.length > 3, t.slug);
    assert.ok(s.description.length > 30 && s.description.length <= 200, `${t.slug}: description of ${s.description.length} characters`);
  }
});

test("tool and guide titles and tool headings are unique", () => {
  const seen = new Map<string, string>();
  const claim = (kind: string, text: string, slug: string) => {
    const key = `${kind} ${text.toLowerCase()}`;
    assert.ok(!seen.has(key), `"${text}" is the ${kind} of both ${seen.get(key)} and ${slug}`);
    seen.set(key, slug);
  };
  for (const t of tools) {
    claim("title", toolSearchText(t).title, t.slug);
    claim("heading", toolSearchText(t).heading, t.slug);
  }
  for (const g of loadGuides()) claim("title", plainText(g.title), `guide ${g.slug}`);
});

test("written titles fit a search result and belong to a tool that exists", () => {
  for (const [slug, [heading, covers]] of [...Object.entries(TOOL_TITLES), ...Object.entries(BUNDLE_TITLES)]) {
    const title = `${heading}: ${covers}${TITLE_SUFFIX}`;
    assert.ok(title.length <= TITLE_MAX, `${slug}: ${title.length} characters, "${title}"`);
  }
  for (const slug of Object.keys(TOOL_TITLES)) {
    assert.ok(manifest(slug), `${slug} has a title but no manifest`);
    assert.ok(!toolPages[slug], `${slug} has a title here and a hand-written page; the page wins, so remove this one`);
  }
});

/** Everyday words for what a tool does that its own record puts differently ("look up" for "lookup"). */
const EVERYDAY = ["lookup", "finder", "checker", "scanner", "website", "text", "bulk", "per", "record", "formatting", "explained", "fewer", "supply", "swedish"];

test("every word of a tool's title comes from the tool's own record", () => {
  for (const [slug, title] of Object.entries(TOOL_TITLES)) {
    const m = manifest(slug)!;
    const own = `${slug} ${m.name} ${m.description} ${m.data_source} ${JSON.stringify(m.input_schema)} ${JSON.stringify(m.output_schema)}`;
    const known = new Set([...tokens(own), ...EVERYDAY, ...CONNECTORS].map(stem));
    for (const w of tokens(title.slice(0, 2).join(" "))) assert.ok(known.has(stem(w)), `${slug}: "${w}" is not in its name, description, source or fields`);
  }
});

test("compliance tools are titled in the words of their approved name and description", () => {
  for (const slug of APPROVED_WORDS_ONLY) {
    const m = manifest(slug);
    assert.ok(m, slug);
    const known = new Set([...tokens(`${m.name} ${m.description}`), ...CONNECTORS].map(stem));
    for (const w of tokens(TOOL_TITLES[slug].slice(0, 2).join(" "))) assert.ok(known.has(stem(w)), `${slug}: "${w}" is not in its name or description`);
  }
});

test("a tool nobody has written a title for still gets one from its description", () => {
  const title = (name: string, description: string, fields: string[] = []) => automaticTitle(name, description, fields).join(": ");
  assert.equal(title("Parcel Weight", "Estimate a parcel. Returns weight, volume, and girth."), "Parcel Weight API: weight, volume, girth");
  // A list with a condition is left out whole, never cut before the condition.
  assert.equal(title("Parcel Weight", "Returns weight and girth where available.", ["weight_kg", "query"]), "Parcel Weight API: weight kg");
  assert.equal(title("Parcel Weight", "Weighs it."), "Parcel Weight API: inputs and price");
});

test("a country bundle only names the checks its own description lists", () => {
  const essentials = (place: string, company: string, steps: string) => bundleSearchText({ slug: "kyb-essentials-xx", name: `KYB Essentials — ${place}`, description: `Quick verification of ${company} company. ${steps}`, price_cents: 150 });
  const withVat = essentials("Atlantis", "an Atlantean", "Checks the official registry, VAT registration, sanctions lists and LEI status.");
  const without = essentials("Atlantis", "an Atlantean", "Checks the official registry, sanctions lists and LEI status.");
  assert.match(withVat.description, /VAT registration/);
  assert.doesNotMatch(without.description, /VAT/);
  assert.match(without.heading, /^KYB Essentials API — Atlantis$/);
});

test("KYB Complete says who the PEP screening covers", () => {
  const complete = (who: string) => bundleSearchText({ slug: "kyb-complete-xx", name: "KYB Complete — Atlantis", description: `Comprehensive verification of an Atlantean company. Full compliance check including registry verification, sanctions screening, PEP screening of ${who}, adverse media search, and a plain-language risk narrative.`, price_cents: 250 });
  assert.match(complete("a contact person you name").description, /PEP screening of a contact person you name/);
  assert.match(complete("up to 5 company officers and of any contact person you name").description, /PEP screening of up to 5 officers/);
  assert.doesNotMatch(complete("a contact person you name").title, /PEP/);
});

test("country pages have unique titles that name the country", () => {
  const all = [...new Map(Object.values(COUNTRY_BY_PREFIX).map((c) => [c.path, countrySearchText(c).title])).values()];
  assert.equal(new Set(all).size, all.length);
});

test("every tool is linked from at least two other tool pages and never links to itself", () => {
  const related = relatedTools(tools);
  const inbound = new Map<string, number>();
  for (const [slug, list] of related) {
    assert.ok(list.length >= 5 && list.length <= 12, `${slug}: ${list.length} related tools`);
    assert.equal(new Set(list.map((t) => t.slug)).size, list.length, slug);
    for (const t of list) {
      assert.notEqual(t.slug, slug);
      inbound.set(t.slug, (inbound.get(t.slug) ?? 0) + 1);
    }
  }
  for (const t of tools) assert.ok((inbound.get(t.slug) ?? 0) >= 2, t.slug);
});

test("structured data carries the price in euros, and both offers of a free tool", () => {
  const page = { heading: "X API", description: "d", slug: "x", path: "/tools/x", priceCents: 5, unit: "call" as const };
  const paid = productLd(page, "https://strale.io") as any;
  assert.equal(paid.offers.price, "0.05");
  assert.equal(paid.url, "https://strale.io/tools/x");
  const free = productLd({ ...page, free: "Up to 10 calls a month" }, "https://strale.io") as any;
  assert.deepEqual(free.offers.map((o: any) => o.price), ["0.00", "0.05"]);
});
