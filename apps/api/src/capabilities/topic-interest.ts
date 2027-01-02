import { registerCapability, type CapabilityInput } from "./index.js";
import { WikimediaCall } from "./lib/wikimedia.js";
import { CapabilityRefusalError, inputRefusal } from "../lib/capability-refusal.js";
import { UpstreamUnavailableError } from "../lib/upstream-result.js";

/**
 * topic-interest — how many people read a topic's Wikipedia article over time,
 * for up to five topics side by side.
 *
 * This is readership of one article in one language. It is not search volume,
 * and every answer says so.
 *
 * Data rule DEC-20261023-A, preferred lane: the Wikimedia Foundation's own
 * APIs, whose readership figures are CC0 (lib/vendor-terms.data.json).
 *
 * A topic's article is found by its title, with Wikipedia's own redirects
 * ("Ikea" is "IKEA"). A topic without an article, or whose title is a list of
 * meanings, is never swapped for a near match: it comes back with suggestions.
 * So does a title that leads to a section of another article ("Twitter Blue"
 * is a part of "X (social network)"): those are another article's readers.
 */

const LABEL = "Wikipedia page views (Wikimedia)";
const MAX_TOPICS = 5;
const MAX_TITLE_CHARS = 200;
/** Wikimedia has figures per article from this day. */
const FIRST_DAY = "2015-07-01";
const DEFAULT_LENGTH = { daily: 90, monthly: 12 };
const MAX_LENGTH = { daily: 366, monthly: 120 };
/** 364 days back is the same weekday: readership follows the week. */
const YEAR = { daily: 364, monthly: 12 };
const DAY = 86_400_000;
/** A month is asked for once this many days have passed since it ended. */
const MONTH_WAIT_DAYS = 3;
/** Figures of days this recent can still be on their way. */
const LATE_DAYS = 14;
/** From about here Wikimedia counts automated traffic that does not name itself apart from people's (its task T251827). */
const FILTER_MONTH = "2020-05";
/** Less than this either way is called steady. */
const STEADY_PERCENT = 10;
const MAX_SUGGESTIONS = 3;

/** The editions a caller may choose: the address is built from this code. */
export const LANGUAGES = [
  "en", "ar", "bg", "bn", "ca", "cs", "cy", "da", "de", "el", "es", "et", "eu", "fa", "fi", "fr", "ga", "gl", "he", "hi", "hr", "hu", "id", "is", "it",
  "ja", "ko", "lt", "lv", "ms", "nl", "no", "pl", "pt", "ro", "ru", "simple", "sk", "sl", "sr", "sv", "ta", "th", "tr", "uk", "ur", "vi", "zh",
];

type Granularity = "daily" | "monthly";

// ─── Periods: a day ("2026-12-31") or a month ("2026-12") ────────────────────

const iso = (ms: number, g: Granularity) => new Date(ms).toISOString().slice(0, g === "daily" ? 10 : 7);

/** The period `n` after `period`; n may be negative. */
function shift(period: string, n: number, g: Granularity): string {
  const [y, m, d = 1] = period.split("-").map(Number);
  return iso(g === "daily" ? Date.UTC(y, m - 1, d + n) : Date.UTC(y, m - 1 + n, 1), g);
}

function periodsBetween(from: string, to: string, g: Granularity): string[] {
  const all: string[] = [];
  for (let p = from; p <= to; p = shift(p, 1, g)) all.push(p);
  return all;
}

/** A date or month as sent, as a period: null when none was sent, undefined when it is no real date. */
function readPeriod(raw: unknown, g: Granularity): string | null | undefined {
  if (raw === undefined || raw === null || raw === "") return null;
  const m = typeof raw === "string" ? /^(\d{4}-\d{2})(-\d{2})?$/.exec(raw.trim()) : null;
  const day = m ? `${m[1]}${m[2] ?? "-01"}` : "";
  const ms = Date.parse(`${day}T00:00:00Z`);
  // The round trip refuses 30 February, which Date moves into March.
  if (!m || Number.isNaN(ms) || iso(ms, "daily") !== day || (g === "daily" && !m[2])) return undefined;
  return iso(ms, g);
}

// ─── Input ───────────────────────────────────────────────────────────────────

