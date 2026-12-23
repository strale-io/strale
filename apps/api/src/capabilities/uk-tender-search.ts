import { registerCapability, type CapabilityInput } from "./index.js";
import { createCooldown } from "./lib/upstream-cooldown.js";
import { InputShapeError, readBoundedInt } from "../lib/capability-input.js";
import { readJsonWithLimit } from "../lib/resource-limits.js";
import { discardBody } from "../lib/safe-fetch.js";
import { UpstreamUnavailableError, fetchUnavailable, httpUnavailable } from "../lib/upstream-result.js";
import { STRALE_REGISTRY_USER_AGENT } from "../lib/user-agent.js";

/**
 * uk-tender-search — notices open now on Contracts Finder, by keyword or CPV
 * code, through its keyless search API. One request per call, no stored copy.
 *
 * Coverage: Contracts Finder only. Find a Tender, where notices under the
 * Procurement Act 2023 are published, has no search in its API, only a feed by
 * update date. On 2026-12-23 its `stages=tender` filter returned 4 of the 74
 * tender releases in the sample read, none under the 2023 Act, so a live
 * scan would leave most out without saying so. Every answer says this.
 *
 * What is left out on purpose (terms read 2026-12-23, lib/vendor-terms.data.json):
 *   - people: the description is never returned, because buyers write contact
 *     names, phone numbers and emails into it. Neither are postcodes or
 *     suppliers. An email or phone number in a title is blanked.
 *   - links: the terms ask for permission before users are charged to follow a
 *     link to a Contracts Finder page. The answer carries the references.
 *
 * Failure rule (lib/upstream-result.ts): a source that does not answer, or
 * answers in another shape, throws and is not billed. It never reads as "no
 * tenders".
 */

const SEARCH_URL = "https://www.contractsfinder.service.gov.uk/api/rest/2/search_notices/json";
const LABEL = "Contracts Finder";
const TIMEOUT_MS = 20_000;

/** The source's own cap. On 2026-12-23 it held 636 open notices in all. */
export const MAX_HITS = 1000;

/** Contracts Finder refuses with a 403 when asked too often, and asks for five minutes without requests. */
const RATE_LIMIT_WAIT_S = 300;

export const ATTRIBUTION =
  "Contains public sector information licensed under the Open Government Licence v3.0. Source: Contracts Finder. " +
  "Strale is not affiliated with or endorsed by the UK government.";

export const COVERAGE_NOTE =
  "Covers notices open on Contracts Finder only. Find a Tender is not searched, and most UK notices under the Procurement " +
  "Act 2023 are published there, so nothing found here does not mean there is no tender. Read the full notice on " +
  "Contracts Finder, by its reference or title, before you act on it.";

const cooldown = createCooldown(LABEL);

/** Tests only: forget a rate-limit pause. */
export const resetCooldownForTests = cooldown.reset;

// ─── Input ───────────────────────────────────────────────────────────────────

const NOTICE_TYPES = {
  tender: "Contract",
  early_engagement: "PreProcurement",
  future_opportunity: "Pipeline",
} as const;
type NoticeType = keyof typeof NOTICE_TYPES;

const MATCHES = ["all_words", "any_word", "exact_phrase"] as const;
type Match = (typeof MATCHES)[number];

/** The regions Contracts Finder uses. It ignores one it does not know, so an unknown name is refused here. */
export const REGIONS = [
  "North East",
  "North West",
  "Yorkshire and The Humber",
  "East Midlands",
  "West Midlands",
  "East of England",
  "London",
  "South East",
  "South West",
  "Scotland",
  "Wales",
  "Northern Ireland",
] as const;

/** Words too common to search for. Contracts Finder skips them too: "supply of vehicles" did not match every notice with "of". */
const STOP_WORDS = new Set("a an and are as at be by for from in into is it no not of on or that the their then there these they this to was will with".split(" "));

export interface TenderQuery {
  words: string[];
  match: Match;
  cpvCode: string | null;
  noticeType: NoticeType | "any";
  region: string | null;
  minValue: number | null;
  maxValue: number | null;
  publishedFrom: string | null;
  deadlineFrom: string | null;
  deadlineTo: string | null;
  limit: number;
}

