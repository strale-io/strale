/**
 * The entries of an RSS or Atom feed as text or Markdown: for each, its title,
 * link, date and text. For url-to-text's main_text and markdown. Read as a web
 * page, a feed loses its titles and links: HTML's <title> is not shown and its
 * <link> is empty.
 *
 * It reads hostile input on the API's own thread, so it goes through the feed
 * once, and an entry that leaves a tag open cannot swallow the next one.
 */
import { tagEnd } from "../../lib/company-enrich/structured-metadata.js";
import { openTags } from "./html-tags.js";
import { absoluteLink, type LinkBase, type OutputBudget } from "./absolute-link.js";
import { readPageText } from "./page-text.js";

/** Far enough to pass an XML declaration, a style sheet and a comment or two. */
const PROLOG_CHARS = 4_096;

/** The name of a document's first element, in lower case: "" when it does not begin with one. */
export function rootName(body: string): string {
  const start = body.slice(0, PROLOG_CHARS);
  const skip = /[\s\uFEFF]+|<\?[^>]*>|<!--[\s\S]*?-->|<![^>]*>/y;
  let at = 0;
  while (skip.test(start)) at = skip.lastIndex;
  return /^<([a-z][\w:.-]*)/i.exec(start.slice(at, at + 100))?.[1]!.toLowerCase() ?? "";
}

export const isFeed = (root: string) => root === "rss" || root === "feed" || root === "rdf:rdf";

type Field = "title" | "link" | "summary" | "content" | "published" | "updated";
const FIELDS: Readonly<Record<string, Field>> = {
  title: "title", link: "link", description: "summary", summary: "summary", subtitle: "summary",
  content: "content", "content:encoded": "content", pubdate: "published", published: "published", "dc:date": "published", updated: "updated",
};
/** Parts with a title or a link of their own, which are not the entry's. */
const NOT_READ = new Set(["image", "textinput", "source", "author"]);

/** XML's own references, which undo one level of escaping. All others are left to the page reader. */
const XML_REFERENCES: Readonly<Record<string, string>> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&apos;": "'", "&#38;": "&", "&#60;": "<", "&#62;": ">" };
const unescapeXml = (text: string) => text.replace(/&(?:amp|lt|gt|quot|apos|#38|#60|#62);/g, reference => XML_REFERENCES[reference]!);
const escapeHtml = (text: string) => text.replaceAll("<", "&lt;").replaceAll('"', "&quot;");

/** One opening tag, given without its brackets. Undefined when a quote in it is left open. */
const openTag = (tag: string) => openTags({ html: `<${tag}>`, lower: `<${tag.toLowerCase()}>` }, "*")[0];

/** A longer tag is read up to its first ">". */
const TAG_LENGTH_LIMIT = 2_000;

/** The feed's title and entries, or null when it holds neither. Links are made absolute against `base`. Entries that do not fit in the budget are left out. */
export function readFeedText(xml: string, base: LinkBase, budget: OutputBudget, markdown = false): string | null {
  const options = { whole: true, piece: true, budget, ...(markdown ? { markdownFrom: base } : {}) };
  const parts: string[] = [];
  let entry: Partial<Record<Field, string>> = {};
  let heading = "h1";
  const write = () => {
    if (Object.keys(entry).length === 0) { heading = "h2"; return; }
    const title = entry.title?.trim() ?? "";
    const target = entry.link?.trim() ?? "";
    // One that cannot be made absolute stays as the feed has it.
    const link = escapeHtml(target === "" || URL.canParse(target) ? target : absoluteLink(target, base) ?? target);
    const named = title || link;
    let html = named && `<${heading}>${markdown && link ? `<a href="${link}">${named}</a>` : named}</${heading}>`;
    if (!markdown && title && link) html += `<p>${link}</p>`;
    if (heading !== "h1") html += `<p>${escapeHtml(entry.published ?? entry.updated ?? "")}</p>`;
    const { summary = "", content = "" } = entry;
    html += `<div>${content.length > summary.length ? content : summary}`;
    const { text } = readPageText(html, options);
    if (text) { parts.push(text); budget.left -= 2; }
    heading = "h2";
    entry = {};
  };

  /** Where the next CDATA section begins, looked up only when the last one is passed. */
  let cdata = -1;
  const unclosed = new Set<string>();
  /** What an element holds, as HTML, and where it ends. Null when it is never closed. */
  const contentOf = (name: string, from: number): { html: string; end: number } | null => {
    if (unclosed.has(name)) return null;
    let html = "", at = from;
    for (;;) {
      if (cdata < at) { cdata = xml.indexOf("<![CDATA[", at); if (cdata === -1) cdata = Infinity; }
      const close = xml.indexOf(`</${name}`, at);
      if (close === -1) { unclosed.add(name); return null; }
      const raw = xml.slice(at, Math.min(close, cdata));
      // Markup inside is markup; otherwise it was escaped for XML.
      html += raw.includes("<") ? raw : unescapeXml(raw);
      if (close < cdata) return { html, end: close };
      const end = xml.indexOf("]]>", cdata);
      if (end === -1) { unclosed.add(name); return null; }
      html += xml.slice(cdata + 9, end);
      at = end + 3;
    }
  };

  let pos = 0;
  while (!budget.cut && (pos = xml.indexOf("<", pos)) !== -1) {
    const [open, close] = xml.startsWith("<!--", pos) ? ["<!--", "-->"] : xml.startsWith("<![CDATA[", pos) ? ["<![CDATA[", "]]>"] : ["<", ">"];
    let end = xml.indexOf(close, pos + open.length);
    if (end === -1) break;
    // A ">" inside an attribute's value does not end the tag.
    if (open === "<" && xml.slice(pos, end).includes("=")) end = Math.max(end, tagEnd(xml, pos, TAG_LENGTH_LIMIT));
    const tag = xml.slice(pos + 1, Math.min(end, pos + TAG_LENGTH_LIMIT));
    pos = end + close.length;
    if (open !== "<") continue;
    const written = /^\/?([\w:.-]{1,40})(?=[\s/]|$)/.exec(tag)?.[1] ?? "";
    const name = written.toLowerCase();
    if (name === "item" || name === "entry") { write(); continue; }
    const field = Object.hasOwn(FIELDS, name) ? FIELDS[name] : undefined;
    if (tag.startsWith("/") || (!field && !NOT_READ.has(name))) continue;
    if (field === "link") {
      const link = openTag(tag);
      const href = link?.attr("href");
      if (href !== undefined) {
        if (!entry.link && (link!.attr("rel") ?? "alternate") === "alternate") entry.link = href;
        continue;
      }
    }
    if (tag.endsWith("/")) continue;
    const content = contentOf(written, pos);
    if (!content) continue;
    pos = content.end;
    if (field === "title" && !["html", "xhtml"].includes(openTag(tag)?.attr("type") ?? "")) content.html = escapeHtml(content.html);
    if (field && content.html.trim()) entry[field] ??= content.html;
  }
  write();
  return parts.join("\n\n") || null;
}
