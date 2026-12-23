import { registerCapability, type CapabilityInput } from "./index.js";
import { inputRefusal } from "../lib/capability-refusal.js";
import { meteredVendorFetch } from "../lib/metered-vendor-fetch.js";
import {
  resolveSerperLinks,
  startSerperBudget,
  usableResultUrl,
} from "../lib/serper-links.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";
import { resolveCountryOrThrow } from "./lib/iso-3166.js";
import { resolveLanguageOrThrow } from "./lib/language-tag.js";

// Google News results via Serper.dev (the licensed SERP vendor already
// powering google-search and brand-mention-search — DEC-20260427-H-4
// prohibits Strale-operated Google scraping; this is the compliant path).
// Requires SERPER_API_KEY.
//
// Demand evidence (catalog-buildout-strategy.md, 2026-08-12): the top x402
// customer buys SEO/SERP/web-intelligence; news search is the top-ranked
// gap on an already-paid vendor.

const TIME_RANGES: Record<string, string> = {
  hour: "qdr:h",
  day: "qdr:d",
  week: "qdr:w",
  month: "qdr:m",
  year: "qdr:y",
};

registerCapability("google-news-search", async (input: CapabilityInput) => {
  // One budget for the whole Serper leg, taken before any input work.
  // Round-2 review: the search used to ask for the entire 15 s
  // SYNC_TRANSACTION_WALL_MS and resolution then added its own slice on
  // top, so a slow pair could exceed the wall and the caller would get an
  // infrastructure error instead of this capability's designed answer.
  const budget = startSerperBudget();
  for (const k of ["query", "q", "search", "task", "time_range"] as const) {
    if (input[k] !== undefined && typeof input[k] !== "string") {
      throw new Error(`'${k}' must be a string. Received ${typeof input[k]}.`);
    }
  }
  const query = ((input.query as string) ?? (input.q as string) ?? (input.search as string) ?? (input.task as string) ?? "").trim();
  if (!query) throw new Error("'query' is required.");
  if (query.length < 2) throw new Error("'query' must be at least 2 characters.");

  // Validated BEFORE spending a Serper call (review M-1): a NaN num_results
  // used to slice to an empty array — billing 10 cents for zero results.
  const rawNum = input.num_results ?? 10;
  if (typeof rawNum !== "number" || !Number.isInteger(rawNum) || rawNum < 1) {
    throw new Error("'num_results' must be an integer >= 1 (default 10, max 20).");
  }
  const numResults = Math.min(rawNum, 20);
  const language = resolveLanguageOrThrow(input.language);
  const country = resolveCountryOrThrow(input.country);

  // Validate BEFORE spending a Serper call (Principle B): an unknown
  // time_range silently searching all-time would bill for the wrong answer.
  let tbs: string | undefined;
  const timeRange = ((input.time_range as string) ?? "").trim().toLowerCase();
  if (timeRange) {
    tbs = TIME_RANGES[timeRange];
    if (!tbs) {
      throw new Error(
        `'time_range' must be one of: ${Object.keys(TIME_RANGES).join(", ")} (got "${timeRange}"). Omit it to search all time.`,
      );
    }
  }

  const serperKey = process.env.SERPER_API_KEY;
  if (!serperKey) {
    throw new Error("SERPER_API_KEY is not set, so Google News cannot be searched.");
  }

  const body: Record<string, unknown> = { q: query, num: numResults };
  if (language) body.hl = language;
  if (country) body.gl = country.toLowerCase();
  if (tbs) body.tbs = tbs;

  const res = await meteredVendorFetch("serper", "https://google.serper.dev/news", {
    method: "POST",
    headers: { "X-API-KEY": serperKey, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(budget.searchTimeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Serper API error: HTTP ${res.status} ${errText.slice(0, 200)}`);
  }

  // An error object or a body without the list says nothing about the news, so
  // it must not read as "no articles".
  const unreadable = (cause?: unknown) =>
    new UpstreamUnavailableError("Serper news search", "the reply held no list of articles; retry shortly.", { code: "unparseable", cause });
  const data = (await res.json().catch((cause: unknown) => { throw unreadable(cause); })) as Record<string, unknown> | null;
  if (!data || data.error || !Array.isArray(data.news)) throw unreadable();
  const news = data.news as Array<Record<string, unknown>>;
  // Nothing usable was found, so nothing is charged.
  if (news.length === 0) {
    throw inputRefusal(
      `'query' must be a search Google News has articles for; it has none for '${query.slice(0, 100)}'${timeRange ? ` in the last ${timeRange}` : ""}.`,
      "query",
      "Send 'query' as broader search words, or send a longer 'time_range' (hour, day, week, month or year; omit it for all time).",
    );
  }

  // Google wraps result links past the top three in an opaque
  // `google.com/goto` redirect (2026-10-30), on `/news` as well as `/search`
  // -- verified live on 2026-10-31. Resolve them before answering.
  const resolution = await resolveSerperLinks(data, serperKey, undefined, budget.resolveDeadline);

  const results = news.slice(0, numResults).map((r, i) => ({
    position: i + 1,
    title: (r.title as string) ?? null,
    // A redirect wrapper is not an article address; say so instead of
    // handing the caller a link that resolves to Google.
    url: usableResultUrl(r.link),
    url_unresolved: usableResultUrl(r.link) === null,
    source: (r.source as string) ?? null,
    // Serper returns relative dates ("2 hours ago") — passed through
    // verbatim; no fabricated ISO timestamps.
    published: (r.date as string) ?? null,
    snippet: (r.snippet as string) ?? null,
  }));

  return {
    output: {
      query,
      time_range: timeRange || null,
      country: country ?? null,
      result_count: results.length,
      // Round-2 review: count the nulls in THIS output. The response can
      // carry twenty news entries while `num_results` returns ten, and
      // `resolution.unresolved.length` counted the ten the caller never sees.
      unresolved_url_count: results.filter((r) => r.url_unresolved).length,
      link_resolution_attempted: resolution.attempted,
      results,
    },
    provenance: {
      source: "serper.dev (Google News)",
      fetched_at: new Date().toISOString(),
      acquisition_method: "vendor_api" as const,
      upstream_vendor: "serper",
    },
  };
});