function readText(value: unknown, field: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") throw new InputShapeError(`'${field}' must be a string.`);
  return value.trim() || null;
}

function readChoice<T extends string>(value: unknown, field: string, choices: readonly T[], fallback: T): T {
  const text = readText(value, field);
  if (!text) return fallback;
  const hit = choices.find((c) => c === text.toLowerCase());
  if (!hit) throw new InputShapeError(`'${field}' must be one of: ${choices.join(", ")}.`);
  return hit;
}

function readDate(value: unknown, field: string): string | null {
  const text = readText(value, field);
  if (!text) return null;
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text) ? new Date(`${text}T00:00:00Z`) : null;
  if (!at || Number.isNaN(at.getTime()) || at.toISOString().slice(0, 10) !== text) {
    throw new InputShapeError(`'${field}' must be a date written YYYY-MM-DD.`);
  }
  return text;
}

function readPounds(value: unknown, field: string): number | null {
  if (value === undefined || value === null || value === "") return null;
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) {
    throw new InputShapeError(`'${field}' must be an amount in pounds, 0 or more.`);
  }
  return n;
}

/** Letters and digits only, so nothing the caller writes reaches the source as search syntax. */
export function searchWords(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function readQuery(input: CapabilityInput): TenderQuery {
  const keywords = readText(input.keywords, "keywords");
  const match = readChoice(input.match, "match", MATCHES, "all_words");
  if (keywords && keywords.length > 200) throw new InputShapeError("'keywords' must be at most 200 characters.");
  const typed = keywords ? searchWords(keywords) : [];
  const telling = typed.filter((w) => !STOP_WORDS.has(w));
  if (keywords && telling.length === 0) {
    throw new InputShapeError("'keywords' must be more than common words such as 'the' or 'for'.");
  }
  // A phrase keeps its common words; the source needs them in place.
  const words = match === "exact_phrase" ? typed : [...new Set(telling)];
  if (words.length > 12) throw new InputShapeError("'keywords' must be at most 12 words.");

  const cpvRaw = typeof input.cpv_code === "number" ? String(input.cpv_code).padStart(8, "0") : readText(input.cpv_code, "cpv_code");
  const cpv = cpvRaw?.match(/^(\d{8})(-\d)?$/)?.[1] ?? null;
  if (cpvRaw && (!cpv || cpv.startsWith("00"))) {
    throw new InputShapeError("'cpv_code' must be 8 digits, such as 90910000 for cleaning services.");
  }
  if (words.length === 0 && !cpv) throw new InputShapeError("Provide 'keywords' (e.g. school cleaning), a 'cpv_code' (e.g. 90910000), or both.");

  const regionRaw = readText(input.region, "region");
  const region = regionRaw ? REGIONS.find((r) => r.toLowerCase() === regionRaw.toLowerCase().replace(/&/g, "and").replace(/\s+/g, " ")) : null;
  if (region === undefined) throw new InputShapeError(`'region' must be one of: ${REGIONS.join(", ")}.`);

  const minValue = readPounds(input.min_value_gbp, "min_value_gbp");
  const maxValue = readPounds(input.max_value_gbp, "max_value_gbp");
  if (minValue !== null && maxValue !== null && minValue > maxValue) {
    throw new InputShapeError("'min_value_gbp' must be at most 'max_value_gbp'.");
  }
  const deadlineFrom = readDate(input.deadline_from, "deadline_from");
  const deadlineTo = readDate(input.deadline_to, "deadline_to");
  if (deadlineFrom && deadlineTo && deadlineFrom > deadlineTo) {
    throw new InputShapeError("'deadline_from' must be on or before 'deadline_to'.");
  }

  return {
    words,
    match,
    cpvCode: cpv,
    noticeType: readChoice(input.notice_type, "notice_type", ["tender", "early_engagement", "future_opportunity", "any"] as const, "tender"),
    region,
    minValue,
    maxValue,
    publishedFrom: readDate(input.published_from, "published_from"),
    deadlineFrom,
    deadlineTo,
    limit: readBoundedInt(input.limit, "limit", { min: 1, max: 100, fallback: 25 }),
  };
}

// ─── Word matching ───────────────────────────────────────────────────────────

/** "cleaning", "cleaner" and "cleaned" → "clean"; "services" → "servic". Close to the source's own stemming. */
export function stem(word: string): string {
  let w = word;
  if (/ies$/.test(w) && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (/[^su]s$/.test(w) && w.length > 3) w = w.slice(0, -1);
  else if (/(ss|x|ch|sh)es$/.test(w)) w = w.slice(0, -2);
  const cut = w.replace(/(ing|er|ed)$/, "");
  if (cut !== w && cut.length >= 4) w = cut.replace(/([bdgkmnprt])\1$/, "$1");
  if (w.length > 4) w = w.replace(/e$/, "");
  return w.replace(/y$/, "i");
}

/**
 * Contracts Finder answers "school cleaning" with every notice that has either
 * word, so "all words" is decided here, over the fields it searches: title,
 * description and buyer.
 */
export function hasAllWords(text: string, words: readonly string[]): boolean {
  const stems = new Set(searchWords(text).map(stem));
  return words.every((w) => stems.has(stem(w)));
}

// ─── Notices ─────────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", pound: "£", euro: "€",
  ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", hellip: "…", bull: "•",
};

function decodeOnce(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]+));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[String(name).toLowerCase()] ?? all;
    const code = parseInt(hex ?? dec, hex ? 16 : 10);
    return code > 31 && code <= 0x10ffff ? String.fromCodePoint(code) : " ";
  });
}

