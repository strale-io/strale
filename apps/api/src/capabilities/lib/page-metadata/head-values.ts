/**
 * The values meta-extract has always returned (title, description, canonical,
 * language, favicon, Open Graph, Twitter Card, feeds, robots), read in time
 * proportional to the page.
 *
 * The answers are meant to be exactly those of the regular expressions this
 * replaced, quirks included, because bundles and callers rely on them.
 * head-values.test.ts keeps the old expressions and compares the two on
 * generated pages.
 *
 * Two quirks were corrected: a value ends at its own quote (not at either
 * quote character), and unquoted values are read.
 *
 * Quirks kept on purpose: tags inside comments are read, spaces around "="
 * hide a value, and a tag's region ends at its first ">" even inside a quoted
 * value.
 */
import type { Reading } from "./breaks.js";
import { asciiLowerCase } from "../../../lib/company-enrich/structured-metadata.js";

/** Longest single text value returned. */
export const VALUE_LIMIT = 100_000;
/** Most feeds returned. */
export const FEED_LIMIT = 500;

const META_FIELDS = new Map<string, string>([
  ...["description", "robots", "twitter:card", "twitter:title", "twitter:description", "twitter:image", "twitter:site", "twitter:creator"]
    .map((name): [string, string] => [`name|${name}`, name]),
  ...["og:title", "og:description", "og:image", "og:url", "og:type", "og:site_name"]
    .map((name): [string, string] => [`property|${name}`, name]),
]);
const LINK_FIELDS = new Map<string, string>([
  ["rel|canonical", "canonical"],
  ["rel|icon", "icon"],
  ["rel|shortcut icon", "icon"],
]);

export interface HeadValues {
  title: string | null;
  description: string | null;
  canonical_url: string | null;
  language: string | null;
  favicon: string | null;
  og: Record<"title" | "description" | "image" | "url" | "type" | "site_name", string | null>;
  twitter: Record<"card" | "title" | "description" | "image" | "site" | "creator", string | null>;
  feeds: Array<{ type: string; url: string; title: string | null }>;
  robots: string | null;
}

/** A page with its lowercased copy, positions aligned. */
export interface PageText { html: string; lower: string }

export function pageText(html: string): PageText {
  return { html, lower: asciiLowerCase(html) };
}

export function decodeEntities(s: string): string {
  return s.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
}

export function resolveUrl(href: string, base: string): string {
  return URL.canParse(href, base) ? new URL(href, base).href : href;
}

