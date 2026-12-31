// Temporary redirects for tools and bundled checks that are not on sale, added to the host's
// _redirects file at build time (src/endpoints/redirects.ts).
//
// Why: when a page disappears from the build, Cloudflare Pages goes on answering its address from
// its own cache for up to a week, old price included. Pages reads _redirects before any file or
// cached copy, so a rule here takes effect with the deploy.
//
// The rules are worked out, never listed by hand: every tool with a manifest, and every bundle the
// API's own definitions name, minus what the catalogue has on sale. A slug with a page is never
// redirected. 302, not 301, because a paused tool can return.
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { SOLUTIONS } from "../../../api/src/db/solution-catalogue.ts";
import { buildAllKybSolutions } from "../../../api/src/db/kyb-solution-builders.ts";
import { parseRedirects, resolveRedirect, type Rule } from "./redirects.ts";
import { REPO_ROOT } from "./site-data.ts";
import type { SiteData } from "./types.ts";

export const TOOLS_LISTING = "/tools";
export const BUNDLES_LISTING = "/tools#bundled";

/** Cloudflare Pages reads at most 2,000 static rules and 100 dynamic ones, and drops the rest without failing the deploy. */
export const PAGES_STATIC_LIMIT = 2000;
export const PAGES_DYNAMIC_LIMIT = 100;
/**
 * A last stop against a wrong list of known slugs. It cannot notice a catalogue that came back
 * incomplete: the repository knows about 480 slugs in all (December 2026), so even an empty one stays
 * below it. loadLive catches that, by comparing the lists with the platform facts. Half of what Pages reads,
 * because each rule is written twice: for the page and for its Markdown version.
 */
const MAX_OFF_SALE_RULES = PAGES_STATIC_LIMIT / 2;

/**
 * Bundles that exist only as database rows, with no definition in the repository. The live build
 * prints a warning for any bundle on sale that is neither here nor defined in apps/api/src/db.
 */
export const DATABASE_ONLY_BUNDLES = [
  "pre-merge-check", "domain-security-check", "repo-health-check", "api-quality-check",
  "kyb-essentials-sg", "kyb-complete-sg", "invoice-verify-sg",
];

/** Every tool with a page source: one manifest file per slug. */
export function knownTools(root: string): string[] {
  return readdirSync(resolve(root, "manifests")).filter((f) => f.endsWith(".yaml")).map((f) => f.slice(0, -".yaml".length)).sort();
}

/** Every bundle the API defines, on sale or not. */
export function knownBundles(): string[] {
  return [...new Set([...SOLUTIONS, ...buildAllKybSolutions()].map((s) => s.slug).concat(DATABASE_ONLY_BUNDLES))].sort();
}

type Catalogue = Pick<SiteData, "mode" | "capabilities" | "solutions">;

function missing(slugs: string[], onSale: { slug: string }[]): string[] {
  const live = new Set(onSale.map((x) => x.slug));
  return slugs.filter((s) => !live.has(s));
}

/**
 * Tools and bundled checks the repository knows and the live catalogue does not sell right now: the
 * quality floor or a person paused them. Pages that need one step aside until it returns, so a pause
 * never stops the site from building. A slug the repository does not know is a mistake and is not in
 * here, so it still fails the build. A preview build shows the repository's own catalogue, where a
 * missing slug is always a mistake: nothing is paused there, and CI catches it.
 */
export function pausedSlugs(d: Catalogue): { tools: Set<string>; bundles: Set<string> } {
  if (d.mode !== "live") return { tools: new Set(), bundles: new Set() };
  return { tools: new Set(missing(knownTools(REPO_ROOT), d.capabilities)), bundles: new Set(missing(knownBundles(), d.solutions)) };
}

/**
 * One 302 per known slug that is not on sale, and per page that is left out because of one (`hidden`),
 * skipping any address an existing rule already answers.
 */
export function offSaleRules(d: Catalogue, known: { tools: string[]; bundles: string[] }, existing: Rule[], hidden: { guides: string[]; useCases: string[] } = { guides: [], useCases: [] }): Rule[] {
  const rules = [
    ...missing(known.tools, d.capabilities).map((s) => ({ from: `/tools/${s}`, to: TOOLS_LISTING, status: 302 })),
    // A preview build has no bundles at all, so absence there says nothing about what is on sale.
    ...(d.mode === "live" ? missing(known.bundles, d.solutions).map((s) => ({ from: `/solutions/${s}`, to: BUNDLES_LISTING, status: 302 })) : []),
    ...hidden.guides.map((s) => ({ from: `/guides/${s}`, to: "/guides", status: 302 })),
    ...hidden.useCases.map((s) => ({ from: `/use-cases/${s}`, to: "/use-cases", status: 302 })),
  ].filter((r) => !resolveRedirect(existing, r.from));
  if (rules.length > MAX_OFF_SALE_RULES) throw new Error(`${rules.length} off-sale redirects is more than ${MAX_OFF_SALE_RULES}; refusing to build`);
  return rules;
}

/** How Pages counts a file: exact rules are static only until the first rule with * or :name; everything from there on is dynamic. */
export function pagesRuleCounts(rules: Rule[]): { static: number; dynamic: number } {
  const first = rules.findIndex((r) => /\*|:[A-Za-z]/.test(r.from));
  const fixed = first === -1 ? rules.length : first;
  return { static: fixed, dynamic: rules.length - fixed };
}

/** The same rule for the page's text version ("/tools/x.md"), which the host would keep in its cache just as long. */
const textVersionRule = (r: Rule): Rule => ({ from: `${r.from}.md`, to: `${r.to.replace(/#.*/, "")}.md`, status: r.status });

/** The _redirects file to publish. The generated rules go first: after the first dynamic rule they would count against the limit of 100. */
export function renderRedirects(handWritten: string, rules: Rule[]): string {
  const text = [
    "# Generated at build time (src/lib/off-sale.ts): tools and bundled checks that are not on sale.",
    ...rules.flatMap((r) => [r, textVersionRule(r)]).map((r) => `${r.from}  ${r.to}  ${r.status}`),
    "",
    handWritten,
  ].join("\n");
  const counts = pagesRuleCounts(parseRedirects(text));
  if (counts.static > PAGES_STATIC_LIMIT || counts.dynamic > PAGES_DYNAMIC_LIMIT) {
    throw new Error(`_redirects has ${counts.static} static and ${counts.dynamic} dynamic rules; Cloudflare Pages reads ${PAGES_STATIC_LIMIT} and ${PAGES_DYNAMIC_LIMIT}`);
  }
  return text;
}