interface Query {
  topics: string[];
  language: string;
  granularity: Granularity;
  start: string;
  end: string;
}

function readTopics(input: CapabilityInput): string[] {
  const given = input.topics ?? input.topic;
  const list: unknown = typeof given === "string" ? [given] : given;
  if (!Array.isArray(list) || list.length === 0) throw inputRefusal("'topics' is required: a list of one to five topics.", "topics", "Send 'topics' as a list such as [\"IKEA\", \"Lego\"].");
  if (list.length > MAX_TOPICS) throw inputRefusal(`'topics' must be at most ${MAX_TOPICS} topics, and this call has ${list.length}.`, "topics", "Send 'topics' with at most 5 topics a call.");
  return list.map((raw) => {
    const topic = typeof raw === "string" ? raw.normalize("NFC").replace(/[\s_]+/g, " ").trim() : "";
    if (!topic || topic.length > MAX_TITLE_CHARS) throw inputRefusal(`'topics' must be texts of 1 to ${MAX_TITLE_CHARS} characters.`, "topics", "Send 'topics' as a list such as [\"IKEA\", \"Lego\"].");
    // Characters no Wikipedia title has; "|" would also split one topic into two.
    // eslint-disable-next-line no-control-regex
    if (/[#<>[\]{}|\u0000-\u001f]/.test(topic)) {
      throw inputRefusal("'topics' must be article titles, which never hold # < > [ ] { } or |.", "topics", "Send 'topics' with the article's title, for example \"C Sharp (programming language)\" for C#.");
    }
    return topic;
  });
}

/** The choice sent, the first one when none was, or undefined for anything else. */
function oneOf<T extends string>(raw: unknown, allowed: readonly T[]): T | undefined {
  if (raw === undefined || raw === null || raw === "") return allowed[0];
  return allowed.find((a) => a === String(raw).trim().toLowerCase());
}

export function readQuery(input: CapabilityInput, now = Date.now()): Query {
  const topics = readTopics(input);
  const language = oneOf(input.language, LANGUAGES);
  if (!language) throw inputRefusal(`'language' must be one of: ${LANGUAGES.join(", ")}.`, "language", "Send 'language' as a code such as en, de or sv, or leave it out for English.");
  const g = oneOf<Granularity>(input.granularity, ["daily", "monthly"]);
  if (!g) throw inputRefusal("'granularity' must be daily or monthly.", "granularity", "Send 'granularity' as daily or monthly, or leave it out for daily.");
  // The last whole day or month in UTC, which is how Wikimedia counts.
  const newest = shift(iso(g === "daily" ? now : now - MONTH_WAIT_DAYS * DAY, g), -1, g);
  const sentEnd = readPeriod(input.end_date, g);
  if (sentEnd === undefined) throw inputRefusal("'end_date' must be a real date.", "end_date", "Send 'end_date' as YYYY-MM-DD, or YYYY-MM for monthly figures, or leave it out.");
  const sentStart = readPeriod(input.start_date, g);
  if (sentStart === undefined) throw inputRefusal("'start_date' must be a real date.", "start_date", "Send 'start_date' as YYYY-MM-DD, or YYYY-MM for monthly figures, or leave it out.");
  const end = !sentEnd || sentEnd > newest ? newest : sentEnd;
  const start = sentStart ?? shift(end, 1 - DEFAULT_LENGTH[g], g);
  const first = iso(Date.parse(FIRST_DAY), g);
  if (start < first || end < first) {
    throw inputRefusal(`'start_date' must be ${first} or later: Wikipedia has no figures before that.`, "start_date", "Send 'start_date' as 2015-07-01 or later.");
  }
  if (start > end) throw inputRefusal(`'start_date' must not be after the last counted ${g === "daily" ? "day" : "month"}, ${end}.`, "start_date", "Send 'start_date' as an earlier date, or leave it out.");
  if (shift(start, MAX_LENGTH[g] - 1, g) < end) {
    throw inputRefusal(
      `'start_date' must be at most ${MAX_LENGTH[g]} ${g === "daily" ? "days" : "months"} before the end.`,
      "start_date",
      "Send 'start_date' closer to the end, or 'granularity' as monthly for up to 120 months.",
    );
  }
  return { topics, language, granularity: g, start, end };
}

// ─── Wikipedia: which article is meant ───────────────────────────────────────

interface TitlesReply {
  query?: {
    normalized?: { from: string; to: string }[];
    redirects?: { from: string; to: string; tofragment?: string }[];
    /** Titles that start with another wiki's prefix, such as "q:". They get no entry in `pages`. */
    interwiki?: { title: string }[];
    pages?: { title: string; ns?: number; missing?: boolean; invalid?: boolean; pageprops?: { disambiguation?: string } }[];
  };
}
interface SearchReply {
  query?: { search?: { title: string }[] };
}

/** "German Wikipedia" for a reader. */
const edition = (language: string) =>
  `${language === "simple" ? "Simple English" : new Intl.DisplayNames(["en"], { type: "language" }).of(language)} Wikipedia`;

const api = (language: string, params: Record<string, string>) =>
  `https://${language}.wikipedia.org/w/api.php?${new URLSearchParams({ action: "query", format: "json", formatversion: "2", ...params })}`;

type Found = { status: "ok"; article: string } | { status: "no_article" | "ambiguous"; article: null; partOf?: string };

async function findArticles(call: WikimediaCall, q: Query): Promise<Found[]> {
  const reply = await call.ask<TitlesReply>(api(q.language, { redirects: "1", prop: "pageprops", ppprop: "disambiguation", titles: [...new Set(q.topics)].join("|") }));
  const { normalized = [], redirects = [], interwiki, pages = interwiki && [] } = reply?.query ?? {};
  if (!Array.isArray(pages)) throw new UpstreamUnavailableError(LABEL, "the article lookup had an unexpected shape.", { code: "unexpected_reply", retryable: false });
  const steps = new Map([...normalized, ...redirects].map((s) => [s.from, s]));
  return q.topics.map((topic) => {
    let title = topic;
    let section = false;
    for (let i = 0, step = steps.get(title); i < 5 && step; i++, step = steps.get(title)) {
      title = step.to;
      section ||= "tofragment" in step && !!step.tofragment;
    }
    const page = pages.find((p) => p.title === title);
    // Other namespaces are talk pages, user pages and the like, not articles.
    if (!page || page.missing || page.invalid || page.ns !== 0) return { status: "no_article", article: null };
    if (page.pageprops?.disambiguation !== undefined) return { status: "ambiguous", article: null };
    if (section) return { status: "no_article", article: null, partOf: page.title };
    return { status: "ok", article: page.title };
  });
}

/** Titles Wikipedia's own search offers, or null when the search did not answer. */
async function suggest(call: WikimediaCall, language: string, topic: string): Promise<string[] | null> {
  // Letters and digits only: "-", quotes and "intitle:" are commands to the search.
  const srsearch = topic.replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
  if (!srsearch) return [];
  try {
    const reply = await call.ask<SearchReply>(api(language, { list: "search", srnamespace: "0", srlimit: String(MAX_SUGGESTIONS + 1), srprop: "", srsearch }));
    return (reply?.query?.search ?? []).map((s) => s.title).filter((t) => t.toLowerCase() !== topic.toLowerCase()).slice(0, MAX_SUGGESTIONS);
  } catch (err) {
    // degraded-ok: suggestions are an extra; null says they could not be looked up, and the other topics still get their answer
    if (err instanceof UpstreamUnavailableError) return null;
    throw err;
  }
}

// ─── Wikimedia: how often it was read ────────────────────────────────────────

interface ViewsReply {
  items?: { article?: string; granularity?: string; timestamp?: string; views?: number }[];
}

/** Views per period. A period without a row had none; a 404 means none at all in these dates. */
async function readViews(call: WikimediaCall, q: Query, article: string, from: string, notBefore = 0): Promise<Map<string, number>> {
  // A month is the sum of its days between these two, so the last one must be there.
  const lastDay = lastDayOf(q.end, q.granularity);
  const stamp = (day: string) => `${day.padEnd(10, "-01").replaceAll("-", "")}00`;
  const title = encodeURIComponent(article.replaceAll(" ", "_"));
  const reply = await call.ask<ViewsReply>(
    `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${q.language}.wikipedia/all-access/user/${title}/${q.granularity}/${stamp(from)}/${stamp(lastDay)}`,
    notBefore,
  );
  if (reply === null) return new Map();
  const rows = (reply.items ?? []).map((row) => {
    const t = /^(\d{4})(\d{2})(\d{2})00$/.exec(row.timestamp ?? "");
    const same = row.article === article.replaceAll(" ", "_") && row.granularity === q.granularity;
    if (!t || !same || !Number.isInteger(row.views) || row.views! < 0) {
      throw new UpstreamUnavailableError(LABEL, "it answered with something other than the requested figures.", { code: "unexpected_reply", retryable: false });
    }
    return [q.granularity === "daily" ? `${t[1]}-${t[2]}-${t[3]}` : `${t[1]}-${t[2]}`, row.views!] as const;
  });
  return new Map(rows);
}

// ─── What the figures say ────────────────────────────────────────────────────

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const oneDecimal = (n: number) => Math.round(n * 10) / 10;
/** From `before` to `after`, or null when there is nothing to compare with. */
const percent = (before: number, after: number) => (before > 0 ? oneDecimal(((after - before) / before) * 100) : null);
const signed = (n: number) => `${n > 0 ? "+" : ""}${n.toLocaleString("en-US")}%`;

function describe(views: Map<string, number>, periods: string[], g: Granularity) {
  const series = periods.map((date) => ({ date, views: views.get(date) ?? 0 }));
  const counts = series.map((p) => p.views);
  const total = sum(counts);
  const half = Math.floor(counts.length / 2);
  const change = half ? percent(sum(counts.slice(0, half)), sum(counts.slice(-half))) : null;
  const before = periods.map((p) => shift(p, -YEAR[g], g));
  const counted = before[0] >= iso(Date.parse(FIRST_DAY), g);
  const beforeTotal = counted ? sum(before.map((p) => views.get(p) ?? 0)) : null;
  const peak = series.reduce((best, p) => (p.views > best.views ? p : best));
  return {
    total_views: total,
    average_views: oneDecimal(total / counts.length),
    change_percent: change,
    direction: change === null ? null : change >= STEADY_PERCENT ? "up" : change <= -STEADY_PERCENT ? "down" : "steady",
    year_before_views: beforeTotal,
    change_from_year_before_percent: beforeTotal === null ? null : percent(beforeTotal, total),
    peak,
    views: series,
  };
}

/** The last day of a period. */
const lastDayOf = (period: string, g: Granularity) => (g === "daily" ? period : shift(`${shift(period, 1, "monthly")}-01`, -1, "daily"));

/**
 * The newest day Wikimedia has figures for. It sends nothing both for a day
 * that is late and for a day without readers, so this asks about an article
 * that thousands of people open every day.
 */
async function newestDayIn(call: WikimediaCall): Promise<string> {
  const [start, end] = [LATE_DAYS, 1].map((days) => iso(Date.now() - days * DAY, "daily"));
  const views = await readViews(call, { topics: [], language: "en", granularity: "daily", start, end }, "Coffee", start);
  return [...views].filter(([, n]) => n > 0).map(([day]) => day).sort().at(-1) ?? shift(start, -1, "daily");
}

const EMPTY = {
  article_url: null, total_views: null, share_percent: null, average_views: null, change_percent: null, direction: null,
  year_before_views: null, change_from_year_before_percent: null, peak: null, views: [],
};

registerCapability("topic-interest", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const g = q.granularity;
  const call = new WikimediaCall(LABEL);
  const found = await findArticles(call, q);

  const suggestions = new Map<number, string[] | null>();
  const findSuggestions = async () => {
    for (const [i, f] of found.entries()) if (f.status !== "ok") suggestions.set(i, f.partOf ? [f.partOf] : await suggest(call, q.language, q.topics[i]));
  };
  const articles = [...new Set(found.flatMap((f) => (f.status === "ok" ? [f.article] : [])))];
  if (articles.length === 0) {
    await findSuggestions();
    const offered = [...new Set([...suggestions.values()].flatMap((s) => s ?? []))].slice(0, MAX_TOPICS);
    throw new CapabilityRefusalError(
      `'topics' must each be the title of one article in the ${edition(q.language)}, and ${q.topics.length === 1 ? "this is not" : "none of these is"}.`,
      {
        field: "topics",
        fix: offered.length ? `Send 'topics' with an exact title, for example: ${offered.map((t) => JSON.stringify(t)).join(", ")}.` : "Send 'topics' with exact article titles, or another 'language'.",
      },
    );
  }

  const first = iso(Date.parse(FIRST_DAY), g);
  const yearBefore = shift(q.start, -YEAR[g], g);
  const from = yearBefore < first ? q.start : yearBefore;
  let periods = periodsBetween(q.start, q.end, g);
  let notBefore = 0;
  if (Date.parse(lastDayOf(q.end, g)) >= Date.now() - LATE_DAYS * DAY) {
    const newest = await newestDayIn(call);
    // Figures kept since before that could miss a day it counts as in.
    notBefore = call.lastReadAt;
    // A month is added up from the days that are in, so its last day must be.
    periods = periods.filter((p) => lastDayOf(p, g) <= newest);
    if (periods.length === 0) {
      throw new UpstreamUnavailableError(LABEL, `it has no figures yet from ${q.start} on. Try again in a day, or ask for earlier dates.`, { code: "figures_late", retryable: false });
    }
  }
  const views = new Map<string, Map<string, number>>();
  for (const article of articles) views.set(article, await readViews(call, q, article, from, notBefore));

  if (!periods.some((p) => [...views.values()].some((v) => v.get(p)))) {
    throw inputRefusal("'start_date' must leave dates in which these articles were read, and there are no views on record.", "start_date", "Send 'start_date' and 'end_date' for a longer period, after the article was written.");
  }
  const described = new Map(articles.map((a) => [a, describe(views.get(a)!, periods, g)]));
  const all = sum([...described.values()].map((d) => d.total_views));

  // Last: a busy search makes us wait, and the figures matter more.
  await findSuggestions();
  const topics = found.map((f, i) => {
    const asked = { topic: q.topics[i], status: f.status, article: f.article, did_you_mean: suggestions.get(i) ?? (f.status === "ok" ? [] : null) };
    if (f.status !== "ok") return { ...asked, ...EMPTY };
    const d = described.get(f.article)!;
    return {
      ...asked,
      article_url: `https://${q.language}.wikipedia.org/wiki/${encodeURIComponent(f.article.replaceAll(" ", "_")).replaceAll("%3A", ":").replaceAll("%2F", "/").replaceAll("%2C", ",")}`,
      share_percent: articles.length > 1 ? oneDecimal((d.total_views / all) * 100) : null,
      ...d,
    };
  });

  const ranked = articles.map((a) => ({ article: a, ...described.get(a)! })).sort((a, b) => b.total_views - a.total_views);
  const top = ranked[0];
  const unit = g === "daily" ? "day" : "month";
  const moved = top.change_percent === null ? "" : `, ${signed(top.change_percent)} from the first half of the period to the second`;
  const summary =
    `${articles.length > 1 ? `Most read of ${articles.length}: ` : ""}"${top.article}" had ${top.total_views.toLocaleString("en-US")} views in the ${edition(q.language)} ` +
    `from ${periods[0]} to ${periods[periods.length - 1]}, about ${Math.round(top.average_views).toLocaleString("en-US")} a ${unit}${moved}.` +
    (moved && q.start < FILTER_MONTH && periods[periods.length - 1] >= FILTER_MONTH ? " Part of that change can be a filter that Wikimedia added in May 2020." : "");
  const note = from < FILTER_MONTH
    ? "Until about May 2020 Wikimedia counted automated traffic that does not name itself as readers, so figures from before then can be too high. A fall from before that month to after it can be the filter and not the readers."
    : null;

  return {
    output: {
      summary,
      measures: "Readership of Wikipedia articles, not search volume",
      language: q.language,
      granularity: g,
      start: periods[0],
      data_through: periods[periods.length - 1],
      topics,
      note,
      source: "Wikimedia page view data, CC0 1.0. Known bots are left out, and since May 2020 other automated traffic as well. Wikimedia does not endorse this service.",
      licence_url: "https://creativecommons.org/publicdomain/zero/1.0/",
    },
    provenance: {
      source: "Wikimedia Analytics API (page views) and the Wikipedia API",
      fetched_at: new Date(call.readAt).toISOString(),
      acquisition_method: "direct_api",
      license: "CC0 1.0",
      license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
      attribution: "Wikimedia page view data",
    },
  };
});