/** An attribute in a tag's region: a quoted value is consumed, so nothing is found inside it. */
const ATTRIBUTE = /(?<=[\s"'/])([^\s"'>/=]+)(?:(\s*=\s*)(?:"[^"]*"|'[^']*'|(["'])|([^\s"'>][^\s>]*)))?/g;

/** The attributes of a region written without quotes, directly after "=". */
function* unquotedIn(region: string): Generator<{ name: string; at: number; from: number; end: number }> {
  for (const match of region.matchAll(ATTRIBUTE)) {
    const [whole, name, equals, unclosed, value] = match;
    // The region stops inside a quoted value: the rest of it is that value.
    if (unclosed) return;
    if (equals !== "=" || value === undefined) continue;
    const end = match.index + whole.length;
    yield { name: name!.toLowerCase(), at: match.index, from: end - value.length, end };
  }
}

/** A value's place: from its first character to the quote or space that ends it, -1 when the quote never closes. */
interface Value { at: number; from: number; end: number }

/** The values of `attribute` written in [start, end), quoted or not, in order. */
function valuesIn(html: string, lower: string, start: number, end: number, attribute: string): Value[] {
  const region = lower.slice(start, end);
  const values: Value[] = [];
  for (const match of region.matchAll(new RegExp(`${attribute}=(["'])`, "g"))) {
    const from = start + match.index + match[0].length;
    const quote = match[1]!;
    if (from < html.length && html[from] !== quote) values.push({ at: start + match.index, from, end: html.indexOf(quote, from) });
  }
  for (const found of unquotedIn(region)) {
    if (found.name.endsWith(attribute)) values.push({ at: start + found.at, from: start + found.from, end: start + found.end });
  }
  return values.sort((a, b) => a.at - b.at);
}

const textAt = (html: string, { from, end }: Value) => html.slice(from, end < 0 ? html.length : end);

/** Regions read, or keys found, between two places where the reading can pause. */
const PAUSE_EVERY = 500;

/** Calls `visit` for each run from an opening `tag` to the next ">". */
function* eachRegion(
  lower: string,
  tag: string,
  visit: (start: number, end: number, closed: boolean) => boolean | void,
): Reading<void> {
  yield;
  let cursor = 0;
  for (let count = 1; ; count++) {
    if (count % PAUSE_EVERY === 0) yield;
    const start = lower.indexOf(tag, cursor);
    if (start < 0) return;
    const close = lower.indexOf(">", start);
    const end = close < 0 ? lower.length : close;
    if (visit(start, end, close >= 0) === true || close < 0) return;
    cursor = end + 1;
  }
}

/** Position of the first entry at or after `from`. */
function firstFrom(entries: ReadonlyArray<{ start: number }>, from: number): number {
  let [low, high] = [0, entries.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (entries[middle]!.start < from) low = middle + 1;
    else high = middle;
  }
  return low;
}

interface ValuesByOrder { keyFirst: Map<string, string>; valueFirst: Map<string, string> }

/**
 * For each field, the value of `valueAttribute` in the first tag that names the
 * field before the value, and in the first tag that names it after the value.
 */
function* readKeyedValues(
  { html, lower }: PageText,
  tag: string,
  valueAttribute: string,
  fields: Map<string, string>,
  keyAttributes: string,
): Reading<ValuesByOrder> {
  const keyFirst = new Map<string, string>();
  const valueFirst = new Map<string, string>();
  const wanted = new Set(fields.values());
  // The lookahead leaves the value unread, so keys written inside one another are all seen.
  const keyStart = new RegExp(`(${keyAttributes})=(["'])(?=([^"'>]{1,24})\\2)`, "g");
  const keyName = new RegExp(`(?:${keyAttributes})$`);

  /** Every wanted key of the page, in order. A key never holds a ">", so none crosses the end of a tag. */
  const allKeys: Array<{ field: string; start: number; end: number }> = [];
  let matched = 0;
  for (const match of lower.matchAll(keyStart)) {
    if (++matched % PAUSE_EVERY === 0) yield;
    const field = fields.get(`${match[1]}|${match[3]}`);
    if (field) allKeys.push({ field, start: match.index, end: match.index + match[0].length + match[3]!.length + 1 });
  }
  yield* eachRegion(lower, tag, (start, end) => {
    for (const found of unquotedIn(lower.slice(start, end))) {
      const attribute = keyName.exec(found.name)?.[0];
      const field = attribute && fields.get(`${attribute}|${lower.slice(start + found.from, start + found.end)}`);
      if (field) allKeys.push({ field, start: start + found.at, end: start + found.end });
    }
  });
  allKeys.sort((a, b) => a.start - b.start);
  if (allKeys.length === 0) return { keyFirst, valueFirst };

  /** First end and last start of every wanted key in a stretch of the page. */
  const keysIn = (from: number, to: number) => {
    const found = new Map<string, { firstEnd: number; lastStart: number }>();
    for (let i = firstFrom(allKeys, from); i < allKeys.length && allKeys[i]!.end <= to; i++) {
      const { field, start, end } = allKeys[i]!;
      const seen = found.get(field);
      if (seen) seen.lastStart = start;
      else found.set(field, { firstEnd: end, lastStart: start });
    }
    return found;
  };

  yield* eachRegion(lower, tag, (start, end) => {
    const values = valuesIn(html, lower, start, end, valueAttribute);
    const last = values.at(-1);
    if (!last) return;
    const keys = keysIn(start, end);
    for (const [field, key] of keys) {
      if (!keyFirst.has(field) && key.firstEnd <= last.at) keyFirst.set(field, textAt(html, last));
    }

    // The value came first. The last one may run past this tag's first ">".
    const lastEnd = last.end;
    if (lastEnd > end) {
      const close = lower.indexOf(">", lastEnd + 1);
      for (const field of keysIn(lastEnd + 1, close < 0 ? lower.length : close).keys()) {
        if (!valueFirst.has(field)) valueFirst.set(field, html.slice(last.from, lastEnd));
      }
    }
    for (const [field, key] of keys) {
      if (valueFirst.has(field)) continue;
      for (let i = values.length - 1; i >= 0; i--) {
        const valueEnd = values[i]!.end;
        if (valueEnd >= 0 && valueEnd < key.lastStart) {
          valueFirst.set(field, html.slice(values[i]!.from, valueEnd));
          break;
        }
      }
    }
    return keyFirst.size === wanted.size;
  });
  return { keyFirst, valueFirst };
}

function readTitle({ html, lower }: PageText): string | null {
  const start = lower.indexOf("<title");
  const open = start < 0 ? -1 : lower.indexOf(">", start);
  const close = open < 0 ? -1 : lower.indexOf("</title>", open + 1);
  return close < 0 ? null : html.slice(open + 1, close);
}

function* readLanguage({ html, lower }: PageText): Reading<string | null> {
  let language: string | null = null;
  yield* eachRegion(lower, "<html", (start, end) => {
    const value = valuesIn(html, lower, start, end, "lang").at(-1);
    if (!value) return;
    language = textAt(html, value);
    return true;
  });
  return language;
}

function* readFeeds({ html, lower }: PageText, base: string, limitsReached: string[]): Reading<HeadValues["feeds"]> {
  const feeds: HeadValues["feeds"] = [];
  let cut = false;
  yield* eachRegion(lower, "<link", (start, end, closed) => {
    if (!closed) return;
    const region = lower.slice(start, end);
    const quoted = [...region.matchAll(/type=(["'])application\/(rss|atom)\+xml\1/g)].at(-1);
    const bare = [...unquotedIn(region)]
      .filter((a) => a.name.endsWith("type") && /^application\/(?:rss|atom)\+xml$/.test(region.slice(a.from, a.end))).at(-1);
    if (!quoted && !bare) return;
    const tag = html.slice(start, end + 1);
    // As written: "ATOM" has always been reported as rss.
    const type = bare && (!quoted || bare.at > quoted.index)
      ? tag.slice(bare.from, bare.end)
      : tag.slice(quoted!.index, quoted!.index + quoted![0].length);
    const first = (name: string) => {
      const value = valuesIn(html, lower, start, end, name)[0];
      return value && tag.slice(value.from - start, value.end < 0 || value.end > end ? tag.length : value.end - start);
    };
    const href = first("href");
    if (!href) return;
    if (feeds.length === FEED_LIMIT) {
      limitsReached.push(`feeds: only the first ${FEED_LIMIT} are returned.`);
      return true;
    }
    const title = first("title");
    const url = resolveUrl(href, base);
    if (url.length > VALUE_LIMIT || (title ?? "").length > VALUE_LIMIT) cut = true;
    feeds.push({
      type: type.includes("atom") ? "atom" : "rss",
      url: url.slice(0, VALUE_LIMIT),
      title: title === undefined ? null : decodeEntities(title.slice(0, VALUE_LIMIT)),
    });
  });
  if (cut) limitsReached.push(`feeds: an address or title was cut to ${VALUE_LIMIT.toLocaleString("en-US")} characters.`);
  return feeds;
}

/** Reads every long-standing field. Anything cut short is named in `limitsReached`. */
export function* readHeadValues(page: PageText, base: string, limitsReached: string[]): Reading<HeadValues> {
  const bounded = (name: string, value: string | null | undefined): string | null => {
    if (value === null || value === undefined) return null;
    if (value.length <= VALUE_LIMIT) return value;
    limitsReached.push(`${name}: cut to ${VALUE_LIMIT.toLocaleString("en-US")} characters.`);
    return value.slice(0, VALUE_LIMIT);
  };
  const metas = yield* readKeyedValues(page, "<meta", "content", META_FIELDS, "name|property");
  const links = yield* readKeyedValues(page, "<link", "href", LINK_FIELDS, "rel");
  const meta = (key: string, label = key) => {
    const raw = bounded(label, metas.keyFirst.get(key) ?? metas.valueFirst.get(key));
    return raw === null ? null : decodeEntities(raw);
  };
  const og = (key: string) => meta(`og:${key}`, `og.${key}`);
  const twitter = (key: string) => meta(`twitter:${key}`, `twitter.${key}`);

  const title = readTitle(page);
  const icon = links.keyFirst.get("icon") ?? links.valueFirst.get("icon");
  return {
    title: title === null ? null : decodeEntities(bounded("title", title.trim())!),
    description: meta("description"),
    canonical_url: bounded("canonical_url", links.keyFirst.get("canonical")),
    language: bounded("language", yield* readLanguage(page)),
    favicon: icon === undefined ? null : bounded("favicon", resolveUrl(icon, base)),
    og: {
      title: og("title"), description: og("description"), image: og("image"),
      url: og("url"), type: og("type"), site_name: og("site_name"),
    },
    twitter: {
      card: twitter("card"), title: twitter("title"), description: twitter("description"),
      image: twitter("image"), site: twitter("site"), creator: twitter("creator"),
    },
    feeds: yield* readFeeds(page, base, limitsReached),
    robots: meta("robots"),
  };
}

/** Text of each JSON-LD script, as the `json_ld` field has always found them. */
export function* jsonLdTexts({ html, lower }: PageText): Generator<string> {
  let cursor = 0;
  for (;;) {
    const start = lower.indexOf("<script", cursor);
    if (start < 0) return;
    const open = lower.indexOf(">", start);
    if (open < 0) return;
    cursor = open + 1;
    if (!/type=(?:(["'])application\/ld\+json\1|application\/ld\+json(?![^\s>]))/.test(lower.slice(start, open))) continue;
    const close = lower.indexOf("</script>", open + 1);
    if (close < 0) return;
    yield html.slice(open + 1, close);
    cursor = close + "</script>".length;
  }
}
