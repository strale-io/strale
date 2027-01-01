// Titles, headings, descriptions and structured data of the tool, bundled-check and country pages.
// Every tool in the catalogue is checked, so a new one is covered the day its manifest lands. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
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
import { automaticTitle, bundleSearchText, countrySearchText, productLd, TITLE_MAX, TITLE_SUFFIX, toolSearchText } from "../src/lib/search-text.ts";

const repo = resolve(import.meta.dirname, "../../..");
const preview = loadPreview(repo);
const tools = allTools({ mode: "manifests", source: "repository manifests", loaded_at: "", facts: preview.facts, capabilities: preview.capabilities, solutions: [], x402: preview.x402, trust: new Map(), manifests: new Map(), limitations: preview.limitations, solutionLimitations: new Map() });
const manifest = (slug: string) => {
  const path = resolve(repo, "manifests", `${slug}.yaml`);
  return existsSync(path) ? (parse(readFileSync(path, "utf8")) as Record<string, any>) : null;
};

/** Titled from the tool's own facts: its category, its classification in the manifest, or the words of its name and description. */
const regulated = (slug: string) => isRegulated(manifest(slug) as any);
/** Screening tools and bundles whose title is not approved yet; they go out under their plain name. */
const plainName = (slug: string) => COMPLIANCE_TOOL_TITLES[slug] === null || COMPLIANCE_BUNDLE_TITLES[slug] === null;
const CONNECTORS = ["api", "and", "or", "by", "for", "the", "a", "an", "of", "in", "from", "to", "with", "you", "your", "on", "is", "it"];

const stem = (w: string) => w.replace(/(?:isations?|izations?|ising|izing|ise[rd]?s?|ize[rd]?s?)$/, "iz").replace(/(?:ations?|ating|ated|ates?|ators?|ings?|ers?|ors?|ions?|ed|es|s|e|y|ies|al)$/, "").slice(0, 7);
const tokens = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

