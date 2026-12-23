import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { meteredVendorFetch } from "../lib/metered-vendor-fetch.js";
import {
  resolveSerperLinks,
  startSerperBudget,
  usableResultUrl,
} from "../lib/serper-links.js";
import { logError } from "../lib/log.js";
import { lookUpAllWithRetry } from "../lib/retry.js";
import { screenAs, type ScreenAs } from "./lib/screening-input.js";

/**
 * Adverse media screening via Dilisense (primary) + Serper Google search (fallback).
 *
 * Dilisense provides structured media intelligence with pre-categorized results.
 * Serper fallback: Google search with adverse media keywords, keyword-based
 * category classification. Explicit source attribution — never silent.
 *
 * No LLM fallback. If both fail, throws hard error.
 *
 * Person or company (2026-12-23). Dilisense has one endpoint that reads only
 * the people named in an article and one that reads only the entities. The
 * name is routed by the same rule as sanctions-check (screenAs), and a name
 * that could be either is searched both ways. Both searches must answer: one
 * that still fails after its repeat is never left out of the answer. The whole
 * answer then comes from the fallback, unless the search that did answer found
 * coverage. In that case the call fails, uncharged, because a weaker source
 * must not replace hits we already hold.
 */

const DILISENSE_MEDIA_API = "https://api.dilisense.com/v1/media";
const SERPER_API = "https://google.serper.dev/search";

/** Longest the first attempt of a vendor search may take, and the vendor searches of one call together. */
const DILISENSE_TIMEOUT_MS = 20_000;
/** A repeated search gets less, so the fallback still fits in the call's time limit. */
const DILISENSE_REPEAT_TIMEOUT_MS = 5_000;

// Documented thresholds — kept in sync with computeRiskLevel(). Surfaced in output
// so a compliance reviewer can see the rule used to assign a risk_level to a payee.
const RISK_LEVEL_THRESHOLDS = {
  none: "total_hits == 0",
  low: "total_hits > 0 AND no hits in severe categories (financial_crime, organized_crime, terrorism, violent_crime)",
  medium: "1+ hits in any severe category",
  high: "10+ hits in any single severe category",
} as const;

const DILISENSE_LISTS_QUERIED = {
  collection: "dilisense/adverse-media",
  source_count: 235000,
  version: null as string | null,
  last_updated_at: null as string | null,
} as const;

const SERPER_LISTS_QUERIED = {
  collection: "google-serper",
  source_count: null as number | null,
  version: null as string | null,
  last_updated_at: null as string | null,
} as const;

// ─── Dilisense types ────────────────────────────────────────────────────────

interface MediaArticle {
  timestamp: string;
  id?: string;
  language: string;
  headline: string;
  source_link: string;
  body: string;
}

interface NewsExposure {
  category: string;
  hits: number;
  articles?: MediaArticle[];
}

interface DilisenseMediaResponse {
  timestamp: string;
  total_hits: number;
  news_exposures: Record<string, NewsExposure>;
}

// ─── Shared risk computation ────────────────────────────────────────────────

const SEVERE_CATEGORIES = ["financial_crime", "organized_crime", "terrorism", "violent_crime"] as const;

function isSevere(category: string): boolean {
  return (SEVERE_CATEGORIES as readonly string[]).includes(category);
}

function computeRiskLevel(categories: Record<string, number>, totalHits: number): "none" | "low" | "medium" | "high" {
  if (totalHits === 0) return "none";
  const severeHits = SEVERE_CATEGORIES.reduce((sum, cat) => sum + (categories[cat] ?? 0), 0);
  if (severeHits === 0) return "low";
  if (SEVERE_CATEGORIES.some((cat) => (categories[cat] ?? 0) >= 10)) return "high";
  return "medium";
}

// ─── Serper keyword classification ──────────────────────────────────────────

const CATEGORY_KEYWORDS: Record<string, string[]> = {
  violent_crime: ["murder", "assault", "violence", "killed", "shooting", "attack"],
  terrorism: ["terror", "extremis", "radical", "bomb", "isis", "al-qaeda"],
  financial_crime: ["fraud", "embezzle", "launder", "bribe", "corrupt", "ponzi", "scam", "insider trading", "tax evasion"],
  regulatory: ["fine", "penalty", "regulator", "compliance", "violation", "sanction", "investigation", "enforcement", "lawsuit", "sued", "settlement"],
  organized_crime: ["cartel", "trafficking", "smuggl", "mafia", "organized crime", "racket"],
  political: ["political", "lobby", "campaign finance", "donation scandal"],
};

