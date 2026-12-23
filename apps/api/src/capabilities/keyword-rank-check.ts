import { registerCapability, type CapabilityInput } from "./index.js";
import { startSerperBudget } from "../lib/serper-links.js";
import { resolveCountryOrThrow } from "./lib/iso-3166.js";
import { resolveLanguageOrThrow } from "./lib/language-tag.js";
import { parseRankDepth, parseRankTargetDomain, rankOneKeyword } from "./lib/keyword-rank.js";

// F-0-006 Bucket D — no URL validation needed. The caller's domain/url/site
// is never fetched: it is normalised to a hostname and only compared with
// the hosts Serper returns. The one network call goes to the fixed Serper
// endpoint (see lib/keyword-rank.ts), so there is no SSRF surface.
// The ranking logic (domain rules, `/goto` resolution, the refusal on an
// opaque position) lives in lib/keyword-rank.ts, shared with
// keyword-rank-batch so both tools answer a keyword the same way.
registerCapability("keyword-rank-check", async (input: CapabilityInput) => {
  // One budget for the whole Serper leg, taken before any input work.
  // Round-2 review: the search used to ask for the entire 15 s
  // SYNC_TRANSACTION_WALL_MS and resolution then added its own slice on
  // top, so a slow pair could exceed the wall and the caller would get an
  // infrastructure error instead of this capability's designed answer.
  const budget = startSerperBudget();
  const rawDomain = (
    (input.domain as string) ??
    (input.url as string) ??
    (input.site as string) ??
    ""
  ).trim();
  const domain = parseRankTargetDomain(rawDomain);

  const keyword = (
    (input.keyword as string) ??
    (input.query as string) ??
    (input.search as string) ??
    (input.term as string) ??
    ""
  ).trim();
  if (!keyword) {
    throw new Error(
      "'keyword' is required. Provide a search term to check ranking for.",
    );
  }
  if (keyword.length < 2) {
    throw new Error("'keyword' must be at least 2 characters.");
  }

  // Validate before spending a Serper call. Serper silently ignores an
  // unrecognised `gl`, so an unresolvable country used to buy an unscoped
  // search while the response echoed the caller's bogus value back — and here
  // that also means the reported rank is for the wrong market.
  const country = resolveCountryOrThrow(input.country, { fallback: "us" }).toLowerCase();
  const language = resolveLanguageOrThrow(input.language, { fallback: "en" });
  const depth = parseRankDepth(input.depth);

  const serperKey = process.env.SERPER_API_KEY;
  if (!serperKey) throw new Error("SERPER_API_KEY is required.");

  const output = await rankOneKeyword({
    domain,
    keyword,
    country,
    language,
    depth,
    serperKey,
    searchTimeoutMs: budget.searchTimeoutMs,
    resolveDeadline: budget.resolveDeadline,
  });

  return {
    output,
    provenance: { source: "google-serper", fetched_at: new Date().toISOString() },
  };
});
