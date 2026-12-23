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
 * must not replace hits we already hold. A request the vendor refuses (4xx),
 * and an answer that shows coverage but cannot be read, always fail the call.
 */

const DILISENSE_MEDIA_API = "https://api.dilisense.com/v1/media";
const SERPER_API = "https://google.serper.dev/search";

/** Longest the first attempt of a vendor search may take, and the vendor searches of one call together. */
const DILISENSE_TIMEOUT_MS = 20_000;
/** A repeated search gets less, to leave the fallback most of the time a call has. */
const DILISENSE_REPEAT_TIMEOUT_MS = 5_000;
/** With less than this left, a repeat could not finish, so it is not sent. */
const MIN_REPEAT_MS = 500;
/** The whole call, fallback included, stays under the 30 s a wallet call waits by default. */
const CALL_BUDGET_MS = 28_000;
const FALLBACK_BUDGET_MS = 13_000;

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

  const text = await res.text();
  try {
    return withoutUndercount(readAnswer(text));
  } catch (err) {
    // An answer we cannot read is an outage, unless it shows coverage: the
    // fallback could then answer "none" over it, so the call has to fail.
    if (SHOWS_COVERAGE.test(text)) throw new Error("Dilisense media API unavailable: its answer shows coverage but could not be read");
    throw err;
  }
}

/** A count above zero, as a number or in quotes, or a listed article, anywhere in the raw answer. */
const SHOWS_COVERAGE = /"(?:total_)?hits"\s*:\s*"?\s*\+?(?:0*[1-9]|0*\.0*[1-9])|"articles"\s*:\s*\[\s*[^\]\s]/;

function readAnswer(text: string): DilisenseMediaResponse {
  const data = JSON.parse(text) as DilisenseMediaResponse;
  // A 200 without counts is not a search with no hits.
  const exposures = data?.news_exposures;
  const isCount = (n: unknown) => Number.isFinite(n) && (n as number) >= 0;
  if (
    !isCount(data?.total_hits) || !exposures || typeof exposures !== "object" || (Array.isArray(exposures) && exposures.length > 0) ||
    !Object.values(exposures).every((e) =>
      isCount(e?.hits) &&
      (e.articles == null || (Array.isArray(e.articles) && e.articles.every((a) => a !== null && typeof a === "object"))))
  ) {
    throw new Error("Dilisense media API unavailable: answer had no hit counts");
  }
  return data;
}

/**
 * The vendor's answer with no count lower than what the same answer shows: a
 * category has at least the articles listed in it, and the total at least the
 * largest category and the number of different articles listed.
 */
function withoutUndercount(data: DilisenseMediaResponse): DilisenseMediaResponse {
  const news_exposures = Object.fromEntries(
    Object.entries(data.news_exposures).map(([cat, e]) => [cat, { ...e, hits: Math.max(e.hits, e.articles?.length ?? 0) }]),
  );
  const listed = Object.values(news_exposures).flatMap((e) => e.articles ?? []);
  const keys = listed.map(articleKey).filter((k) => k !== null);
  const different = new Set(keys).size + (listed.length - keys.length);
  const total_hits = Math.max(data.total_hits, different, ...Object.values(news_exposures).map((e) => e.hits));
  return { ...data, news_exposures, total_hits };
}

/**
 * What makes an article the same one in two lists: its link, headline and time
 * together, since one page (a regulator's list of notices) can carry several
 * articles. Without a link, the vendor's article id.
 */
function articleKey(a: MediaArticle): string | null {
  const link = typeof a.source_link === "string" ? a.source_link.trim() : "";
  return link ? JSON.stringify([link, a.headline, a.timestamp]) : a.id || null;
}

const categorySum = (d: DilisenseMediaResponse) => Object.values(d.news_exposures).reduce((sum, e) => sum + e.hits, 0);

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
 * The total follows the vendor's own way of counting. Where a side's total is
 * the sum of its categories, an article comes off once per category both sides
 * share. Where a total is lower than that sum, it counts each article once
 * however many categories it is in, so a shared article comes off once. The
 * merged total is never below either side's total or any merged category.
 *
 * By the vendor's documentation this cannot move `risk_level`: a list is only
 * cut short past ten hits, and ten in one severe category on one side alone is
 * already the top level.
 */
