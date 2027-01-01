// Titles, headings, descriptions and structured data of the tool, bundled-check and country pages.
// Every tool in the catalogue is checked, so a new one is covered the day its manifest lands. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { DATABASE_ONLY_BUNDLES } from "../src/lib/off-sale.ts";
import { buildAllKybSolutions } from "../../api/src/db/kyb-solution-builders.ts";
import { SOLUTIONS } from "../../api/src/db/solution-catalogue.ts";
import { COMPLIANCE_BUNDLE_TITLES, COMPLIANCE_TOOL_TITLES, COUNTRY_BUNDLE } from "../src/content/search-titles-compliance.ts";
import { BUNDLE_TITLES, TOOL_TITLES } from "../src/content/search-titles.ts";
import { toolPages } from "../src/content/tool-pages.ts";
import { COUNTRY_BY_PREFIX } from "../src/content/countries.ts";
import { loadGuides, plainText } from "../src/lib/guides.ts";
import { loadPreview } from "../src/lib/load-preview.ts";
import { isRegulated, regulatedWords } from "../src/lib/regulated.ts";
import { relatedTools } from "../src/lib/related.ts";
import { tools as allTools } from "../src/lib/site-data.ts";
import { bundleSearchText, countrySearchText, productLd, TITLE_MAX, TITLE_SUFFIX, toolSearchText } from "../src/lib/search-text.ts";

const repo = resolve(import.meta.dirname, "../../..");
const preview = loadPreview(repo);
const tools = allTools({ mode: "manifests", source: "repository manifests", loaded_at: "", facts: preview.facts, capabilities: preview.capabilities, solutions: [], x402: preview.x402, trust: new Map(), manifests: new Map(), limitations: preview.limitations, solutionLimitations: new Map() });
const manifest = (slug: string) => {
  const path = resolve(repo, "manifests", `${slug}.yaml`);
  return existsSync(path) ? (parse(readFileSync(path, "utf8")) as Record<string, any>) : null;
};

/** Titled from the tool's own facts: its category, its classification in the manifest, or the words of its name and description. */
const regulated = (slug: string) => isRegulated(manifest(slug) as any);
const bundles = [...SOLUTIONS, ...buildAllKybSolutions()] as { slug: string; name: string; description: string; category: string }[];
const CONNECTORS = ["api", "and", "or", "by", "for", "the", "a", "an", "of", "in", "from", "to", "with", "you", "your", "on", "is", "it"];

const stem = (w: string) => w.replace(/(?:isations?|izations?|ising|izing|ise[rd]?s?|ize[rd]?s?)$/, "iz").replace(/(?:ations?|ating|ated|ates?|ators?|ings?|ers?|ors?|ions?|ed|es|s|e|y|ies|al)$/, "").slice(0, 7);
const tokens = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