/** Contracts Finder escapes its text, some of it twice ("&amp;#039;"). */
export function plainText(raw: unknown): string {
  return typeof raw === "string" ? decodeOnce(decodeOnce(raw)).replace(/\s+/g, " ").trim() : "";
}

/** Blank an email address or UK phone number a buyer typed into a title. */
export function withoutContacts(text: string): string {
  return text
    .replace(/[\w.+'-]+@[\w-]+(?:\.[\w-]+)+/g, "[contact removed]")
    .replace(/(?<![\w/.-])(?:\+44[\s-]?(?:\(0\))?|\(?0)\s?\d[\d\s()-]{6,12}\d(?![\w/-])/g, (hit) => {
      // A UK number has nine or ten digits after the 0 or +44; dates and references mostly do not.
      const digits = hit.replace(/^\+44/, "").replace(/\D/g, "").replace(/^0/, "").length;
      return digits === 9 || digits === 10 ? "[contact removed]" : hit;
    });
}

export interface Notice {
  notice_id: string;
  reference: string | null;
  title: string;
  buyer: string | null;
  notice_type: NoticeType;
  cpv_codes: string[];
  cpv_match: "code_or_narrower" | "broader" | null;
  value_low_gbp: number | null;
  value_high_gbp: number | null;
  published_date: string | null;
  deadline: string | null;
  contract_start: string | null;
  contract_end: string | null;
  regions: string[];
  regions_total: number;
  suitable_for_sme: boolean | null;
  suitable_for_vcse: boolean | null;
}

type Item = Record<string, unknown>;

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : null;
}

/** 0 is how the source writes "not stated". */
function amount(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
}

const ukDate = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" });

/** The calendar day in the UK, YYYY-MM-DD. */
function ukDay(v: unknown): string | null {
  const text = str(v);
  if (!text) return null;
  const at = new Date(text);
  return Number.isNaN(at.getTime()) ? null : ukDate.format(at);
}

const ANY_REGION = "Any region";

/** A notice open worldwide names about 250 countries. UK regions come first, so none is cut. */
const MAX_REGIONS_SHOWN = 15;

function regionNames(item: Item): string[] {
  const names = [...new Set((str(item.regionText) ?? "").split(",").map((r) => r.trim()).filter(Boolean))];
  const uk = (r: string) => r === ANY_REGION || (REGIONS as readonly string[]).includes(r);
  return [...names.filter(uk), ...names.filter((r) => !uk(r))];
}

function noticeTypeOf(raw: unknown): NoticeType | null {
  return (Object.keys(NOTICE_TYPES) as NoticeType[]).find((k) => NOTICE_TYPES[k] === raw) ?? null;
}

function toNotice(item: Item, type: NoticeType, cpvCode: string | null): Notice {
  const cpvCodes = (str(item.cpvCodes) ?? "").split(/\s+/).filter((c) => /^\d{8}$/.test(c));
  // "90910000" stands for everything under 9091; two digits is the widest level.
  const prefix = cpvCode ? cpvCode.replace(/0+$/, "").padEnd(2, "0") : null;
  const reference = plainText(item.noticeIdentifier);
  const regions = regionNames(item);
  return {
    notice_id: str(item.id)!,
    reference: reference && !reference.includes("@") ? reference : null,
    title: withoutContacts(plainText(item.title)),
    buyer: withoutContacts(plainText(item.organisationName)) || null,
    notice_type: type,
    cpv_codes: cpvCodes,
    cpv_match: prefix ? (cpvCodes.some((c) => c.startsWith(prefix)) ? "code_or_narrower" : "broader") : null,
    value_low_gbp: amount(item.valueLow),
    value_high_gbp: amount(item.valueHigh),
    published_date: ukDay(item.publishedDate),
    deadline: str(item.deadlineDate),
    contract_start: ukDay(item.start),
    contract_end: ukDay(item.end),
    regions: regions.slice(0, MAX_REGIONS_SHOWN),
    regions_total: regions.length,
    suitable_for_sme: typeof item.isSuitableForSme === "boolean" ? item.isSuitableForSme : null,
    suitable_for_vcse: typeof item.isSuitableForVco === "boolean" ? item.isSuitableForVco : null,
  };
}

function unexpected(what: string): UpstreamUnavailableError {
  return new UpstreamUnavailableError(LABEL, `the reply had an unexpected shape (${what}).`, {
    code: "unexpected_reply",
    retryable: false,
  });
}

async function searchNotices(q: TenderQuery): Promise<Item[]> {
  cooldown.assertOpen();
  const keyword = q.match === "exact_phrase" ? `"${q.words.join(" ")}"` : q.words.join(" ");
  const body = {
    searchCriteria: {
      statuses: ["Open"],
      types: q.noticeType === "any" ? Object.values(NOTICE_TYPES) : [NOTICE_TYPES[q.noticeType]],
      ...(q.words.length > 0 ? { keyword } : {}),
      ...(q.cpvCode ? { cpvCodes: [q.cpvCode] } : {}),
    },
    size: MAX_HITS,
  };

  let reply: { hitCount?: unknown; noticeList?: unknown };
  try {
    // unguarded-fetch-ok: fixed Contracts Finder host
    const res = await fetch(SEARCH_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "User-Agent": STRALE_REGISTRY_USER_AGENT,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 403 || res.status === 429) {
      await discardBody(res, "uk-tender-search: Contracts Finder rate limit");
      throw cooldown.start(RATE_LIMIT_WAIT_S);
    }
    if (!res.ok) {
      await discardBody(res, "uk-tender-search: Contracts Finder error status");
      throw httpUnavailable(LABEL, res.status);
    }
    reply = ((await readJsonWithLimit(res)) ?? {}) as typeof reply;
  } catch (err) {
    if (err instanceof SyntaxError) throw unexpected("not JSON");
    throw fetchUnavailable(LABEL, err);
  }

  const { hitCount, noticeList } = reply;
  if (typeof hitCount !== "number" || !Array.isArray(noticeList)) throw unexpected("no notice list");
  if (noticeList.length !== Math.min(hitCount, MAX_HITS)) throw unexpected("fewer notices than it counted");
  return noticeList.map((entry: { item?: Item } | null) => {
    const item = entry?.item;
    if (!item || !str(item.id) || !str(item.title) || !str(item.noticeType) || !str(item.noticeStatus)) {
      throw unexpected("a notice without its id, title, type or status");
    }
    return item;
  });
}

// ─── Capability ──────────────────────────────────────────────────────────────

function describeSearch(q: TenderQuery): string {
  const words = q.words.join(" ");
  const parts = [
    words ? { all_words: `all of: ${words}`, any_word: `any of: ${words}`, exact_phrase: `the phrase "${words}"` }[q.match] : null,
    q.cpvCode ? `CPV ${q.cpvCode}` : null,
    q.region,
  ].filter(Boolean);
  return parts.join(", ");
}

registerCapability("uk-tender-search", async (input: CapabilityInput) => {
  const q = readQuery(input);
  const items = await searchNotices(q);

  const leftOut = { value_not_stated: 0, region_not_stated: 0, deadline_not_stated: 0 };
  const matches: Notice[] = [];
  for (const item of items) {
    const type = noticeTypeOf(item.noticeType);
    if (item.noticeStatus !== "Open" || !type || (q.noticeType !== "any" && type !== q.noticeType)) continue;
    if (q.match === "all_words" && q.words.length > 1) {
      const text = [item.title, item.description, item.organisationName].map(plainText).join(" ");
      if (!hasAllWords(text, q.words)) continue;
    }
    const n = toNotice(item, type, q.cpvCode);
    if (q.publishedFrom && (!n.published_date || n.published_date < q.publishedFrom)) continue;

    // A notice that leaves a filtered field empty may still fit, so it is counted, not lost.
    if (q.region && n.regions.length === 0) { leftOut.region_not_stated++; continue; }
    if (q.region && !n.regions.includes(q.region) && !n.regions.includes(ANY_REGION)) continue;

    if (q.minValue !== null || q.maxValue !== null) {
      const low = n.value_low_gbp ?? n.value_high_gbp;
      const high = n.value_high_gbp ?? n.value_low_gbp;
      if (low === null || high === null) { leftOut.value_not_stated++; continue; }
      if ((q.minValue !== null && high < q.minValue) || (q.maxValue !== null && low > q.maxValue)) continue;
    }
    if (q.deadlineFrom || q.deadlineTo) {
      const day = ukDay(n.deadline);
      if (!day) { leftOut.deadline_not_stated++; continue; }
      if ((q.deadlineFrom && day < q.deadlineFrom) || (q.deadlineTo && day > q.deadlineTo)) continue;
    }
    matches.push(n);
  }

  // The code asked for before wider ones, then newest first.
  matches.sort(
    (a, b) =>
      Number(a.cpv_match === "broader") - Number(b.cpv_match === "broader") ||
      (b.published_date ?? "").localeCompare(a.published_date ?? ""),
  );
  const notices = matches.slice(0, q.limit);
  const capped = items.length >= MAX_HITS;
  const n = matches.length;
  const skipped = leftOut.value_not_stated + leftOut.region_not_stated + leftOut.deadline_not_stated;

  const summary = [
    n === 0
      ? `No open notice on Contracts Finder for ${describeSearch(q)}.`
      : `${capped ? "At least " : ""}${n} open ${n === 1 ? "notice" : "notices"} on Contracts Finder for ${describeSearch(q)}.`,
    skipped > 0 ? `${skipped} more left out because the notice does not state the value, region or deadline you filter on.` : null,
    notices.length < n ? `The list holds the first ${notices.length}; raise limit for more.` : null,
    capped ? `The search reached the source's limit of ${MAX_HITS}, so some notices are absent; use narrower words.` : null,
  ].filter(Boolean).join(" ");

  return {
    output: {
      query: {
        keywords: q.words.length > 0 ? q.words.join(" ") : null,
        match: q.words.length > 0 ? q.match : null,
        cpv_code: q.cpvCode,
        notice_type: q.noticeType,
        region: q.region,
        min_value_gbp: q.minValue,
        max_value_gbp: q.maxValue,
        published_from: q.publishedFrom,
        deadline_from: q.deadlineFrom,
        deadline_to: q.deadlineTo,
      },
      result: n > 0 ? "found" : "not_found",
      summary,
      total_matches: n,
      returned: notices.length,
      truncated: notices.length < n || capped,
      left_out: leftOut,
      notices,
      coverage_note: COVERAGE_NOTE,
      attribution: ATTRIBUTION,
    },
    provenance: { source: "contractsfinder.service.gov.uk", fetched_at: new Date().toISOString() },
  };
});
