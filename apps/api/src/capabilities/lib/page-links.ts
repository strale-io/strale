/**
 * The links a page's own HTML holds, for broken-link-check.
 *
 * A wrongly read address is a false "broken", so this follows the HTML
 * standard's tokenizer rather than a regex: quoted and unquoted attributes,
 * character references in them, comments, script and other raw text, the inert
 * contents of <template>, and <base href>. `page-links.test.ts` compares it
 * with parse5 on ordinary and broken markup.
 *
 * It is written by hand because the page is hostile input read on the API's
 * own thread: parse5's tokenizer compares every attribute with the ones before
 * it, so one tag with a million attributes would hold the process. This is a
 * single pass, and it stops after `maxLinkTags` link tags.
 */
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { sliceStorable } from "../../lib/storable-json.js";

export interface PageLink {
  /** The address as written, with character references decoded. */
  href: string;
  /** The link's visible text, or null (an image link, say). */
  text: string | null;
}

export interface PageLinks {
  links: PageLink[];
  /** The first <base href>, decoded, or null. */
  baseHref: string | null;
  /** True when the page has more link tags than were read. */
  truncated: boolean;
}

/** Anchor text kept per link. */
const MAX_TEXT_CHARS = 200;
/** Raw markup text gathered for one link before decoding. */
const MAX_RAW_TEXT_CHARS = 2000;
/** Longest address read; servers refuse request lines past about 8 KiB. */
export const MAX_HREF_CHARS = 8192;

/** Elements whose content is text up to their own end tag. */
const RAW_TEXT = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes", "title", "textarea"]);

const isSpace = (c: number) => c === 0x20 || c === 0x0a || c === 0x09 || c === 0x0d || c === 0x0c;
const isLetter = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const GT = 0x3e, SLASH = 0x2f, EQUALS = 0x3d, BANG = 0x21;

/** Decode character references as the standard does inside an attribute value. */
function decodeAttribute(raw: string): string {
  if (!raw.includes("&")) return raw;
  const node = parseFragment(`<a href="${raw.replaceAll('"', "&quot;")}"></a>`).childNodes[0] as DefaultTreeAdapterMap["element"];
  return node.attrs[0]?.value ?? raw;
}

function decodeText(raw: string): string {
  if (!raw.includes("&")) return raw;
  const node = parseFragment(raw.replaceAll("<", "&lt;")).childNodes[0] as DefaultTreeAdapterMap["textNode"] | undefined;
  return node?.value ?? "";
}

function cleanText(raw: string): string | null {
  const text = decodeText(raw).replaceAll("\u0000", "").replace(/\s+/g, " ").trim();
  return text ? sliceStorable(text, MAX_TEXT_CHARS) : null;
}

interface Tag {
  name: string;
  /** Raw values of the attributes this reader needs; the first of a name wins. */
  href: string | null;
  alt: string | null;
  selfClosing: boolean;
  /** Index after the closing ">", or -1 when the page ends inside the tag. */
  end: number;
}

/** Read a tag from its name onwards (WHATWG HTML §13.2.5.8 and .32 to .40). */
function readTag(html: string, start: number): Tag {
  let i = start;
  while (i < html.length) {
    const c = html.charCodeAt(i);
    if (isSpace(c) || c === SLASH || c === GT) break;
    i++;
  }
  // The longest name compared is "noframes"/"textarea"; do not lower-case megabytes.
  const tag: Tag = { name: html.slice(start, Math.min(i, start + 16)).toLowerCase(), href: null, alt: null, selfClosing: false, end: -1 };
  while (i < html.length) {
    let c = html.charCodeAt(i);
    if (isSpace(c)) { i++; continue; }
    if (c === GT) { tag.end = i + 1; return tag; }
    if (c === SLASH) {
      if (html.charCodeAt(i + 1) === GT) { tag.selfClosing = true; tag.end = i + 2; return tag; }
      i++;
      continue;
    }
    // Attribute name. A leading "=" belongs to the name.
    const nameStart = i;
    i++;
    while (i < html.length) {
      c = html.charCodeAt(i);
      if (isSpace(c) || c === SLASH || c === GT || c === EQUALS) break;
      i++;
    }
    const nameEnd = i;
    while (i < html.length && isSpace(html.charCodeAt(i))) i++;
    let valueStart = i, valueEnd = i;
    if (html.charCodeAt(i) === EQUALS) {
      i++;
      while (i < html.length && isSpace(html.charCodeAt(i))) i++;
      const quote = html[i];
      if (quote === '"' || quote === "'") {
        valueStart = i + 1;
        valueEnd = html.indexOf(quote, valueStart);
        if (valueEnd === -1) return tag; // the page ends inside the value
        i = valueEnd + 1;
      } else {
        valueStart = i;
        while (i < html.length) {
          c = html.charCodeAt(i);
          if (isSpace(c) || c === GT) break;
          i++;
        }
        valueEnd = i;
      }
    }
    const length = nameEnd - nameStart;
    if (length === 4 || length === 3) {
      const name = html.slice(nameStart, nameEnd).toLowerCase();
      // One character over the limit, so the caller can tell a cut address.
      if (name === "href" && tag.href === null) tag.href = html.slice(valueStart, Math.min(valueEnd, valueStart + MAX_HREF_CHARS + 1));
      if (name === "alt" && tag.alt === null) tag.alt = html.slice(valueStart, Math.min(valueEnd, valueStart + MAX_RAW_TEXT_CHARS));
    }
  }
  return tag;
}