function classifyArticle(title: string, snippet: string): string {
  const text = `${title} ${snippet}`.toLowerCase();
  for (const [category, keywords] of Object.entries(CATEGORY_KEYWORDS)) {
    if (keywords.some((kw) => text.includes(kw))) return category;
  }
  return "other";
}

// ─── Dilisense path ─────────────────────────────────────────────────────────

type SideAnswer = { side: ScreenAs; data: DilisenseMediaResponse };

async function queryDilisense(
  name: string,
  side: ScreenAs,
  apiKey: string,
  timeoutMs: number,
): Promise<DilisenseMediaResponse> {
  const endpoint = side === "company" ? "checkEntity" : "checkIndividual";
  const oneYearAgo = new Date();
  oneYearAgo.setFullYear(oneYearAgo.getFullYear() - 1);
  const startDate = oneYearAgo.toISOString().slice(0, 10);

  const params = new URLSearchParams({ names: name, fetch_articles: "true", start_date: startDate });
  const url = `${DILISENSE_MEDIA_API}/${endpoint}?${params}`;

  const res = await meteredVendorFetch("dilisense", url, {
    method: "GET",
    headers: { "x-api-key": apiKey },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const status = res.status;
    // 4xx validation errors should propagate, not trigger fallback
    if (status >= 400 && status < 500 && status !== 429) {
      throw new Error(`Dilisense validation error: HTTP ${status}`);
    }
    // 429 (quota) or 5xx: repeated once, then the fallback.
    throw new Error(`Dilisense media API unavailable: HTTP ${status}`);
  }

  const data = (await res.json()) as DilisenseMediaResponse;
  // A 200 without counts is not a search with no hits.
  const exposures = data?.news_exposures;
  if (
    !Number.isFinite(data?.total_hits) || !exposures || typeof exposures !== "object" ||
    !Object.values(exposures).every((e) => Number.isFinite(e?.hits))
  ) {
    throw new Error("Dilisense media API unavailable: answer had no hit counts");
  }
  return data;
}

/** The same article in two answers: its link without the fragment, or the vendor's article id when it has none. */
function articleKey(a: MediaArticle): string | null {
  return a.source_link?.trim().replace(/#.*$/, "") || a.id || null;
}

/**
 * One result from one or two Dilisense answers.
 *
 * The vendor's `hits` counts every match in its index, but it lists at most ten
 * articles per category. So, per category, the two counts are added and each
 * article both sides listed is taken off once. That is exact while both lists
 * are complete. When one is not, an article beyond the listed ten may still be
 * counted twice: the count is then the most there can be, and
 * `hit_counts_may_include_duplicates` says so. The other choice, the larger of
 * the two counts, would drop real coverage.
 *
 * By the vendor's documentation this cannot move `risk_level`: a list is only
 * cut short past ten hits, and ten in one severe category on one side alone is
 * already the top level.
 */
function mergeAnswers(answers: SideAnswer[]) {
  const categories: Record<string, number> = {};
  let totalHits = 0;
  let mayIncludeDuplicates = false;

  for (const { data } of answers) {
    totalHits += data.total_hits;
    for (const [cat, exposure] of Object.entries(data.news_exposures)) {
      categories[cat] = (categories[cat] ?? 0) + exposure.hits;
    }
  }

  if (answers.length === 2) {
    const [a, b] = answers.map(({ data }) => data);
    for (const cat of Object.keys(a.news_exposures)) {
      const sides = [a.news_exposures[cat], b.news_exposures[cat]];
      if (!sides[1] || sides.some((s) => s.hits === 0)) continue;
      const keys = sides.map((s) => (s.articles ?? []).map(articleKey));
      const listed = new Set(keys[0]);
      const shared = new Set(keys[1].filter((k) => k !== null && listed.has(k))).size;
      categories[cat] -= shared;
      totalHits -= shared;
      if (sides.some((s, i) => keys[i].filter((k) => k !== null).length < s.hits)) mayIncludeDuplicates = true;
    }
    // total_hits can hold matches outside every category; those carry no
    // articles, so an overlap between the two sides cannot be seen.
    const uncategorised = (d: DilisenseMediaResponse) =>
      d.total_hits - Object.values(d.news_exposures).reduce((sum, e) => sum + e.hits, 0);
    if (uncategorised(a) > 0 && uncategorised(b) > 0) mayIncludeDuplicates = true;
  }

  // Each article is listed once, under a severe category when it has one, with
  // the side or sides that found it.
  type Listed = { headline: string; source_link: string; timestamp: string; language: string; category: string; matched_as: ScreenAs[] };
  const articles: Listed[] = [];
  const byKey = new Map<string, Listed>();
  for (const { side, data } of answers) {
    for (const [category, exposure] of Object.entries(data.news_exposures)) {
      for (const article of exposure.articles ?? []) {
        const key = articleKey(article);
        const known = key === null ? undefined : byKey.get(key);
        if (known) {
          if (!known.matched_as.includes(side)) known.matched_as.push(side);
          if (!isSevere(known.category) && isSevere(category)) known.category = category;
          continue;
        }
        const listed: Listed = {
          headline: article.headline,
          source_link: article.source_link,
          timestamp: article.timestamp,
          language: article.language,
          category,
          matched_as: [side],
        };
        articles.push(listed);
        if (key !== null) byKey.set(key, listed);
      }
    }
  }
  articles.sort((x, y) => (y.timestamp ?? "").localeCompare(x.timestamp ?? ""));

  return { categories, totalHits, mayIncludeDuplicates, articles };
}

function dilisenseResult(name: string, sides: ScreenAs[], answers: SideAnswer[]) {
  const { categories, totalHits, mayIncludeDuplicates, articles } = mergeAnswers(answers);
  const now = new Date().toISOString();
  return {
    output: {
      query: name,
      screened_as: sides,
      risk_level: computeRiskLevel(categories, totalHits),
      risk_level_thresholds: RISK_LEVEL_THRESHOLDS,
      total_hits: totalHits,
      hit_counts_may_include_duplicates: mayIncludeDuplicates,
      categories,
      categories_found: Object.keys(categories).filter((cat) => categories[cat] > 0),
      severe_categories: SEVERE_CATEGORIES,
      top_articles: articles.slice(0, 10),
      lists_queried: DILISENSE_LISTS_QUERIED,
      screened_at: now,
      period: "last 12 months",
      source: "dilisense",
    },
    provenance: { source: "dilisense.com", fetched_at: now, acquisition_method: "vendor_api" as const, upstream_vendor: "dilisense" },
  };
}

// ─── Serper fallback path ───────────────────────────────────────────────────

async function querySerper(
  name: string,
  serperKey: string,
  fallbackReason: string,
): Promise<{
  output: Record<string, unknown>;
  provenance: { source: string; fetched_at: string; acquisition_method: "vendor_api"; upstream_vendor: string };
}> {
  // One budget for the search and the link resolution together. Round-2
  // review: 15 s for the search plus a slice for resolution could exceed the
  // 15 s SYNC_TRANSACTION_WALL_MS, turning a screening answer into an
  // infrastructure error. Taken at the top of the Serper leg, which is this
  // fallback's whole body.
  const budget = startSerperBudget();

  // Search for adverse media: company name + risk keywords
  const query = `"${name}" (fraud OR sanctions OR investigation OR lawsuit OR regulatory OR penalty)`;

  const res = await meteredVendorFetch("serper", SERPER_API, {
    method: "POST",
    headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
    body: JSON.stringify({ q: query, num: 20, tbs: "qdr:y" }), // last year
    signal: AbortSignal.timeout(budget.searchTimeoutMs),
  });

  if (!res.ok) {
    throw new Error(`Serper API error: HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    organic?: Array<{ title: string; link: string; snippet: string; date?: string }>;
  };

  // Google wraps every organic link past the top three in an opaque
  // `google.com/goto` redirect (2026-10-30), and Serper passes it through.
  // On a screening output that matters more than elsewhere: `source_link` is
  // what a compliance reviewer follows to check the hit, and a redirect is
  // not auditable evidence.
  const resolution = await resolveSerperLinks(data, serperKey, undefined, budget.resolveDeadline);
  const results = data.organic ?? [];

  // Classify each result by category
  const categories: Record<string, number> = {};
  const topArticles: Array<{
    headline: string;
    source_link: string | null;
    source_link_unresolved: boolean;
    timestamp: string | null;
    language: string | null;
    category: string;
  }> = [];

  for (const r of results) {
    const category = classifyArticle(r.title, r.snippet);
    categories[category] = (categories[category] ?? 0) + 1;
    // Serper does not return article publication date or language; emit null rather than fabricate (DEC-20260428-B).
    // The finding is kept either way. Dropping a hit because its link is
    // opaque would understate the risk on a screening output, which is the
    // worse failure here; an unopenable URL presented as a source is the
    // other. So the article stays, counted in `total_hits` and in its
    // category, and the link is reported absent rather than wrong
    // (DEC-20260428-B: never assert what the input does not support).
    topArticles.push({
      headline: r.title,
      source_link: usableResultUrl(r.link),
      source_link_unresolved: usableResultUrl(r.link) === null,
      timestamp: r.date ?? null,
      language: null,
      category,
    });
  }

  const emittedArticles = topArticles.slice(0, 10);
  const totalHits = results.length;
  const categoriesFound = Object.entries(categories).filter(([, v]) => v > 0).map(([k]) => k);

  const now = new Date().toISOString();
  return {
    output: {
      query: name,
      // This search takes no type: it finds the name whoever carries it, so it
      // covers both even when the caller named one.
      screened_as: ["person", "company"] satisfies ScreenAs[],
      risk_level: computeRiskLevel(categories, totalHits),
      risk_level_thresholds: RISK_LEVEL_THRESHOLDS,
      total_hits: totalHits,
      hit_counts_may_include_duplicates: false,
      categories,
      categories_found: categoriesFound,
      severe_categories: SEVERE_CATEGORIES,
      top_articles: emittedArticles,
      lists_queried: SERPER_LISTS_QUERIED,
      screened_at: now,
      period: "last 12 months",
      source: "serper",
      fallback_reason: fallbackReason,
      // Screening results whose source link Google would not let us open.
      // Nonzero means some `top_articles[].source_link` are null; the hits
      // themselves are still counted. Round-2 review: counted over the
      // articles this output emits, not over every wrapper in the response.
      unresolved_source_links: emittedArticles.filter((a) => a.source_link_unresolved).length,
      link_resolution_attempted: resolution.attempted,
    },
    provenance: { source: "google-serper", fetched_at: now, acquisition_method: "vendor_api", upstream_vendor: "serper" },
  };
}

// ─── Capability registration ────────────────────────────────────────────────

registerCapability("adverse-media-check", async (input: CapabilityInput) => {
  const name = (
    (input.name as string) ??
    (input.entity_name as string) ??
    (input.entity as string) ??
    (input.subject as string) ??
    ""
  ).trim();
  if (!name) {
    throw inputRefusal("'name' is required. Provide a person or company name to screen.", "name", "Send 'name' as a person or company name with at least 2 characters.");
  }
  if (name.length < 2) {
    throw inputRefusal("Name must be at least 2 characters for adverse media screening.", "name", "Send 'name' as a person or company name with at least 2 characters.");
  }

  const sides = screenAs(name, input.entity_type);

  // Primary: Dilisense
  const dilisenseKey = process.env.DILISENSE_API_KEY;
  if (dilisenseKey) {
    const startedAt = Date.now();
    const attempts = new Map<ScreenAs, number>();
    const answers = new Map<ScreenAs, DilisenseMediaResponse>();
    const sent: Array<Promise<DilisenseMediaResponse>> = [];
    try {
      const results = await lookUpAllWithRetry(sides, async (side) => {
        const attempt = (attempts.get(side) ?? 0) + 1;
        attempts.set(side, attempt);
        const left = Math.max(1, startedAt + DILISENSE_TIMEOUT_MS - Date.now());
        const lookup = queryDilisense(name, side, dilisenseKey, attempt === 1 ? DILISENSE_TIMEOUT_MS : Math.min(DILISENSE_REPEAT_TIMEOUT_MS, left));
        sent.push(lookup);
        const data = await lookup;
        answers.set(side, data);
        return { side, data };
      }, "adverse-media-check");
      return dilisenseResult(name, sides, results);
    } catch (err) {
      // Validation errors propagate; other errors fall through
      if (err instanceof Error && err.message.includes("validation error")) throw err;
      logError("adverse-media-check-dilisense-failed", err);
      // The other search may still be running. If it found coverage, the
      // fallback could answer "none" over it, so the call fails instead.
      await Promise.allSettled(sent);
      if ([...answers.values()].some((data) => data.total_hits > 0)) throw err;
    }
  }

  // Fallback: Serper Google search
  const serperKey = process.env.SERPER_API_KEY;
  if (serperKey) {
    try {
      const reason = !dilisenseKey ? "dilisense_key_missing" : "dilisense_unavailable";
      return await querySerper(name, serperKey, reason);
    } catch (err) {
      logError("adverse-media-check-serper-failed", err);
    }
  }

  // Both failed — hard error, no LLM fallback
  throw new Error("Adverse media screening unavailable: both Dilisense and Serper APIs failed. Configure DILISENSE_API_KEY or SERPER_API_KEY.");
});