function mergeAnswers(answers: SideAnswer[]) {
  const categories: Record<string, number> = {};
  for (const { data } of answers) {
    for (const [cat, exposure] of Object.entries(data.news_exposures)) {
      categories[cat] = (categories[cat] ?? 0) + exposure.hits;
    }
  }
  let totalHits = answers.reduce((sum, { data }) => sum + data.total_hits, 0);
  let mayIncludeDuplicates = false;

  if (answers.length === 2) {
    const [a, b] = answers.map(({ data }) => data);
    let sharedPerCategory = 0;
    for (const cat of Object.keys(a.news_exposures)) {
      const sides = [a.news_exposures[cat], b.news_exposures[cat]];
      if (!sides[1] || sides.some((s) => s.hits === 0)) continue;
      const keys = sides.map((s) => (s.articles ?? []).map(articleKey).filter((k) => k !== null));
      const shared = sharedCount(keys[0], keys[1]);
      categories[cat] -= shared;
      sharedPerCategory += shared;
      if (sides.some((s, i) => keys[i].length < s.hits)) mayIncludeDuplicates = true;
    }
    const allKeys = (d: DilisenseMediaResponse) =>
      Object.values(d.news_exposures).flatMap((e) => (e.articles ?? []).map(articleKey)).filter((k) => k !== null);
    const countsArticlesOnce = [a, b].some((d) => d.total_hits < categorySum(d));
    totalHits -= countsArticlesOnce ? sharedCount(allKeys(a), allKeys(b)) : sharedPerCategory;
    totalHits = Math.max(totalHits, a.total_hits, b.total_hits, ...Object.values(categories));
    // total_hits can hold matches outside every category; those carry no
    // articles, so an overlap between the two sides cannot be seen.
    if ([a, b].every((d) => d.total_hits > categorySum(d))) mayIncludeDuplicates = true;
  }

  // Each article is listed once, under a severe category when it has one, with
  // the side or sides that found it. A side's severe articles come first, then
  // its newest, and the two sides take turns, so that neither a long run of
  // the other side's hits nor newer minor ones push a severe hit out of the ten.
  type Listed = { headline: string; source_link: string; timestamp: string; language: string; category: string; matched_as: ScreenAs[] };
  const bySide: Listed[][] = [];
  const byKey = new Map<string, Listed>();
  for (const { side, data } of answers) {
    const found: Listed[] = [];
    bySide.push(found);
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
        found.push(listed);
        if (key !== null) byKey.set(key, listed);
      }
    }
  }
  for (const found of bySide) {
    found.sort((x, y) => Number(isSevere(y.category)) - Number(isSevere(x.category)) || String(y.timestamp ?? "").localeCompare(String(x.timestamp ?? "")));
  }
  const articles = new Set<Listed>();
  for (let i = 0; i < Math.max(...bySide.map((found) => found.length)); i++) {
    for (const found of bySide) if (found[i]) articles.add(found[i]);
  }

  return { categories, totalHits, mayIncludeDuplicates, articles: [...articles] };
}

function sharedCount(a: string[], b: string[]): number {
  const inA = new Set(a);
  return new Set(b.filter((k) => inA.has(k))).size;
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
  budgetMs: number,
): Promise<{
  output: Record<string, unknown>;
  provenance: { source: string; fetched_at: string; acquisition_method: "vendor_api"; upstream_vendor: string };
}> {
  // One budget for the search and the link resolution together. Round-2
  // review: 15 s for the search plus a slice for resolution could exceed the
  // 15 s SYNC_TRANSACTION_WALL_MS, turning a screening answer into an
  // infrastructure error. Taken at the top of the Serper leg, which is this
  // fallback's whole body.
  const budget = startSerperBudget(budgetMs);

  // Search for adverse media: company name + risk keywords
  const query = `"${name}" (fraud OR sanctions OR investigation OR lawsuit OR regulatory OR penalty)`;

  const res = await meteredVendorFetch("serper", SERPER_API, {
    method: "POST",
    headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
    body: JSON.stringify({ q: query, num: 20, tbs: "qdr:y" }), // last year
    signal: AbortSignal.timeout(Math.min(budget.searchTimeoutMs, budgetMs)),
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

  const startedAt = Date.now();

  // Primary: Dilisense
  const dilisenseKey = process.env.DILISENSE_API_KEY;
  if (dilisenseKey) {
    // Each side is searched, and repeated once if it fails for a moment, on its
    // own, and every side is waited for. What the caller gets then depends on
    // what the two sides answered, never on which answered first.
    // What must fail the call is kept by side, also when it came on the repeat:
    // a refused request (4xx), and an unreadable answer that shows coverage.
    const refusals: Array<Error | undefined> = [];
    const settled = await Promise.allSettled(
      sides.map((side, i) => {
        let repeat = false;
        return lookUpAllWithRetry([side], async () => {
          const left = startedAt + DILISENSE_TIMEOUT_MS - Date.now();
          if (repeat && left < MIN_REPEAT_MS) throw new Error("no time left to repeat the search");
          const timeout = repeat ? Math.min(DILISENSE_REPEAT_TIMEOUT_MS, left) : DILISENSE_TIMEOUT_MS;
          repeat = true;
          try {
            return { side, data: await queryDilisense(name, side, dilisenseKey, timeout) };
          } catch (err) {
            if (err instanceof Error && /validation error|shows coverage/.test(err.message)) refusals[i] = err;
            throw err;
          }
        }, "adverse-media-check");
      }),
    );
    const answers = settled.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
    if (answers.length === sides.length) return dilisenseResult(name, sides, answers);

    // Neither is an outage: they fail the call, whatever the other side said.
    const refused = refusals.find((e) => e !== undefined);
    if (refused) throw refused;
    const failure: unknown = settled.find((r) => r.status === "rejected")!.reason;
    logError("adverse-media-check-dilisense-failed", failure);
    // The fallback could answer "none" over coverage the other side found.
    if (answers.some(({ data }) => data.total_hits > 0)) throw failure;
  }

  // Fallback: Serper Google search
  const serperKey = process.env.SERPER_API_KEY;
  if (serperKey) {
    try {
      const reason = !dilisenseKey ? "dilisense_key_missing" : "dilisense_unavailable";
      return await querySerper(name, serperKey, reason, Math.min(FALLBACK_BUDGET_MS, startedAt + CALL_BUDGET_MS - Date.now()));
    } catch (err) {
      logError("adverse-media-check-serper-failed", err);
    }
  }

  // Both failed — hard error, no LLM fallback
  throw new Error("Adverse media screening unavailable: both Dilisense and Serper APIs failed. Configure DILISENSE_API_KEY or SERPER_API_KEY.");
});
