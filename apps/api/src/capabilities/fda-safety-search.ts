import { registerCapability, type CapabilityInput } from "./index.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { readBoundedInt } from "../lib/capability-input.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { cleanPhrase, companyPhrases, onlyLegalForm, shorterName, spellings, straight } from "./lib/openfda-phrase.js";

// openFDA enforcement (recall) reports — free, keyless. Covers the three
// product domains the FDA regulates; CPSC consumer goods are a different
// authority and are served by us-product-recall-search.
// Verified live 2026-09-05 (drug/device/food enforcement all answered; a
// no-match query returns HTTP 404 NOT_FOUND, which is a result, not a fault).
//
// The one `query` can be a product, an ingredient, a reason or a firm, and
// openFDA matches exact phrases: "Radiometer A/S" finds 0 device recalls and
// "Radiometer" 51 (2026-12-24). So the words are searched as given in all three
// text fields, and so is a firm's name without its legal form ("DePuy Synthes"
// is in 70 device reports, never as the firm). A name of one word is then
// searched in the firm field only: "apple" is in 451 food descriptions, which
// are not the recalls of Apple Inc.
const API = "https://api.fda.gov";
const SOURCE = "openFDA enforcement reports";
const USER_AGENT = "Strale/1.0 (support@strale.io)";

// F-0-006 Bucket D: the caller's search terms are embedded in the query string
// of a hardcoded third-party API (api.fda.gov). The one caller-controlled path
// segment is `domain`, refused unless it is drug, device or food, so the
// connection target is never user-controlled — no SSRF surface, so validateUrl
// is not required.

const DOMAINS = new Set(["drug", "device", "food"]);
const CLASSIFICATIONS = new Map<string, string>([
  ["1", "Class I"], ["i", "Class I"], ["class i", "Class I"],
  ["2", "Class II"], ["ii", "Class II"], ["class ii", "Class II"],
  ["3", "Class III"], ["iii", "Class III"], ["class iii", "Class III"],
]);

interface Enforcement {
  recall_number?: string;
  status?: string;
  classification?: string;
  product_description?: string;
  reason_for_recall?: string;
  recalling_firm?: string;
  recall_initiation_date?: string;
  report_date?: string;
  distribution_pattern?: string;
  voluntary_mandated?: string;
  product_quantity?: string;
  city?: string;
  state?: string;
  country?: string;
  code_info?: string;
}
interface FdaResponse {
  meta?: { results?: { total?: number; skip?: number; limit?: number } };
  results?: Enforcement[];
  error?: { code?: string; message?: string };
}

/** openFDA dates are bare YYYYMMDD strings. */
export function formatFdaDate(v?: string): string | null {
  if (!v || !/^\d{8}$/.test(v)) return null;
  return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
}

/**
 * The words as openFDA receives them. Its own quotes and backslashes would end
 * the phrase, and it answers any symbol outside ASCII with HTTP 400. The other
 * punctuation stays: "10,000" is one word in its index and "10 000" two.
 */
