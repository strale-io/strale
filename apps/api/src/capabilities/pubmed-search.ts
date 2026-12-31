import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

// NCBI E-utilities — PubMed (free, no key; 3 requests/second per IP without
// one). One search + one summary call per invocation. Verified live
// 2026-09-04 (esearch "crispr", esummary 33244136).
const EUTILS = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils";
const TOOL = "strale";
const EMAIL = "support@strale.io";
const USER_AGENT = `Strale/1.0 (${EMAIL})`;

interface ESearch { esearchresult?: { count?: string; idlist?: string[]; errorlist?: unknown; warninglist?: unknown } }
interface ESummaryDoc {
  uid?: string; title?: string; pubdate?: string; epubdate?: string; source?: string; fulljournalname?: string;
  volume?: string; issue?: string; pages?: string; lang?: string[]; pubtype?: string[];
  authors?: Array<{ name?: string; authtype?: string }>;
  articleids?: Array<{ idtype?: string; value?: string }>;
  error?: string;
}
interface ESummary { result?: Record<string, ESummaryDoc | string[]> }

const UPSTREAM = "PubMed (NCBI E-utilities)";

// NCBI allows 3 requests a second per IP without an API key, and each call
// makes two (search, then summary). A registered buyer's overlapping calls
// went over that: 13 of its 338 calls in the 14 days to 2026-11-30 failed on
// HTTP 429, eight of them on the summary step, which surfaced as a bare
// "PubMed summary returned HTTP 429." counted against the tool.
//
// Every E-utilities request now reserves its send slot synchronously (the
// pattern of the former Nominatim throttle in address-validate.ts, removed
// 2026-12-22), at most one per
// `intervalMs`. A request whose slot is further away than `maxWaitMs` is not
// sent: it throws UpstreamUnavailableError with ownBudget, which is unbilled
// and recorded as Strale's own limit, not as a fault of the tool.
export function createEutilsPacer(
  intervalMs = 350,
  maxWaitMs = 1500,
  now: () => number = () => performance.now(),
): () => Promise<void> {
  let nextSlot = -Infinity;
  return async () => {
    const t = now();
    const slot = Math.max(t, nextSlot);
    const wait = slot - t;
    if (wait > maxWaitMs) {
      throw new UpstreamUnavailableError(
        UPSTREAM,
        `Strale paces PubMed requests to stay inside NCBI's limit of 3 a second and the queue is full; retry in ${Math.ceil(wait / 1000)} seconds.`,
        { code: "rate_budget_spent", retryable: false, laterMayWork: true, ownBudget: true },
      );
    }
    nextSlot = slot + intervalMs;
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
  };
}

let pace = createEutilsPacer();

/** Tests only: start from an empty queue. */
export function resetEutilsPacerForTests(): void {
  pace = createEutilsPacer();
}

function eutilsFailure(step: string, status: number): UpstreamUnavailableError {
  return status === 429
    ? new UpstreamUnavailableError(UPSTREAM, `${step} was rate-limited (HTTP 429); retry shortly.`, { code: "HTTP 429" })
    : new UpstreamUnavailableError(UPSTREAM, `${step} answered HTTP ${status}.`, {
        code: `HTTP ${status}`,
        // A 4xx other than 429 will answer the same on a retry.
        retryable: status >= 500,
      });
}

const DATE_RE = /^\d{4}(\/\d{2}(\/\d{2})?)?$/;

registerCapability("pubmed-search", async (input: CapabilityInput) => {
  const query = typeof input.query === "string" ? input.query.trim() : "";
  if (query.length < 2) throw new Error("'query' is required (at least 2 characters). PubMed field syntax such as \"crispr[Title] AND 2024[dp]\" is accepted.");
  const limit = readBoundedInt(input.limit, "limit", { min: 1, max: 20, fallback: 10 });
  const sort = input.sort === "date" ? "pub_date" : "relevance";
  const minDate = typeof input.min_date === "string" && DATE_RE.test(input.min_date.trim()) ? input.min_date.trim() : null;
  const maxDate = typeof input.max_date === "string" && DATE_RE.test(input.max_date.trim()) ? input.max_date.trim() : null;
  if ((input.min_date && !minDate) || (input.max_date && !maxDate)) {
    throw new Error("'min_date' / 'max_date' must be YYYY, YYYY/MM or YYYY/MM/DD.");
  }

  const search = new URLSearchParams({ db: "pubmed", term: query, retmax: String(limit), retmode: "json", sort, tool: TOOL, email: EMAIL });
  if (minDate || maxDate) {
    search.set("datetype", "pdat");
    search.set("mindate", minDate ?? "1800");
    search.set("maxdate", maxDate ?? "3000");
  }
  const headers = { "User-Agent": USER_AGENT, Accept: "application/json" };
  await pace();
  const sRes = await fetch(`${EUTILS}/esearch.fcgi?${search.toString()}`, { headers, signal: AbortSignal.timeout(10_000) });
  if (!sRes.ok) throw eutilsFailure("the search step", sRes.status);
  const sData = await readJsonWithLimit<ESearch>(sRes);
  const ids = sData.esearchresult?.idlist ?? [];
  const total = Number(sData.esearchresult?.count ?? ids.length) || 0;

  let articles: unknown[] = [];
  if (ids.length > 0) {
    const summary = new URLSearchParams({ db: "pubmed", id: ids.join(","), retmode: "json", tool: TOOL, email: EMAIL });
    await pace();
    const uRes = await fetch(`${EUTILS}/esummary.fcgi?${summary.toString()}`, { headers, signal: AbortSignal.timeout(10_000) });
    if (!uRes.ok) throw eutilsFailure("the summary step", uRes.status);
    const uData = await readJsonWithLimit<ESummary>(uRes);
    const result = uData.result ?? {};
    articles = ids.flatMap((id) => {
      const d = result[id];
      if (!d || Array.isArray(d) || d.error) return [];
      const doi = d.articleids?.find((a) => a.idtype === "doi")?.value ?? null;
      const pmc = d.articleids?.find((a) => a.idtype === "pmc")?.value ?? null;
      return [{
        pmid: d.uid ?? id,
        title: d.title ?? null,
        authors: (d.authors ?? []).map((a) => a.name).filter(Boolean).slice(0, 20),
        journal: d.fulljournalname ?? d.source ?? null,
        journal_abbrev: d.source ?? null,
        pub_date: d.pubdate ?? null,
        epub_date: d.epubdate || null,
        volume: d.volume || null,
        issue: d.issue || null,
        pages: d.pages || null,
        languages: d.lang ?? [],
        publication_types: d.pubtype ?? [],
        doi,
        pmc_id: pmc,
        url: `https://pubmed.ncbi.nlm.nih.gov/${d.uid ?? id}/`,
      }];
    });
  }

  return {
    output: { query, total_results: total, returned: articles.length, articles },
    provenance: { source: "pubmed.ncbi.nlm.nih.gov", fetched_at: new Date().toISOString() },
  };
});