/** Every <a href> and <area href> in the page's HTML, in page order. */
export function readPageLinks(html: string, maxLinkTags = 5000): PageLinks {
  const links: PageLink[] = [];
  let baseHref: string | null = null;
  let truncated = false;
  let templates = 0; // depth of open <template>, whose contents are not on the page
  let foreign = 0; // depth of open <svg>/<math>, where <script/> is really closed
  let open: { link: PageLink; raw: string } | null = null;
  const close = () => {
    if (open) open.link.text = cleanText(open.raw);
    open = null;
  };
  const addText = (from: number, to: number) => {
    if (open && to > from && open.raw.length < MAX_RAW_TEXT_CHARS) {
      open.raw += html.slice(from, Math.min(to, from + MAX_RAW_TEXT_CHARS));
    }
  };

  let pos = 0;
  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) { addText(pos, html.length); break; }
    addText(pos, lt);
    const next = html.charCodeAt(lt + 1);

    if (next === BANG || next === 0x3f /* ? */) {
      // A comment ends at "-->" or "--!>"; anything else declared ends at ">".
      const comment = html.startsWith("<!--", lt);
      const end = comment ? /--!?>/g : />/g;
      end.lastIndex = lt + 2;
      if (!end.exec(html)) break;
      pos = end.lastIndex;
      continue;
    }

    const closing = next === SLASH;
    const nameAt = closing ? lt + 2 : lt + 1;
    if (!isLetter(html.charCodeAt(nameAt))) {
      if (!closing) { addText(lt, lt + 1); pos = lt + 1; continue; } // a bare "<"
      const gt = html.indexOf(">", nameAt);
      if (gt === -1) break;
      pos = gt + 1;
      continue;
    }

    const tag = readTag(html, nameAt);
    if (tag.end === -1) break;
    pos = tag.end;

    if (closing) {
      if (tag.name === "template") templates = Math.max(0, templates - 1);
      else if (tag.name === "svg" || tag.name === "math") foreign = Math.max(0, foreign - 1);
      else if (tag.name === "a" && templates === 0) close();
      continue;
    }
    if (tag.name === "template") { templates++; continue; }
    if (tag.name === "svg" || tag.name === "math") { if (!tag.selfClosing) foreign++; continue; }
    if (tag.name === "plaintext") break;
    if (RAW_TEXT.has(tag.name)) {
      if (foreign > 0 && tag.selfClosing) continue;
      const end = new RegExp(`</${tag.name}(?=[\\s/>])`, "gi");
      end.lastIndex = pos;
      const found = end.exec(html);
      if (!found) break;
      pos = found.index; // the end tag itself is read on the next turn
      continue;
    }
    if (templates > 0) continue;
    if (tag.name === "base") { if (tag.href !== null) baseHref ??= decodeAttribute(tag.href); continue; }
    if (tag.name !== "a" && tag.name !== "area") continue;
    if (tag.name === "a") close(); // an <a> inside an <a> ends the first
    if (tag.href === null) continue;
    if (links.length >= maxLinkTags) { truncated = true; break; }
    const link: PageLink = { href: decodeAttribute(tag.href), text: tag.name === "area" && tag.alt !== null ? cleanText(tag.alt) : null };
    links.push(link);
    if (tag.name === "a") open = { link, raw: "" };
  }
  close();
  return { links, baseHref, truncated };
}
