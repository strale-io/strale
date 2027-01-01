// The built tool, bundled-check, country and guide pages as a search engine reads them: one heading, a title of
// their own, structured data that agrees with the page, and links in from other pages.
// Runs over whatever is in dist/, a preview build or the live one.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { BUNDLE_TITLES, TOOL_TITLES } from "../src/content/search-titles.ts";
import { COMPLIANCE_BUNDLE_TITLES, COMPLIANCE_TOOL_TITLES, COUNTRY_BUNDLE } from "../src/content/search-titles-compliance.ts";

const dist = resolve(import.meta.dirname, "../dist");
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&#34;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
const pagesIn = (dir: string) => (existsSync(resolve(dist, dir)) ? readdirSync(resolve(dist, dir)).filter((f) => f.endsWith(".html")).map((f) => ({ path: `/${dir}/${f.replace(/\.html$/, "")}`, slug: f.replace(/\.html$/, ""), html: readFileSync(resolve(dist, dir, f), "utf8") })) : []);

const tools = pagesIn("tools"), bundles = pagesIn("solutions"), countries = pagesIn("company-data"), guides = pagesIn("guides");
const all = [...tools, ...bundles, ...countries, ...guides];
type Page = (typeof all)[number];

const titleOf = (p: Page) => text(p.html.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? "");
const headings = (p: Page) => [...p.html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/g)].map((m) => text(m[1]));
const crumbText = (p: Page) => text(p.html.match(/<nav aria-label="Breadcrumb"[\s\S]*?<\/nav>/)?.[0] ?? "");
const ld = (p: Page) => [...p.html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
const main = (p: Page) => p.html.match(/<main[\s\S]*<\/main>/)?.[0] ?? "";

test("every page has one heading and a title and description no other page has", () => {
  assert.ok(tools.length > 250 && guides.length > 40 && countries.length > 10);
  const titles = new Map<string, string>(), descriptions = new Map<string, string>();
  for (const p of all) {
    const title = titleOf(p), description = p.html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
    assert.equal(headings(p).length, 1, `${p.path}: one h1`);
    assert.ok(headings(p)[0], p.path);
    assert.match(title, / \| Strale$/, p.path);
    assert.ok(!titles.has(title), `"${title}" on ${titles.get(title)} and ${p.path}`);
    assert.ok(description.length > 30, `${p.path}: description`);
    assert.ok(!descriptions.has(description), `same description on ${descriptions.get(description)} and ${p.path}`);
    titles.set(title, p.path);
    descriptions.set(description, p.path);
  }
});

test("every tool and bundle page's title says more than the name in its breadcrumb, or the entry says to keep that name", () => {
  const waits = (slug: string) => TOOL_TITLES[slug] === null || BUNDLE_TITLES[slug] === null || COMPLIANCE_TOOL_TITLES[slug] === null || COMPLIANCE_BUNDLE_TITLES[slug] === null || COUNTRY_BUNDLE.test(slug);
  for (const p of [...tools, ...bundles]) {
    const name = crumbText(p).split(" / ").pop()!;
    if (waits(p.slug)) assert.ok(titleOf(p).length > name.length && headings(p)[0] === name, `${p.path}: "${titleOf(p)}"`);
    else assert.ok(name && titleOf(p).replace(/ \| Strale$/, "").length > name.length, `${p.path}: "${titleOf(p)}"`);
  }
});

test("the price in the structured data is the price on the page", () => {
  for (const p of [...tools, ...bundles]) {
    const product = ld(p).find((x) => x["@type"] === "Product");
    assert.ok(product, `${p.path}: no product`);
    assert.equal(product.name, headings(p)[0], p.path);
    assert.ok(text(main(p)).includes(product.description.replace(/\s+/g, " ").trim()), `${p.path}: the description is on the page`);
    assert.equal(new URL(product.url).pathname, p.path);
    const shown = text(p.html.match(/class="t-stat"[^>]*>([\s\S]*?)<\//)?.[1] ?? "");
    const offers = [product.offers].flat();
    for (const o of offers) assert.equal(o.priceSpecification.price, o.price, p.path);
    if (shown === "Free") {
      assert.equal(offers[0].price, "0.00", p.path);
      assert.ok(text(main(p)).includes(offers[0].description), `${p.path}: the free allowance is on the page`);
      assert.ok(text(main(p)).includes(`€${offers[1].price}`), `${p.path}: €${offers[1].price} is on the page`);
    } else {
      assert.equal(offers.length, 1, p.path);
      assert.equal(`€${offers[0].price}`, shown, p.path);
    }
  }
});

test("structured breadcrumbs match the visible ones, and nothing claims a rating", () => {
  for (const p of [...tools, ...bundles, ...countries]) {
    const crumbs = ld(p).find((x) => x["@type"] === "BreadcrumbList");
    assert.ok(crumbs, p.path);
    assert.equal(crumbs.itemListElement.map((i: { name: string }) => i.name).join(" / "), crumbText(p), p.path);
  }
  for (const p of all) assert.doesNotMatch(JSON.stringify(ld(p)), /"(aggregateRating|ratingValue|reviews?)":/, p.path);
});

test("every tool page and guide is linked from at least two other pages", () => {
  const sources = new Map<string, Set<string>>();
  const pages = [...all, ...pagesIn("use-cases"), ...["tools", "guides", "company-data", "pricing", "docs"].map((f) => ({ path: `/${f}`, slug: f, html: existsSync(resolve(dist, `${f}.html`)) ? readFileSync(resolve(dist, `${f}.html`), "utf8") : "" }))];
  for (const p of pages) {
    for (const [, href] of p.html.matchAll(/<a\b[^>]*\bhref="(\/[^"#?]*)/g)) if (href !== p.path) sources.set(href, (sources.get(href) ?? new Set()).add(p.path));
  }
  for (const p of [...tools, ...guides]) assert.ok((sources.get(p.path)?.size ?? 0) >= 2, `${p.path} is linked from ${[...(sources.get(p.path) ?? [])].join(", ") || "nowhere"}`);
});
