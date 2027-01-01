/**
 * The one reader of web page tags and their attributes: quoted, unquoted and
 * valueless attributes, names in any case, entities decoded, ">" inside a
 * quoted value. Comments and the text of scripts and styles hold no tags.
 * Time is in proportion to the page: do not read attributes with a pattern.
 */
import { parseFragment } from "parse5";
import { inputRefusal } from "../../lib/capability-refusal.js";
import { asciiLowerCase, stripHtmlComments, tagEnd } from "../../lib/company-enrich/structured-metadata.js";
import { shortReferences } from "./character-reference.js";
import { withoutBreaks, type Reading } from "./page-metadata/breaks.js";
import type { PageText } from "./page-metadata/head-values.js";
import { replaceTags } from "./strip-tags.js";

/** A longer tag is not read. Room for an image written out in its address. */
const TAG_LENGTH_LIMIT = 512 * 1024;
/** Far above any real page. Past it the call is refused rather than answered from part of the page. */
export const ELEMENT_LIMIT = 500_000;

export interface HtmlTag {
  /** Lower case. */
  name: string;
  /** The value with entities decoded, "" for an attribute without one, undefined when absent. */
  attr(name: string): string | undefined;
  /** The value of the first attribute whose name ends so, as "data-src" ends in "src". */
  attrEndingIn(suffix: string): string | undefined;
  /** For <a> and headings: the markup up to the closing tag, or to the next tag of the same kind. */
  inner(): string;
  /** The text from the end of the tag to the next "<". */
  following(): string;
}

/** Runs `visit` on each opening tag. A tag that does not end within the limit goes to `skipped`. */
export function* eachTag(
  { html, lower }: PageText,
  name: string,
  visit: (tag: string, start: number) => boolean | void,
  skipped: (start: number) => void = () => {},
  limit = 8 * 1024,
  follows = /[\s/>]/,
): Reading<void> {
  yield;
  let cursor = 0;
  for (let count = 1; ; count++) {
    if (count % 200 === 0) yield;
    const start = lower.indexOf(name, cursor);
    if (start < 0) return;
    cursor = start + name.length;
    if (!follows.test(lower[cursor] ?? "")) continue;
    const end = tagEnd(html, start, limit);
    if (end < 0) {
      cursor = start + limit;
      skipped(start);
      continue;
    }
    cursor = end + 1;
    if (visit(html.slice(start, end + 1), start) === true) return;
  }
}

// A name starts after a space, quote or slash, so a long run of letters is read once.
const ATTRIBUTE = /(?<=[\s"'/])([^\s"'>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>]+))?/g;

/** An attribute's value as a browser reads it, every kind of character reference included. */
export function decoded(value: string): string {
  if (!value.includes("&")) return value.trim();
  const [element] = parseFragment(`<i a="${shortReferences(value).replaceAll('"', "&quot;")}">`).childNodes;
  return (element && "attrs" in element ? element.attrs[0]?.value ?? value : value).trim();
}

function attributeOf(tag: string, wanted: (name: string) => boolean): string | undefined {
  if (!tag.includes(" ") && !tag.includes("\n") && !tag.includes("\t") && !tag.includes("/")) return undefined;
  for (const [, name, raw = ""] of tag.matchAll(ATTRIBUTE)) {
    if (!wanted(name!.toLowerCase())) continue;
    return decoded(raw.startsWith('"') || raw.startsWith("'") ? raw.slice(1, -1) : raw);
  }
  return undefined;
}

/** A page without comments and without the text of its scripts and styles. Their opening tags stay. */
export function livePage(source: string): PageText {
  const html = stripHtmlComments(source);
  const lower = asciiLowerCase(html);
  const opening = /<(script|style)(?=[\s/>])/g;
  let kept = "";
  let from = 0;
  for (let found = opening.exec(lower); found; found = opening.exec(lower)) {
    const end = tagEnd(html, found.index, TAG_LENGTH_LIMIT);
    if (end < 0) continue;
    const close = lower.indexOf(`</${found[1]}`, end + 1);
    kept += html.slice(from, end + 1);
    from = opening.lastIndex = close < 0 ? html.length : close;
  }
  const text = kept + html.slice(from);
  return { html: text, lower: asciiLowerCase(text) };
}

/** The opening tags of the given names ("*" for every element), in page order. */
export function openTags(page: PageText, ...names: string[]): HtmlTag[] {
  const wanted = new Set(names);
  const found: Array<{ name: string; tag: string; start: number }> = [];
  let elements = 0;
  withoutBreaks(eachTag(page, "<", (tag, start) => {
    if (++elements > ELEMENT_LIMIT) {
      throw inputRefusal(
        `The page has more than ${ELEMENT_LIMIT.toLocaleString("en-US")} elements, too many to read.`,
        "url",
        "Send the address of a smaller page.",
      );
    }
    let stop = 1;
    while (stop < tag.length && !" \t\n\r\f/>".includes(tag[stop]!)) stop++;
    const name = tag.slice(1, stop).toLowerCase();
    if (wanted.has(name) || wanted.has("*")) found.push({ name, tag, start });
  }, undefined, TAG_LENGTH_LIMIT, /[a-z]/));

  return found.map(({ name, tag, start }, i) => {
    const after = start + tag.length;
    return {
      name,
      attr: (attribute) => attributeOf(tag, (n) => n === attribute),
      attrEndingIn: (suffix) => attributeOf(tag, (n) => n.endsWith(suffix)),
      // Bounded by the next tag asked for, so all the inner texts together are no longer than the page.
      inner: () => {
        const next = found[i + 1]?.start;
        const until = next ?? page.html.length;
        const close = page.lower.slice(after, until).search(/^h[1-6]$/.test(name) ? /<\/h[1-6][\s/>]/ : new RegExp(`</${name}[\\s/>]`));
        if (close >= 0) return page.html.slice(after, after + close);
        return next === undefined ? "" : page.html.slice(after, until);
      },
      following: () => {
        const next = page.html.indexOf("<", after);
        return page.html.slice(after, next < 0 ? page.html.length : next);
      },
    };
  });
}

/** Markup with its tags taken out. */
export function textOf(markup: string, between = ""): string {
  return replaceTags(markup, /<[^>]+>/g, between).replace(/\s+/g, " ").trim();
}

export const HEADINGS = ["h1", "h2", "h3", "h4", "h5", "h6"];
