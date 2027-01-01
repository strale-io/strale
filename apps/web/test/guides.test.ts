// The guides (src/data/guides/*.md) checked against the repository: tools exist, packages exist,
// the example calls match the tools' inputs and prices, the index lists everything, and every old
// guide address is accounted for. Run: npm test.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { SUPPORT_EMAIL } from "../src/content/contact.ts";
import { GROUPS, indexGroups, loadGuides, parseBlocks, publishedGuides, renderInline, resolveGuide, resolveTokens, guidesForCountry, type Block, type Guide } from "../src/lib/guides.ts";
import { knownBundles } from "../src/lib/off-sale.ts";
import { FOLDED, OLD_GUIDES, OLD_LEARN, PRUNED, guideRedirects } from "../src/content/guide-fates.ts";
import { COUNTRY_BY_PREFIX } from "../src/content/countries.ts";
import { loadPreview } from "../src/lib/load-preview.ts";
import { parseRedirects } from "../src/lib/redirects.ts";
import { tools as allTools } from "../src/lib/site-data.ts";
import type { ManifestExtras, SiteData } from "../src/lib/types.ts";

const repo = resolve(import.meta.dirname, "../../..");
const guides = loadGuides();
const manifest = (slug: string) => parse(readFileSync(resolve(repo, "manifests", `${slug}.yaml`), "utf8")) as Record<string, any>;
const manifestSlugs = new Set(readdirSync(resolve(repo, "manifests")).filter((f) => f.endsWith(".yaml")).map((f) => f.replace(/\.yaml$/, "")));

function previewData(): SiteData {
  const p = loadPreview(repo);
  const manifests = new Map<string, ManifestExtras>();
  for (const c of p.capabilities) {
    const m = p.raw.get(c.slug) as Record<string, any>;
    manifests.set(c.slug, { output_field_reliability: m?.output_field_reliability ?? {}, example_input: m?.test_fixtures?.known_answer?.input ?? m?.test_fixtures?.health_check_input ?? null, gdpr_art_22_classification: m?.gdpr_art_22_classification });
  }
  return { mode: "manifests", source: "repository manifests", loaded_at: "", facts: p.facts, capabilities: p.capabilities, solutions: [], x402: p.x402, trust: new Map(), manifests, limitations: p.limitations, solutionLimitations: new Map(), };
}

/** The tools the site builds a /tools/<slug> page for (the catalogue's visible tools, not every manifest). */
const visibleTools = new Set(allTools(previewData()).map((t) => t.slug));
const blocks = (g: Guide): Block[] => g.sections.flatMap((s) => s.blocks);
const codeOf = (g: Guide) => blocks(g).flatMap((b) => (b.kind === "code" ? b.panels.map((p) => p.code) : []));
/** All prose of a guide: summary, steps, headings and non-code blocks. */
const proseOf = (g: Guide): string[] => [
  g.summary, ...g.steps,
  ...g.sections.flatMap((s) => [s.heading, ...s.blocks.flatMap((b): string[] => (b.kind === "p" || b.kind === "h3" ? [b.text] : b.kind === "ul" || b.kind === "ol" ? b.items : b.kind === "table" ? [...b.head, ...b.rows.flat()] : []))]),
];
const textOf = (g: Guide) => [g.title, g.description, ...proseOf(g), ...codeOf(g)].join("\n");

test("every guide has a unique slug, a known group, a one-line description and a short answer", () => {
  assert.ok(guides.length >= 40);
  assert.equal(new Set(guides.map((g) => g.slug)).size, guides.length);
  for (const g of guides) {
    assert.ok(GROUPS.some((x) => x.id === g.group), g.slug);
    assert.ok(g.description.length >= 40 && g.description.length <= 200, `${g.slug}: description length ${g.description.length}`);
    assert.ok(g.summary.length > 40, `${g.slug}: needs a short answer`);
    assert.ok(g.sections.length >= 2, g.slug);
    assert.ok(g.tools.length >= 1, g.slug);
  }
});