test("every tool has a title longer than its bare name, or waits under that name, a heading and a description", () => {
  assert.ok(tools.length > 250);
  for (const t of tools) {
    const s = toolSearchText(t);
    const waits = (COMPLIANCE_TOOL_TITLES[t.slug] ?? TOOL_TITLES[t.slug]) == null && !toolPages[t.slug];
    if (waits) assert.equal(s.title, t.name);
    else assert.ok(s.title.length > t.name.length, `${t.slug}: "${s.title}" says nothing its name does not`);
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

const written = (titles: typeof TOOL_TITLES) => Object.entries(titles).flatMap(([slug, t]) => (t ? [[slug, t] as const] : []));

test("written titles fit a search result and belong to a tool that exists", () => {
  for (const [slug, [heading, covers]] of [TOOL_TITLES, BUNDLE_TITLES, COMPLIANCE_TOOL_TITLES, COMPLIANCE_BUNDLE_TITLES].flatMap(written)) {
    const title = `${heading}: ${covers}${TITLE_SUFFIX}`;
    assert.ok(title.length <= TITLE_MAX, `${slug}: ${title.length} characters, "${title}"`);
  }
  for (const slug of [...Object.keys(TOOL_TITLES), ...Object.keys(COMPLIANCE_TOOL_TITLES)]) assert.ok(manifest(slug), `${slug} has a title but no manifest`);
  for (const slug of Object.keys(TOOL_TITLES)) assert.ok(!toolPages[slug], `${slug} has a title here and a hand-written page; the page wins, so remove this one`);
});

test("a person decides the title of every tool on sale", () => {
  for (const t of tools) {
    if (regulated(t.slug)) {
      assert.ok(t.slug in COMPLIANCE_TOOL_TITLES, `${t.slug} screens someone or reports a legal status: it needs an entry in src/content/search-titles-compliance.ts, an approved title or null to keep its plain name`);
      assert.ok(!(t.slug in TOOL_TITLES), `${t.slug} belongs in search-titles-compliance.ts, not search-titles.ts`);
    } else assert.ok(t.slug in TOOL_TITLES || t.slug in COMPLIANCE_TOOL_TITLES || toolPages[t.slug], `${t.slug} needs an entry in src/content/search-titles.ts: a title, or null to keep its plain name`);
  }
});

test("a person decides the title of every bundle", () => {
  assert.ok(bundles.length > 80 && bundles.filter(isRegulated).length > 60);
  const decided = (slug: string) => COUNTRY_BUNDLE.test(slug) || slug in COMPLIANCE_BUNDLE_TITLES;
  for (const b of bundles) {
    if (isRegulated(b)) {
      assert.ok(decided(b.slug), `${b.slug} screens someone or reports a legal status: it needs an entry in src/content/search-titles-compliance.ts, an approved title or null to keep its plain name`);
      assert.ok(!(b.slug in BUNDLE_TITLES), `${b.slug} belongs in search-titles-compliance.ts, not search-titles.ts`);
    }
  }
  for (const slug of [...bundles.map((b) => b.slug), ...DATABASE_ONLY_BUNDLES]) assert.ok(decided(slug) || slug in BUNDLE_TITLES, `${slug} needs an entry in src/content/search-titles.ts: a title, or null to keep its plain name`);
});

test("no title outside the compliance file speaks of screening, ownership or a regulation", () => {
  for (const [slug, title] of [TOOL_TITLES, BUNDLE_TITLES].flatMap(written)) assert.ok(!regulatedWords(title.join(" ")), `${slug}: "${title.join(": ")}"`);
});

test("a tool or bundle without words of its own keeps its plain name, limits and all", () => {
  const limited = { slug: "x-check", name: "Plate Check", description: "Works only in Israel. Returns model, year, and color.", free: false, price_cents: 20 };
  assert.equal(toolSearchText(limited).title, "Plate Check");
  assert.equal(toolSearchText(limited).description, limited.description);
  assert.equal(bundleSearchText(limited, []).title, "Plate Check");
});

test("tools that screen someone or report a legal status are recognised from their own data", () => {
  const plain = { name: "X", description: "Y", category: "web" };
  for (const description of ["Returns sanctions and dates.", "Checks that a bank is FDIC insured.", "Finds 510(k) clearances.", "Shows operating authority.", "Lists licensed services."]) assert.ok(isRegulated({ ...plain, description }), description);
  assert.ok(isRegulated({ ...plain, category: "compliance" }));
  assert.ok(isRegulated({ ...plain, gdpr_art_22_classification: "screening_signal" }));
  for (const description of ["Weighs it.", "Get a package's version and licence."]) assert.ok(!isRegulated({ ...plain, description, gdpr_art_22_classification: "data_lookup" }), description);
});

/** Everyday words for what a tool does that its own record puts differently ("look up" for "lookup"). */
const EVERYDAY = ["lookup", "finder", "checker", "scanner", "website", "text", "bulk", "per", "record", "formatting", "explained", "fewer", "supply", "swedish"];

test("every word of a tool's title comes from the tool's own record, its limits included", () => {
  for (const [slug, title] of written(TOOL_TITLES)) {
    const m = manifest(slug)!;
    const own = `${slug} ${m.name} ${m.description} ${m.data_source} ${JSON.stringify(m.input_schema)} ${JSON.stringify(m.output_schema)} ${JSON.stringify(m.limitations)}`;
    const known = new Set([...tokens(own), ...EVERYDAY, ...CONNECTORS].map(stem));
    for (const w of tokens(title.slice(0, 2).join(" "))) assert.ok(known.has(stem(w)), `${slug}: "${w}" is not in its name, description, source or fields`);
  }
});

test("two bundles with one name get titles of their own", () => {
  const bundle = (slug: string, name: string) => ({ slug, name, description: "Checks a protocol.", price_cents: 100 });
  const all = [bundle("one-check", "Protocol Check"), bundle("other-check", "Protocol Check"), bundle("third-check", "Parcel Check")];
  assert.deepEqual(all.map((b) => bundleSearchText(b, all).title), ["Protocol Check (one-check)", "Protocol Check (other-check)", "Parcel Check"]);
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