function searchText(raw: unknown): string {
  return straight(raw).replace(/["\\]/g, " ").replace(/[^\p{L}\p{N} -~]/gu, " ").replace(/\s+/g, " ").trim();
}

/** "Kalman Health & Wellness, Inc. dba Essential Wellness Pharmacy" names one firm twice. */
const ALSO_KNOWN_AS = /[\s,(]+(?:d\.?\s?[/.]?b\.?[/.]?a\.?|doing business as|t\/a|trading as|[fa]\.?\/?k\.?\/?a\.?|formerly(?: known as)?)[\s:]+/i;
/** A legal form with more behind it, such as an address: "Medtronic, Inc., Minneapolis, MN". */
const FORM_THEN_MORE = /^(.*?[\s,]+(?:inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|gmbh|kgaa|plc|a\/s|s\.p\.a|s\.a)\.?)[\s,(]+[^\s,)].*$/i;

/**
 * Who owns the firm: "DePuy Synthes, a division of Johnson & Johnson". The
 * firm is looked up without it. The owner is not looked up too, because all of
 * its recalls would then be counted as answers about the firm.
 */
const OWNER = /[\s,(]+(?:(?:an?|the)\s+)?(?:wholly[ -]owned\s+)?(?:(?:division|subsidiary|brand|unit|member|affiliate)\s+of|owned by)\s.*$|,\s*an?\s.+\s(?:company|brand|business)[\s.)]*$/i;
/** A second name, a place or a short form in brackets: "Baxter (Gambro)", "Karl Storz (Tuttlingen)". */
const IN_BRACKETS = /\s*\([^()]*\)/g;

/** What can stand before the name on file: "The Kroger Company", "Koninklijke Philips N.V.", "OOO ...". */
const LEADING = /^(?:the|koninklijke|kabushiki kaisha|ooo|oao|zao|tov|pt|sarl|s\.a\.r\.l\.)\s+/i;
/** One of these alone would match firms that have nothing else in common. */
const EVERYDAY = /^(?:the|foods?|drugs?|drinks?|beverages?|medicines?|pharma|pharmac(?:y|ies|euticals?)|nutrition|supplements?|vitamins?|farms?|baker(?:y|ies)|kitchens?|markets?|stores?|brands?|natural|organics?|wellness|laborator(?:y|ies)|labs?|devices?|healthcare)$/i;

/** The forms of a firm's name to look for: the name without its legal form, what stands before it, or what follows. */
export function firmPhrases(query: string): string[] {
  const names = query.split(ALSO_KNOWN_AS).flatMap((n) => {
    const own = n.replace(OWNER, "").replace(IN_BRACKETS, "").trim();
    // With neither, the name as typed is already searched, and its forms follow from it.
    return [own, FORM_THEN_MORE.exec(own)?.[1] ?? own];
  });
  return [...new Set(
    names
      .filter((n) => !onlyLegalForm(n))
      .flatMap(companyPhrases)
      .flatMap((n) => [n, n.replace(LEADING, "")])
      .map((n) => n.replace(/^[\s,.(]+|[\s,(]+$/g, ""))
      .filter((n) => n.replace(/[^\p{L}\p{N}]/gu, "").length >= 2 && !EVERYDAY.test(n)),
  )];
}

/** "Dr Reddys" is on file once and "Dr. Reddy's" 165 times, so each final s is also tried with an apostrophe, and without. */
function possessives(phrase: string): string[] {
  const words = phrase.split(" ");
  const other = (w: string) => (/'s$/i.test(w) ? w.replace(/'(?=s$)/i, "") : /^\p{L}{3,}[^\W_s]s$/iu.test(w) ? `${w.slice(0, -1)}'s` : null);
  return [phrase, ...words.flatMap((w, i) => {
    const alt = other(w);
    return alt === null ? [] : [[...words.slice(0, i), alt, ...words.slice(i + 1)].join(" ")];
  }).slice(0, 3)];
}

/** Every way of writing the phrases that openFDA would treat as different words. */
const allSpellings = (phrases: string[], withPossessives = true) =>
  [...new Set((withPossessives ? phrases.flatMap(possessives) : phrases).flatMap(spellings))];
/** Longest expression to send. A long query with initials, accents and "&" multiplies; the apostrophe forms go first. */
const MAX_EXPRESSION = 4000;

export interface Searched {
  /** Searched in the product description, the recall reason and the firm name: the words as given first. */
  words: string[];
  /** Searched in the firm name only: a firm's name of one word, which can be an everyday word. */
  firm_names: string[];
}

/** The words of a text, spaced, so that a phrase is found only at whole words. */
const asWords = (text: string) =>
  ` ${text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;

export function readSearch(raw: unknown): Searched {
  const words = searchText(raw);
  if (words.replace(/[^\p{L}\p{N}]/gu, "").length < 2) {
    throw new Error("'query' must be at least 2 characters besides quotes — a product name, ingredient, firm or recall reason.");
  }
  cleanPhrase(raw, "query"); // refuses what openFDA cannot search
  if (onlyLegalForm(words)) {
    throw new Error("'query' must be more than a legal form such as Inc. or GmbH: give the firm's name, a product, an ingredient or a recall reason.");
  }
  const names = firmPhrases(words).filter((n) => n.toLowerCase() !== words.toLowerCase());
  const oneWord = (n: string) => asWords(n).trim().split(" ").length === 1;
  return { words: [words, ...names.filter((n) => !oneWord(n))], firm_names: names.filter(oneWord) };
}

const TEXT_FIELDS = ["product_description", "reason_for_recall", "recalling_firm"] as const;

/**
 * Build the `search` expression. openFDA's operators (`+AND+`, `+OR+`) must
 * stay literal, so the term is percent-encoded per clause and the clauses are
 * joined by hand — URLSearchParams would encode the operators too.
 */
export function buildSearch(searched: Searched, classification: string | null, withPossessives = true): string {
  const everywhere = allSpellings(searched.words, withPossessives);
  const firmOnly = allSpellings(searched.firm_names, withPossessives).filter((s) => !everywhere.includes(s));
  const clauses = [
    ...TEXT_FIELDS.flatMap((f) => everywhere.map((s) => `${f}:"${s}"`)),
    ...firmOnly.map((s) => `recalling_firm:"${s}"`),
  ]
    .map((c) => encodeURIComponent(c))
    .join("+OR+");
  if (withPossessives && clauses.length > MAX_EXPRESSION) return buildSearch(searched, classification, false);
  const base = `(${clauses})`;
  if (!classification) return base;
  return `${base}+AND+${encodeURIComponent(`classification:"${classification}"`)}`;
}

/** Which fields hold the words, so a firm's own recalls can be told from recalls that only mention it. */
export function matchedIn(r: Enforcement, searched: Searched): string[] {
  const everywhere = allSpellings(searched.words).map(asWords);
  const firm = [...everywhere, ...allSpellings(searched.firm_names).map(asWords)];
  return TEXT_FIELDS.filter((f) => {
    const text = asWords(r[f] ?? "");
    return (f === "recalling_firm" ? firm : everywhere).some((p) => text.includes(p));
  });
}

/** What was searched and what the count does and does not say. */
function summarise(searched: Searched, domain: string, classification: string | null, total: number, returned: number): string {
  const quoted = (names: string[]) => names.map((n) => `"${n}"`).join(" or ");
  const others = [...DOMAINS].filter((d) => d !== domain).join(" or ");
  const parts = [
    `${total} FDA ${domain} enforcement report${total === 1 ? "" : "s"}${classification ? ` in ${classification}` : ""} ` +
      `${total === 1 ? "matches" : "match"}${total > returned ? ` (showing the newest ${returned})` : ""}.`,
    `Searched for ${quoted(searched.words)} in product descriptions, recall reasons and firm names` +
      (searched.firm_names.length > 0 ? `, and for ${quoted(searched.firm_names)} in firm names only.` : "."),
    `Only ${domain} reports were searched, not ${others}.`,
  ];
  if (total > 0) {
    parts.push(
      "The count is of reports with these words, so it can include other firms and products that share or mention them, " +
        "and leaves out reports that use another name. matched_in shows where the words are.",
    );
  } else {
    const shorter = searched.firm_names.at(-1) ?? shorterName(searched.words.at(-1)!);
    parts.push(
      "This does not show that there has been no recall: the FDA may use another name or spelling, and a recent recall may " +
        "not be in these reports yet." + (shorter ? ` Fewer words can find more, such as "${shorter}".` : ""),
    );
  }
  return parts.join(" ");
}

registerCapability("fda-safety-search", async (input: CapabilityInput) => {
  const term = typeof input.query === "string" ? input.query.trim() : "";
  const searched = readSearch(term);

  const domain = input.domain === undefined || input.domain === null || input.domain === ""
    ? "drug"
    : String(input.domain).trim().toLowerCase();
  if (!DOMAINS.has(domain)) {
    throw new Error("'domain' must be one of: drug, device, food.");
  }

  let classification: string | null = null;
  if (input.classification !== undefined && input.classification !== null && input.classification !== "") {
    const key = String(input.classification).trim().toLowerCase();
    const mapped = CLASSIFICATIONS.get(key);
    if (!mapped) {
      throw new Error("'classification' must be one of: 1, 2, 3 (or Class I, Class II, Class III).");
    }
    classification = mapped;
  }

  const limit = readBoundedInt(input.limit, "limit", { min: 1, max: 50, fallback: 10 });
  const url = `${API}/${domain}/enforcement.json?search=${buildSearch(searched, classification)}&sort=report_date:desc&limit=${limit}`;

  // The only caller-controlled path segment is `domain`, refused above unless it
  // is drug, device or food; the search expression is percent-encoded per clause.
  // unguarded-fetch-ok: fixed api.fda.gov host
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(10_000),
  }).catch((err: unknown) => { throw fetchUnavailable(SOURCE, err); });

  const answer = (total: number, recalls: Array<Record<string, unknown>>) => ({
    output: {
      query: term,
      domain,
      classification,
      searched,
      summary: summarise(searched, domain, classification, total, recalls.length),
      total_results: total,
      returned: recalls.length,
      recalls,
    },
    provenance: {
      source: `openFDA ${domain} enforcement reports (U.S. Food and Drug Administration)`,
      fetched_at: new Date().toISOString(),
    },
  });

  // openFDA signals an empty result set with 404 NOT_FOUND. Anything else at
  // 404 would be a genuinely missing endpoint, which the body distinguishes.
  if (res.status === 404) {
    const body = await readJsonWithLimit<FdaResponse>(res).catch(() => { throw httpUnavailable(SOURCE, 404); });
    if (body?.error?.code === "NOT_FOUND") {
      return answer(0, []);
    }
    throw httpUnavailable(SOURCE, 404);
  }
  if (res.status === 429) {
    throw new UpstreamUnavailableError(
      SOURCE,
      "HTTP 429: the shared keyless allowance (240 requests a minute, 1,000 a day) is used up; retry later.",
      { code: "HTTP 429" },
    );
  }
  if (!res.ok) throw httpUnavailable(SOURCE, res.status);

  // An error object or a body without the list and its count must never read as "0 recalls".
  const unreadable = (cause?: unknown) =>
    new UpstreamUnavailableError(SOURCE, "the reply held no list of recalls; retry shortly.", { code: "unparseable", cause });
  const data = await readJsonWithLimit<FdaResponse | null>(res).catch((cause: unknown) => { throw unreadable(cause); });
  const total = data?.meta?.results?.total;
  if (!data || data.error || !Array.isArray(data.results) || typeof total !== "number") throw unreadable();
  const recalls = data.results.map((r) => ({
    recall_number: r.recall_number ?? null,
    status: r.status ?? null,
    classification: r.classification ?? null,
    product_description: r.product_description ?? null,
    reason_for_recall: r.reason_for_recall ?? null,
    recalling_firm: r.recalling_firm ?? null,
    matched_in: matchedIn(r, searched),
    recall_initiation_date: formatFdaDate(r.recall_initiation_date),
    report_date: formatFdaDate(r.report_date),
    distribution_pattern: r.distribution_pattern ?? null,
    voluntary_or_mandated: r.voluntary_mandated ?? null,
    product_quantity: r.product_quantity ?? null,
    code_info: r.code_info ?? null,
    firm_city: r.city ?? null,
    firm_state: r.state ?? null,
    firm_country: r.country ?? null,
  }));

  return answer(total, recalls);
});