test("every guide renders: tokens resolve against the catalogue and no markup or token is left over", () => {
  const d = previewData();
  for (const g of guides) {
    const r = resolveGuide(g, d);
    const all = [r.summary, ...r.steps, ...r.sections.flatMap((s) => s.blocks.flatMap((b): string[] => (b.kind === "p" || b.kind === "h3" ? [b.text] : b.kind === "ul" || b.kind === "ol" ? b.items : b.kind === "table" ? [...b.head, ...b.rows.flat()] : b.panels.map((p) => p.code))))];
    for (const t of all) {
      assert.doesNotMatch(t, /\{\{\w+:[\w.-]+\}\}/, `${g.slug}: unresolved token in "${t.slice(0, 60)}"`);
      assert.ok(!/<script|<iframe|javascript:/i.test(renderInline(t)), g.slug);
    }
    assert.equal(r.toolRows.length, g.tools.length);
  }
});

test("a token that names a tool the catalogue lacks, or a free tool priced, fails the build", () => {
  const d = previewData();
  assert.throws(() => resolveTokens("{{price:no-such-tool}}", d, "t"), /not a visible tool/);
  assert.throws(() => resolveTokens("{{price:iban-validate}}", d, "t"), /free tool/);
  assert.match(resolveTokens("{{cost:iban-validate}} {{price:vat-validate}}", d, "t"), /^free €0\.02$/);
  assert.equal(resolveTokens("{{fact:support_email}}", d, "t"), SUPPORT_EMAIL);
  assert.throws(() => resolveTokens("{{fact:nope}}", d, "t"), /unknown fact/);
});

test("while a tool is paused, guides that need it are left out, the rest lose its row, and all of them resolve", () => {
  const d = previewData();
  const bundles = knownBundles().map((slug) => ({ slug })) as unknown as typeof d.solutions;
  const live = (...paused: string[]) => ({ ...d, mode: "live" as const, capabilities: d.capabilities.filter((c) => !paused.includes(c.slug)), solutions: bundles.filter((s) => !paused.includes(s.slug)) });
  assert.equal(publishedGuides(live()).length, guides.length);
  for (const tool of new Set(guides.flatMap((g) => g.tools))) {
    const published = publishedGuides(live(tool));
    for (const g of guides) if (g.tools[0] === tool) assert.ok(!published.includes(g), `${g.slug} needs ${tool}`);
    for (const g of published) assert.deepEqual(resolveGuide(g, live(tool)).toolRows.map((r) => r.slug), g.tools.filter((s) => s !== tool), `${g.slug} without ${tool}`);
  }
  // The DOI guide only recommends paper-details; it stays. Its own tool, or one its code calls, takes a guide down.
  const has = (slug: string, paused: string) => publishedGuides(live(paused)).some((g) => g.slug === slug);
  assert.ok(has("doi-lookup-api", "paper-details"));
  assert.ok(!has("doi-lookup-api", "doi-resolve"));
  assert.ok(!has("aml-screening-agent-workflow", "adverse-media-check"));
  // So does a bundled check its code calls.
  assert.ok(!has("multi-step-due-diligence-agent", "kyb-complete-uk"));
  assert.equal(publishedGuides(live("kyb-complete-uk")).length, guides.length - 1);
});

test("a guide that names a tool that does not exist still fails a live build", () => {
  const g = { ...guides[0], tools: [...guides[0].tools, "no-such-tool"] };
  const d = { ...previewData(), mode: "live" as const };
  assert.deepEqual(publishedGuides(d, [g]), [g]);
  assert.throws(() => resolveGuide(g, d), /tool "no-such-tool" is not a visible tool/);
});

test("every tool a guide names, and every /tools/ link in its text, is a tool the site builds a page for", () => {
  for (const g of guides) {
    for (const s of g.tools) assert.ok(manifestSlugs.has(s) && visibleTools.has(s), `${g.slug}: tools: ${s}`);
    const links = [...textOf(g).matchAll(/\/tools\/([a-z0-9-]+)/g)].map((m) => m[1]);
    for (const s of links) assert.ok(manifestSlugs.has(s) && visibleTools.has(s), `${g.slug}: links to /tools/${s}, which the site does not build`);
    for (const slug of [...codeOf(g).join("\n").matchAll(/(?:capability_slug|slug)["']?\s*[:=]\s*["']([a-z0-9-]+)["']/g)].map((m) => m[1])) assert.ok(manifestSlugs.has(slug) && visibleTools.has(slug), `${g.slug}: code calls ${slug}`);
  }
});