test("every tool has a title longer than its bare name, a heading and a description", () => {
  assert.ok(tools.length > 250);
  for (const t of tools) {
    const s = toolSearchText(t);
    if (plainName(t.slug) && !toolPages[t.slug]) assert.equal(s.title, t.name);
    else assert.ok(s.title.length > t.name.length, `${t.slug}: "${s.title}" says nothing its name does not. Write a title in src/content/search-titles.ts`);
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

const complianceTitles = Object.entries({ ...COMPLIANCE_TOOL_TITLES, ...COMPLIANCE_BUNDLE_TITLES }).flatMap(([slug, t]) => (t ? [[slug, t] as const] : []));

test("written titles fit a search result and belong to a tool that exists", () => {
  for (const [slug, [heading, covers]] of [...Object.entries(TOOL_TITLES), ...Object.entries(BUNDLE_TITLES), ...complianceTitles]) {
    const title = `${heading}: ${covers}${TITLE_SUFFIX}`;
    assert.ok(title.length <= TITLE_MAX, `${slug}: ${title.length} characters, "${title}"`);
  }
  for (const slug of [...Object.keys(TOOL_TITLES), ...Object.keys(COMPLIANCE_TOOL_TITLES)]) assert.ok(manifest(slug), `${slug} has a title but no manifest`);
  for (const slug of Object.keys(TOOL_TITLES)) assert.ok(!toolPages[slug], `${slug} has a title here and a hand-written page; the page wins, so remove this one`);
});

test("a person decides the title of every tool that screens someone, reports a legal status or handles personal data", () => {
  for (const t of tools) {
    const m = manifest(t.slug)!;
    if (regulated(t.slug)) {
      assert.ok(t.slug in COMPLIANCE_TOOL_TITLES || toolPages[t.slug], `${t.slug} needs an entry in src/content/search-titles-compliance.ts: an approved title, or null to keep its plain name`);
      assert.ok(!(t.slug in TOOL_TITLES), `${t.slug} belongs in search-titles-compliance.ts, not search-titles.ts`);
    } else if (m.processes_personal_data) assert.ok(TOOL_TITLES[t.slug] || toolPages[t.slug], `${t.slug} handles personal data and needs a written title in src/content/search-titles.ts`);
  }
});

test("a person decides the title of every bundle that screens someone or reports a legal status", () => {
  const bundles = [...SOLUTIONS, ...buildAllKybSolutions()] as { slug: string; name: string; description: string; category: string }[];
  assert.ok(bundles.length > 80);
  const screening = bundles.filter(isRegulated);
  assert.ok(screening.length > 60);
  for (const b of screening) {
    assert.ok(COUNTRY_BUNDLE.test(b.slug) || b.slug in COMPLIANCE_BUNDLE_TITLES, `${b.slug} needs an entry in src/content/search-titles-compliance.ts: an approved title, or null to keep its plain name`);
    assert.ok(!(b.slug in BUNDLE_TITLES), `${b.slug} belongs in search-titles-compliance.ts, not search-titles.ts`);
  }
});

test("no title outside the compliance file speaks of screening, ownership or a regulation", () => {
  for (const [slug, title] of [...Object.entries(TOOL_TITLES), ...Object.entries(BUNDLE_TITLES)]) assert.ok(!regulatedWords(title.join(" ")), `${slug}: "${title.join(": ")}"`);
});

test("a screening tool nobody has decided on keeps its plain name", () => {
  const unknown = { slug: "x-check", name: "Director Check", description: "Check a UK director. Returns status, dates, and court.", free: false, price_cents: 20 };
  assert.equal(toolSearchText({ ...unknown, category: "compliance" }).title, "Director Check");
  assert.equal(toolSearchText({ ...unknown, category: "web", description: "Returns sanctions, dates, and court." }).title, "Director Check");
  assert.ok(isRegulated({ name: "X", description: "Y", category: "web", gdpr_art_22_classification: "screening_signal" }));
  assert.ok(!isRegulated({ name: "Parcel Weight", description: "Weighs it.", category: "data-processing", gdpr_art_22_classification: "data_lookup" }));
});

/** Everyday words for what a tool does that its own record puts differently ("look up" for "lookup"). */
const EVERYDAY = ["lookup", "finder", "checker", "scanner", "website", "text", "bulk", "per", "record", "formatting", "explained", "fewer", "supply", "swedish"];

test("every word of a tool's title comes from the tool's own record, its limits included", () => {
  for (const [slug, title] of Object.entries(TOOL_TITLES)) {
    const m = manifest(slug)!;
    const own = `${slug} ${m.name} ${m.description} ${m.data_source} ${JSON.stringify(m.input_schema)} ${JSON.stringify(m.output_schema)} ${JSON.stringify(m.limitations)}`;
    const known = new Set([...tokens(own), ...EVERYDAY, ...CONNECTORS].map(stem));
    for (const w of tokens(title.slice(0, 2).join(" "))) assert.ok(known.has(stem(w)), `${slug}: "${w}" is not in its name, description, source or fields`);
  }
});

test("compliance titles use the words of the approved name and description", () => {
  for (const t of tools) {
    const title = COMPLIANCE_TOOL_TITLES[t.slug];
    if (!title) continue;
    const known = new Set([...tokens(`${t.name} ${t.description}`), ...CONNECTORS].map(stem));
    for (const w of tokens(title.slice(0, 2).join(" "))) assert.ok(known.has(stem(w)), `${t.slug}: "${w}" is not in its name or description`);
  }
  for (const b of SOLUTIONS) {
    const title = COMPLIANCE_BUNDLE_TITLES[b.slug];
    if (!title) continue;
    const known = new Set([...tokens(`${b.name} ${b.description} ${b.steps.map((x) => x.capabilitySlug).join(" ")}`), ...CONNECTORS].map(stem));
    for (const w of tokens(title.slice(0, 2).join(" "))) assert.ok(known.has(stem(w)), `${b.slug}: "${w}" is not in its name, description or steps`);
  }
});

test("a country bundle only names the checks its own description lists", () => {
  const essentials = (place: string, company: string, steps: string) => bundleSearchText({ slug: "kyb-essentials-xx", name: `KYB Essentials — ${place}`, description: `Quick verification of ${company} company. ${steps}`, category: "compliance-verification", price_cents: 150 }, []);
  const withVat = essentials("Atlantis", "an Atlantean", "Checks the official registry, VAT registration, sanctions lists and LEI status.");
  const without = essentials("Atlantis", "an Atlantean", "Checks the official registry, sanctions lists and LEI status.");
  assert.match(withVat.description, /VAT registration/);
  assert.doesNotMatch(without.description, /VAT/);
  assert.match(without.heading, /^KYB Essentials API — Atlantis$/);
});

test("KYB Complete says who the PEP screening covers", () => {
  const complete = (who: string) => bundleSearchText({ slug: "kyb-complete-xx", name: "KYB Complete — Atlantis", description: `Comprehensive verification of an Atlantean company. Full compliance check including registry verification, sanctions screening, PEP screening of ${who}, adverse media search, and a plain-language risk narrative.`, category: "compliance-verification", price_cents: 250 }, []);
  assert.match(complete("a contact person you name").description, /PEP screening of a contact person you name/);
  assert.match(complete("up to 5 company officers and of any contact person you name").description, /PEP screening of up to 5 officers/);
  assert.doesNotMatch(complete("a contact person you name").title, /PEP/);
});

test("an automatic title never loses a limit, and never carries a quote, a question or a field name", () => {
  const title = (name: string, description: string) => automaticTitle(name, description)?.join(": ") ?? null;
  assert.equal(title("Parcel Weight", "Estimate a parcel. Returns weight, volume, and girth."), "Parcel Weight API: weight, volume, girth");
  // A list with a condition is left out whole, never cut before the condition.
  assert.equal(title("Parcel Weight", "Returns weight and girth where available."), null);
  assert.equal(title("Parcel Weight", "Returns weight for letters only."), null);
  // A country the title would not mention.
  assert.equal(title("Insolvency Check", "Check a UK company. Returns status, dates, and officers."), null);
  assert.equal(title("Vendor Check", "Check a Swedish vendor. Returns status and dates."), null);
  assert.equal(title("UK Parcel Weight", "Weigh a UK parcel. Returns weight and girth."), "UK Parcel Weight API: weight, girth");
  // Quotes, questions and field names.
  assert.equal(title("Vendor Risk", "Answers: 'can I trust this company?' in one call."), null);
  assert.equal(title("Parcel Weight", "Returns weight_kg, girthCm."), null);
  assert.equal(title("Parcel Weight", "Weighs it."), null);
});

test("two bundles with one name get titles of their own", () => {
  const bundle = (slug: string, name: string) => ({ slug, name, description: "Checks a protocol.", category: "security", price_cents: 100 });
  const all = [bundle("one-check", "Protocol Check"), bundle("other-check", "Protocol Check"), bundle("third-check", "Parcel Check")];
  assert.deepEqual(all.map((b) => bundleSearchText(b, all).title), ["Protocol Check (one-check)", "Protocol Check (other-check)", "Parcel Check"]);
  const listed = all.map((b) => ({ ...b, description: "Checks a protocol. Returns status and age." }));
  assert.deepEqual(listed.map((b) => bundleSearchText(b, listed).title), ["Protocol Check API: status, age (one-check)", "Protocol Check API: status, age (other-check)", "Parcel Check API: status, age"]);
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
