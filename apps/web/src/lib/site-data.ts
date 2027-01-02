// The one place pages get catalogue data from. Loaded once per build.
//
//   STRALE_SITE_DATA=live (default)  read the production API (STRALE_API_BASE, default https://api.strale.io)
//   STRALE_SITE_DATA=manifests       preview from this repository's manifests; every page shows a preview banner
//
// Counts, prices, countries and eligibility are always computed from this
// data, never typed into a page (CLAUDE.md drift-prevention rules).
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "yaml";
import { loadLive } from "./load-live.ts";
import { loadPreview } from "./load-preview.ts";
import type { Capability, DataMode, ManifestExtras, SiteData, Solution, X402Item } from "./types.ts";
import { COUNTRY_BY_PREFIX, companyDataPrefix, type Country } from "../content/countries.ts";
import { jobFor, type JobId } from "../content/jobs.ts";

/** The repository root: the nearest ancestor of the working directory that holds manifests/ and apps/web/. */
export const REPO_ROOT = (() => {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, "manifests")) && existsSync(resolve(dir, "apps/web"))) return dir;
    dir = resolve(dir, "..");
  }
  throw new Error(`apps/web must build inside the strale repository; no manifests/ above ${process.cwd()}`);
})();
export const API_BASE = (process.env.STRALE_API_BASE ?? "https://api.strale.io").replace(/\/$/, "");

function dataMode(): DataMode {
  const v = process.env.STRALE_SITE_DATA ?? "live";
  if (v !== "live" && v !== "manifests") throw new Error(`STRALE_SITE_DATA must be "live" or "manifests", not "${v}"`);
  return v;
}

function readManifest(slug: string, cache?: Map<string, Record<string, unknown>>): Record<string, any> | null {
  if (cache?.has(slug)) return cache.get(slug) as Record<string, any>;
  const p = resolve(REPO_ROOT, "manifests", `${slug}.yaml`);
  return existsSync(p) ? (parse(readFileSync(p, "utf8")) as Record<string, any>) : null;
}

// Fields a test fixture sets so that a test run costs nothing. A visitor's example must not carry them:
// copied into a real call, they return a test answer instead of a check.
const TEST_ONLY_INPUTS = ["test_outcome"];

function publicExample(input: Record<string, unknown> | null): Record<string, unknown> | null {
  return input && Object.fromEntries(Object.entries(input).filter(([k]) => !TEST_ONLY_INPUTS.includes(k)));
}

function extras(m: Record<string, any> | null): ManifestExtras {
  return {
    output_field_reliability: m?.output_field_reliability ?? {},
    example_input: publicExample(m?.example_input ?? m?.test_fixtures?.known_answer?.input ?? m?.test_fixtures?.health_check_input ?? null),
    gdpr_art_22_classification: m?.gdpr_art_22_classification,
    example_is_invented: m?.example_is_invented === true,
  };
}

/** Shown with every example answer that its manifest marks `example_is_invented: true`. */
export const INVENTED_EXAMPLE = "This example is invented. We wrote it to show what comes back; it is not a real result.";

/**
 * A catalogue row with the texts this repository decides. A tool's name and description are
 * manifest-canonical (capability-field-authority.ts): the database holds a copy that a startup
 * migration or sync brings up to date after deploy. The site is built from this repository, so it
 * reads the canonical text rather than a copy that can lag it. The same goes for an invented
 * example: the page calls it invented, so it must never show a stored answer in its place.
 */
export function withRepositoryTexts(c: Capability, m: Record<string, any> | null): Capability {
  return {
    ...c,
    name: typeof m?.name === "string" ? m.name : c.name,
    description: typeof m?.description === "string" ? m.description : c.description,
    output_schema: m?.example_is_invented === true ? { ...c.output_schema, example: m.output_schema.example } : c.output_schema,
  };
}

/** Scaffolding rows that must never reach a storefront (mirrors isInternalArtifact in apps/api/src/routes/a2a.ts). */
// Deliberately narrow, as there: a plain test- prefix would drop test-case-generate, a real tool.
export function isInternalSlug(slug: string): boolean {
  return /-delete-me$|^zzz-|test-solution/.test(slug);
}

let cached: Promise<SiteData> | null = null;

export function getSiteData(): Promise<SiteData> {
  cached ??= (async () => {
    const mode = dataMode();
    if (!existsSync(resolve(REPO_ROOT, "manifests"))) throw new Error(`Build must run from apps/web inside the strale repository (no manifests/ at ${REPO_ROOT})`);
    const base = mode === "live" ? await loadLive(API_BASE) : loadPreview(REPO_ROOT);
    const raw = "raw" in base ? (base.raw as Map<string, Record<string, unknown>>) : undefined;
    const manifests = new Map<string, ManifestExtras>();
    const capabilities = base.capabilities.filter((c) => !isInternalSlug(c.slug)).map((c) => {
      const m = readManifest(c.slug, raw);
      manifests.set(c.slug, extras(m));
      return withRepositoryTexts(c, m);
    });
    return {
      mode,
      source: mode === "live" ? API_BASE : "repository manifests",
      loaded_at: new Date().toISOString(),
      facts: base.facts,
      capabilities: capabilities.sort((a, b) => a.name.localeCompare(b.name)),
      // Internal scaffolding rows are never storefront items; the A2A card filters them the same way.
      solutions: base.solutions.filter((s) => !isInternalSlug(s.slug)),
      x402: base.x402,
      trust: base.trust,
      manifests,
      limitations: base.limitations,
      solutionLimitations: base.solutionLimitations,
    };
  })();
  return cached;
}

// ---------- derived views ----------

export interface Tool extends Capability {
  job: JobId;
  x402: X402Item | null;
  free: boolean;
  country: Country | null;
}

export function tools(d: SiteData): Tool[] {
  const x402 = new Map(d.x402.capabilities.map((x) => [x.slug, x]));
  const free = new Set(d.facts.capability_counts.free_tier_slugs);
  return d.capabilities.map((c) => {
    const job = jobFor(c.slug, c.category);
    if (!job) throw new Error(`Tool ${c.slug} has category "${c.category}", which apps/web/src/content/jobs.ts does not place in a job group`);
    const prefix = companyDataPrefix(c.slug);
    return { ...c, job, x402: x402.get(c.slug) ?? null, free: free.has(c.slug), country: prefix ? COUNTRY_BY_PREFIX[prefix] ?? null : null };
  });
}

export function toolBySlug(d: SiteData): Map<string, Tool> {
  return new Map(tools(d).map((t) => [t.slug, t]));
}

export interface CountryCoverage extends Country {
  tools: Tool[];
}

/** Countries with at least one live registry tool, from the catalogue. */
export function coverage(d: SiteData): CountryCoverage[] {
  const by = new Map<string, CountryCoverage>();
  for (const t of tools(d)) {
    if (!t.country) continue;
    const entry = by.get(t.country.iso) ?? { ...t.country, tools: [] };
    entry.tools.push(t);
    by.set(t.country.iso, entry);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function solutionsFor(d: SiteData, slug: string): Solution[] {
  return d.solutions.filter((s) => s.capabilities.includes(slug));
}