test("the page the guides send readers to for bundled checks exists (there is no /solutions page)", () => {
  assert.equal(existsSync(resolve(repo, "apps/web/src/pages/solutions/index.astro")), false);
  assert.match(readFileSync(resolve(repo, "apps/web/src/pages/tools/index.astro"), "utf8"), /id="bundled"/);
  for (const g of guides) assert.doesNotMatch(textOf(g), /\]\(\/solutions\)/, g.slug);
});

// Packages -------------------------------------------------------------------------------------

function packageNames(): { all: Set<string>; deprecated: Set<string> } {
  const all = new Set<string>(), deprecated = new Set<string>();
  for (const dir of readdirSync(resolve(repo, "packages"))) {
    const base = resolve(repo, "packages", dir);
    let name: string | undefined;
    if (existsSync(resolve(base, "package.json"))) name = JSON.parse(readFileSync(resolve(base, "package.json"), "utf8")).name;
    else if (existsSync(resolve(base, "pyproject.toml"))) name = readFileSync(resolve(base, "pyproject.toml"), "utf8").match(/^name\s*=\s*"([^"]+)"/m)?.[1];
    if (!name) continue;
    all.add(name);
    if (existsSync(resolve(base, "DEPRECATED.md"))) deprecated.add(name);
  }
  return { all, deprecated };
}
/** Third-party packages the examples may install or import (frameworks and model clients). */
const THIRD_PARTY = new Set(["langchain-openai", "crewai", "pydantic-ai", "httpx", "openai", "viem", "@x402/core", "@x402/evm"]);
const normalise = (s: string) => s.replace(/_/g, "-");

/** Package names a guide installs (pip, npm, npx) or imports. */
export function namedPackages(code: string): string[] {
  const out: string[] = [];
  for (const m of code.matchAll(/(?:pip install|npm install|npm i)\s+([^\n]+)/g)) out.push(...m[1].trim().split(/\s+/).filter((t) => !t.startsWith("-")));
  for (const m of code.matchAll(/npx\s+(?:-y\s+)?([@\w./-]+)/g)) out.push(m[1]);
  for (const m of code.matchAll(/^\s*(?:from|import)\s+([\w.]+)/gm)) out.push(m[1].split(".")[0]);
  for (const m of code.matchAll(/from\s+["']([^"']+)["']/g)) out.push(m[1]);
  return out.map(normalise);
}

test("no guide names a package that is not under packages/, or one that is deprecated", () => {
  const { all, deprecated } = packageNames();
  const known = new Set([...all].map(normalise));
  const stdlibOrFramework = new Set(["os", "datetime", "json", "re", "time", "agents"]);
  let checked = 0;
  for (const g of guides) {
    for (const name of namedPackages(codeOf(g).join("\n"))) {
      checked++;
      if (/strale/.test(name)) assert.ok(known.has(name), `${g.slug}: names ${name}, which is not a package under packages/`);
      else assert.ok(THIRD_PARTY.has(name) || stdlibOrFramework.has(name), `${g.slug}: names ${name}, which is not a Strale package or a listed framework`);
      assert.ok(![...deprecated].map(normalise).includes(name), `${g.slug}: names deprecated package ${name}`);
    }
    // Prose and steps too: a Strale package name written in words.
    for (const m of proseOf(g).join("\n").matchAll(/`([\w@/.-]*strale[\w-]*)`/g)) {
      const n = normalise(m[1]);
      if (/^(strale-mcp|straleio|langchain-strale|crewai-strale)$/.test(n)) continue;
      if (/^strale_/.test(m[1]) || /^STRALE_/.test(m[1])) continue;
      assert.ok(known.has(n) && !deprecated.has(m[1]), `${g.slug}: prose names ${m[1]}`);
    }
  }
  assert.ok(checked > 40);
});

test("the package-name check catches an invented or deprecated package", () => {
  const { all, deprecated } = packageNames();
  const bad = namedPackages("# pip install straleio strale-fallback pydantic-ai-strale");
  assert.ok(bad.includes("strale-fallback") && !new Set([...all].map(normalise)).has("strale-fallback"));
  assert.ok([...deprecated].map(normalise).includes("pydantic-ai-strale") && bad.includes("pydantic-ai-strale"));
});

// Endpoints ------------------------------------------------------------------------------------

test("API paths in guides are routes the API mounts, and nothing from the deleted quality endpoints", () => {
  const app = readFileSync(resolve(repo, "apps/api/src/app.ts"), "utf8");
  const mounts = [...app.matchAll(/app\.route\("(\/[^"]+)"/g)].map((m) => m[1]);
  for (const g of guides) {
    const t = textOf(g);
    for (const m of t.matchAll(/(?:api\.strale\.io)?(\/(?:v1|x402)\/[\w/{}<>:.-]*)/g)) {
      const p = m[1].replace(/\/$/, "");
      if (p.startsWith("/x402")) continue;
      assert.ok(mounts.some((x) => p === x || p.startsWith(x + "/")), `${g.slug}: ${p} is not a mounted route`);
      assert.ok(!/\/quality|min_sqs|\/trust\//.test(p), `${g.slug}: ${p}`);
    }
  }
});

// Example calls --------------------------------------------------------------------------------

/** Each capability_slug in code with the keys of the inputs object that follows it. */
function calls(code: string): { slug: string; keys: string[]; ceiling: number | null; text: string }[] {
  const out: { slug: string; keys: string[]; ceiling: number | null; text: string }[] = [];
  for (const m of code.matchAll(/capability_slug["']?\s*[:=]\s*["']([a-z0-9-]+)["']/g)) {
    const rest = code.slice(m.index!, m.index! + 600);
    const at = rest.search(/inputs["']?\s*[:=]\s*/);
    let keys: string[] = [];
    if (at >= 0) {
      const open = rest.indexOf("{", at);
      let depth = 0, end = open;
      for (let i = open; i < rest.length; i++) {
        if (rest[i] === "{") depth++;
        if (rest[i] === "}" && --depth === 0) { end = i; break; }
      }
      const body = rest.slice(open + 1, end);
      try {
        // JSON requests can contain URLs and nested headers; inspect only input keys.
        keys = Object.keys(JSON.parse(`{${body}}`));
      } catch {
        // Python/TypeScript examples can contain expressions instead of JSON values.
        keys = [...body.matchAll(/(?:^|[,{])\s*["']?([a-z_]+)["']?\s*:/g)].map((k) => k[1]);
        keys = depth === 0 && !body.includes("{") ? keys : keys.slice(0, 1);
      }
    }
    // A batch call (POST /v1/do/batch) carries one ceiling for all its items.
    const cap = rest.match(/max_(?:total_)?price_cents["']?\s*[:=]\s*(\d+)/);
    out.push({ slug: m[1], keys, ceiling: cap ? Number(cap[1]) : null, text: rest });
  }
  return out;
}

test("call inspection distinguishes URL values and nested headers from input names", () => {
  const parsed = calls('"capability_slug":"http-to-curl", "inputs":{"url":"https://api.strale.io/v1/capabilities","headers":{"Accept":"application/json"},"unexpected_field":true}, "max_price_cents":2');
  assert.deepEqual(parsed[0].keys, ["url", "headers", "unexpected_field"]);
  assert.equal(parsed[0].ceiling, 2);
});

test("example calls send inputs the tool's schema has, and every SDK call carries a price ceiling that covers the price", () => {
  const d = previewData();
  const price = new Map(d.capabilities.map((c) => [c.slug, c.price_cents]));
  let n = 0;
  for (const g of guides) {
    for (const block of codeOf(g)) for (const c of calls(block)) {
      n++;
      // Without a key, only free tools run and the ceiling is optional (docs: max_price_cents).
      const keyless = /curl/.test(block) && !/Authorization/.test(block);
      const props = Object.keys(manifest(c.slug).input_schema?.properties ?? {});
      for (const k of c.keys) assert.ok(props.includes(k), `${g.slug}: ${c.slug} has no input "${k}" (has ${props.join(", ")})`);
      if (keyless) continue;
      assert.ok(c.ceiling !== null, `${g.slug}: the call to ${c.slug} has no max_price_cents`);
      assert.ok(c.ceiling! >= (price.get(c.slug) ?? 0), `${g.slug}: ceiling ${c.ceiling} is below ${c.slug}'s price ${price.get(c.slug)}`);
    }
  }
  assert.ok(n > 15, `only ${n} calls checked`);
});

test("Python DoRequest calls always carry max_price_cents (the dataclass requires it)", () => {
  for (const g of guides) {
    for (const code of codeOf(g)) {
      for (const part of code.split("DoRequest(").slice(1)) {
        if (/^\s*$/.test(part.split("\n")[0]) || part.startsWith(")")) continue;
        const close = part.search(/\)\)?\s*(\.output)?\s*$|\n\)|\)\)/m);
        assert.match(part.slice(0, close > 0 ? close : 400), /max_price_cents/, `${g.slug}: DoRequest without max_price_cents`);
      }
    }
  }
});

// Content rules --------------------------------------------------------------------------------

test("catalogue facts are tokens: no price, count or retention period typed into prose", () => {
  for (const g of guides) {
    for (const t of [g.description, ...proseOf(g)]) {
      const plain = t.replace(/\{\{[^}]+\}\}/g, "").replace(/`[^`]*`/g, "");
      assert.doesNotMatch(plain, /[€$]\s?\d/, `${g.slug}: a price in "${plain.slice(0, 80)}"`);
      assert.doesNotMatch(plain, /\b\d{2,}\s+(tools|capabilities|countries|solutions|free calls|days)\b/i, `${g.slug}: a count in "${plain.slice(0, 80)}"`);
    }
  }
});

test("retired framing and deleted features stay out of the guides", () => {
  const banned = [/\bSQS\b/, /quality score/i, /trust layer/i, /min_sqs/, /free[- ]tier/i, /\bscrap(e|es|ing|ed|er|ers)\b/i, /anti-bot/i, /allabolag/i, /\bsign in\b/i, /Colorado AI Act/i, /immutable/i];
  for (const g of guides) for (const re of banned) assert.doesNotMatch(textOf(g), re, `${g.slug}: ${re}`);
});

test("guide text does not hard-code the site's address", () => {
  // Only the API host may be named, and then only as api.strale.io.
  for (const g of guides) assert.doesNotMatch(textOf(g), /(?<!api\.)strale\.(dev|io)\b/, g.slug);
});

test("screening guides keep a person in the loop", () => {
  const screening = ["sanctions-check-langchain", "pep-check-ai-agent", "adverse-media-check-agent", "full-kyc-pipeline-python", "aml-screening-agent-workflow", "compliance-agent-strale-fallback", "kyc-mcp-cursor", "sanctions-pep-adverse-media-comparison", "kyb-workflow-crewai", "kyb-mcp-claude", "multi-step-due-diligence-agent"];
  for (const slug of screening) {
    const g = guides.find((x) => x.slug === slug)!;
    assert.match(textOf(g), /person|human/i, slug);
    assert.match(textOf(g), /review|decid|verdict/i, slug);
  }
});

// Index, countries, old addresses --------------------------------------------------------------

test("the index lists every guide exactly once, under a group that exists", () => {
  const listed = indexGroups().flatMap((g) => g.guides.map((x) => x.slug));
  assert.deepEqual([...listed].sort(), guides.map((g) => g.slug).sort());
  assert.equal(new Set(listed).size, listed.length);
});

test("the guide set preserves carried guides and includes the new company and filings guides", () => {
  const old = new Set<string>([...OLD_LEARN, ...OLD_GUIDES]);
  assert.equal(old.size, 55);
  assert.equal(Object.keys(PRUNED).length, 7);
  const carried = [...old].filter((s) => !Object.keys(PRUNED).includes(`/learn/${s}`));
  // New pages are not legacy URLs and must not be added to OLD_LEARN/OLD_GUIDES.
  const added = ["belgian-company-lookup-api", "sec-edgar-filings-api", "singapore-company-lookup-api", "page-speed-test-api", "http-to-curl-api", "latvian-company-lookup-api", "doi-lookup-api", "http-security-headers-api", "check-websites-after-deploy", "verify-supplier-registration-vat"];
  assert.deepEqual([...carried, ...added].sort(), guides.map((g) => g.slug).sort());
});

test("the VAT guide describes the adapter's empty strings and conditional UK availability", () => {
  const guide = guides.find((g) => g.slug === "vat-number-validation-api")!;
  const text = textOf(guide);
  assert.match(text, /"company_name": "", "company_address": ""/);
  assert.doesNotMatch(text, /"company_name": null|company_name null/);
  assert.match(text, /GB checks use HMRC only when its access is configured/);
  assert.match(text, /cache_age_hours/);
});

test("folded country guides are built guides, linked from their country page", () => {
  const isoByPath = new Map(Object.values(COUNTRY_BY_PREFIX).map((c) => [`/company-data/${c.path}`, c.iso]));
  assert.equal(Object.keys(FOLDED).length, 5);
  for (const [from, f] of Object.entries(FOLDED)) {
    const iso = isoByPath.get(f.country);
    assert.ok(iso, `${from}: ${f.country} is not a country page`);
    assert.ok(guides.some((g) => g.slug === f.guide), `${f.guide} is not a guide`);
    assert.ok(guidesForCountry(iso!).some((g) => g.slug === f.guide), `${f.guide} is not linked from ${f.country}`);
  }
});

test("no redirect starts at a built guide page, or points away from a built guide", () => {
  const built = new Set(guides.map((g) => `/guides/${g.slug}`));
  const rules = parseRedirects(readFileSync(resolve(import.meta.dirname, "../public/_redirects"), "utf8"));
  for (const r of [...guideRedirects().map((x) => ({ from: x.from, to: x.to })), ...rules]) {
    assert.ok(!built.has(r.from), `${r.from} is a built guide page; on Cloudflare Pages a redirect would hide it`);
    assert.ok(!r.to.startsWith("/company-data/") || !r.from.startsWith("/learn/") , `${r.from} -> ${r.to} points away from a guide to a country page`);
  }
  // A /learn address whose guide is built redirects to that guide.
  for (const r of guideRedirects().filter((x) => x.from.startsWith("/learn/") && built.has(`/guides/${x.from.slice(7)}`))) assert.equal(r.to, `/guides/${r.from.slice(7)}`);
});

test("the guide lines of public/_redirects equal guideRedirects(), in both directions", () => {
  const rules = parseRedirects(readFileSync(resolve(import.meta.dirname, "../public/_redirects"), "utf8"));
  const inFile = rules.filter((r) => r.from === "/learn" || r.from.startsWith("/learn/") || r.from === "/guides" || r.from.startsWith("/guides/")).map((r) => `${r.from} ${r.to} ${r.status}`).sort();
  const inCode = guideRedirects().map((r) => `${r.from} ${r.to} ${r.status}`).sort();
  assert.deepEqual(inFile, inCode);
});

test("every old guide address has a redirect or keeps its path, and every target exists", () => {
  const redirects = guideRedirects();
  const from = new Set(redirects.map((r) => r.from));
  for (const s of OLD_LEARN) assert.ok(from.has(`/learn/${s}`), s);
  const slugs = new Set(guides.map((g) => g.slug));
  const pages = new Set(["/guides", "/docs/mcp", "/docs/sdks", "/docs/x402"]);
  for (const r of redirects) {
    const t = r.to;
    const ok = pages.has(t) || (t.startsWith("/guides/") && slugs.has(t.slice(8))) || (t.startsWith("/tools/") && visibleTools.has(t.slice(7)));
    assert.ok(ok, `${r.from} -> ${t} does not exist`);
    assert.notEqual(r.from, r.to);
  }
  // The old /guides pages are live under the same address, so they need no rule.
  for (const s of OLD_GUIDES) assert.ok(slugs.has(s), s);
});

test("the parser reads the Markdown subset: tabs, tables, lists and questions", () => {
  const { summary, sections } = parseBlocks("Answer.\n\n## A\n\n```python One\nx\n```\n```bash Two\ny\n```\n\n| a | b |\n| --- | --- |\n| 1 | 2 |\n\n- one\n- two\n\n## Questions\n\n### Why?\n\nBecause.\n");
  assert.equal(summary, "Answer.");
  assert.equal(sections.length, 2);
  const kinds = sections[0].blocks.map((b) => b.kind);
  assert.deepEqual(kinds, ["code", "table", "ul"]);
  assert.equal((sections[0].blocks[0] as any).panels.length, 2);
  assert.throws(() => parseBlocks("## A\n\n```python\nnever closed"), /never closed/);
});
