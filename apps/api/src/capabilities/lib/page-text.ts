/**
 * The text of a page a search led to, and what the page says about itself: is
 * it news, a person's profile, behind a login or a paywall, or closed to
 * copying. For search-and-read, and for url-to-text when its caller asks for
 * the main content only.
 *
 * It keeps url-to-text's idea of text (no scripts, styles, navigation or
 * footer; blocks on their own lines), read in one pass over the HTML, because
 * it runs on the API's own thread and the page is hostile input. It does not
 * use the Markdown converter, whose worker process search results should not
 * be able to load or crash.
 */
import { parseFragment, type DefaultTreeAdapterMap } from "parse5";
import { shortReferences } from "./character-reference.js";
import { absoluteLink, baseFrom, linkBase, NO_BASE, type LinkBase, type OutputBudget } from "./absolute-link.js";

export interface PageText {
  title: string | null;
  text: string;
  /** The page calls itself news or a magazine article. */
  news: boolean;
  /** The page calls itself a profile of one person. */
  profile: boolean;
  /** The page says it is not free to read. */
  paywall: boolean;
  /** The page asks that its text is not copied or shown elsewhere. */
  optOut: boolean;
  /** The page has a password field. */
  password: boolean;
}

/**
 * A page longer than this is not read on once a mark has ruled it out, and
 * comes back without text. A shorter one is: a site's block page can carry the
 * same marks, and its words say that the whole site has refused.
 */
const READ_WHOLE_CHARS = 100_000;

/** Content that is text up to the element's own end tag, and is never shown as page text. */
const RAW_TEXT = new Set(["script", "style", "xmp", "iframe", "noembed", "noframes", "title", "textarea"]);
/** Elements whose content is not the page's own text. Dropped only when they are closed, so a missing end tag cannot swallow the page. */
const DROPPED = new Set(["nav", "footer", "noscript", "template", "svg", "math", "button", "select", "dialog"]);
/** Elements whose role is looked at: they are dropped the same way when the page marks them as navigation. */
const CONTAINERS = new Set(["div", "ul", "ol", "section", "aside", "header", "form", "span", "p"]);
/** Elements that hold no text, and the page itself, which some sites hide until their script has run. */
const NEVER_HIDDEN = new Set(["html", "body", "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const DROPPED_ROLE = /^(?:navigation|banner|contentinfo|search|menu|menubar|dialog|alertdialog)$/i;
/** Elements that start a new line. */
const BLOCKS = new Set([
  "address", "article", "aside", "blockquote", "body", "br", "caption", "dd", "details", "div", "dl", "dt", "fieldset", "figcaption",
  "figure", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "legend", "li", "main", "ol", "p", "pre", "section",
  "summary", "table", "tbody", "tfoot", "thead", "tr", "ul",
]);
/** A <main> shorter than this is not trusted to be the page's content. */
const MIN_MAIN_CHARS = 200;

/** schema.org types of news and magazine content, and of the organisations that publish it. */
const NEWS_TYPES = "(?:NewsArticle|ReportageNewsArticle|AnalysisNewsArticle|AskPublicNewsArticle|BackgroundNewsArticle|OpinionNewsArticle|ReviewNewsArticle|SatiricalArticle|AdvertiserContentArticle|LiveBlogPosting|NewsMediaOrganization|Newspaper|PublicationIssue)";
const TYPE_PREFIX = "(?:https?://schema\\.org/|schema:)?";
const NEWS_IN_JSON = new RegExp(`"${TYPE_PREFIX}${NEWS_TYPES}"`);
const NEWS_IN_ITEMTYPE = new RegExp(`schema\\.org/${NEWS_TYPES}\\b`);
/** RDFa's typeof: names with or without schema.org in front, separated by spaces. */
const NEWS_IN_TYPEOF = new RegExp(`(?:^|\\s)${TYPE_PREFIX}${NEWS_TYPES}(?=$|\\s)`);
const PROFILE_IN_TYPEOF = new RegExp(`(?:^|\\s)${TYPE_PREFIX}ProfilePage(?=$|\\s)`);
const PROFILE_IN_JSON = new RegExp(`"${TYPE_PREFIX}ProfilePage"`);
const PAYWALL_IN_JSON = /"isAccessibleForFree"\s*:\s*"?(?:https?:\/\/schema\.org\/|schema:)?false/i;
const FALSE_VALUE = /^(?:https?:\/\/schema\.org\/|schema:)?false$/i;
const NEWS_METAS = ["news_keywords", "syndication-source", "original-source"];
/** Values of a robots rule by which an owner keeps a page's text out of other services. */
const OPT_OUT_RULE = /(?:^|[\s,:])(?:noai|nosnippet|noarchive|none|max-snippet:\s*0)(?=$|[\s,])/i;

/** Does a robots meta tag or an X-Robots-Tag header ask that the text is not reused? */
export const asksNotToBeCopied = (rule: string | null) => rule !== null && OPT_OUT_RULE.test(rule);

const isSpace = (c: number) => c === 0x20 || c === 0x0a || c === 0x09 || c === 0x0d || c === 0x0c;
const isLetter = (c: number) => (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
const GT = 0x3e, SLASH = 0x2f, EQUALS = 0x3d;
const WANTED = new Set(["type", "name", "property", "content", "itemtype", "typeof", "itemprop", "href", "role", "hidden", "style", "hreflang", "colspan", "rowspan"]);
const MAX_VALUE_CHARS = 500;

/** Does this "<" begin a tag or a comment? One that does not is text. */
const startsMarkup = (html: string, lt: number) => /[a-z/!?]/i.test(html[lt + 1] ?? "");

interface Tag { name: string; attrs: Map<string, string>; selfClosing: boolean; end: number }

/** Read a tag from its name onwards, by the HTML standard's tokenizer rules. `end` is -1 when the page ends inside it. */
function readTag(html: string, start: number): Tag {
  let i = start;
  while (i < html.length && !isSpace(html.charCodeAt(i)) && html.charCodeAt(i) !== SLASH && html.charCodeAt(i) !== GT) i++;
  const tag: Tag = { name: html.slice(start, Math.min(i, start + 16)).toLowerCase(), attrs: new Map(), selfClosing: false, end: -1 };
  while (i < html.length) {
    let c = html.charCodeAt(i);
    if (isSpace(c)) { i++; continue; }
    if (c === GT) { tag.end = i + 1; return tag; }
    if (c === SLASH) {
      if (html.charCodeAt(i + 1) === GT) { tag.selfClosing = true; tag.end = i + 2; return tag; }
      i++;
      continue;
    }
    const nameStart = i++;
    while (i < html.length) {
      c = html.charCodeAt(i);
      if (isSpace(c) || c === SLASH || c === GT || c === EQUALS) break;
      i++;
    }
    const nameEnd = i;
    while (i < html.length && isSpace(html.charCodeAt(i))) i++;
    if (html.charCodeAt(i) !== EQUALS) {
      if (nameEnd - nameStart === 6 && html.slice(nameStart, nameEnd).toLowerCase() === "hidden") tag.attrs.set("hidden", "");
      continue;
    }
    i++;
    while (i < html.length && isSpace(html.charCodeAt(i))) i++;
    const quote = html[i];
    let from = i, to: number;
    if (quote === '"' || quote === "'") {
      from = i + 1;
      to = html.indexOf(quote, from);
      if (to === -1) return tag; // the page ends inside the value
      i = to + 1;
    } else {
      while (i < html.length && !isSpace(html.charCodeAt(i)) && html.charCodeAt(i) !== GT) i++;
      to = i;
    }
    if (nameEnd - nameStart > 8) continue;
    const name = html.slice(nameStart, nameEnd).toLowerCase();
    if (WANTED.has(name) && !tag.attrs.has(name)) tag.attrs.set(name, html.slice(from, Math.min(to, from + MAX_VALUE_CHARS)));
  }
  return tag;
}

/** A character reference, or the start of one; the longest name in the standard has 31 letters. */
const REFERENCE = /&(?:#(?:x[\da-f]+|\d+)|[a-z][a-z\d]{1,30});?/gi;
/** Stands between references while they are decoded. No reference decodes to it. */
const BETWEEN = "\ud800";

/** Different references decoded in one text, far more than real pages have. The rest stay as written, so a page made of them cannot hold the thread. */
const MAX_REFERENCES = 20_000;

/** Decode character references. Only the references go through the parser, each once: a whole page would hold the thread. */
export function decode(raw: string, references: RegExp = REFERENCE): string {
  const found = [...new Set(raw.match(references))].slice(0, MAX_REFERENCES);
  if (found.length === 0) return raw;
  const node = parseFragment(shortReferences(found.join(BETWEEN))).childNodes[0] as DefaultTreeAdapterMap["textNode"];
  const values = node.value.split(BETWEEN);
  const decoded = new Map(found.map((reference, i) => [reference, values[i]!]));
  return raw.replace(references, reference => decoded.get(reference) ?? reference);
}

/**
 * Drop what cannot be stored (NUL, lone surrogates) and what a reader cannot
 * see: control, zero-width and direction-changing characters and the Unicode
 * tag block, all of which can hide instructions to an AI agent in plain text.
 */
export function visible(text: string): string {
  return text
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B\u200E\u200F\u202A-\u202E\u2060-\u206F\uFEFF]|[\u{E0000}-\u{E007F}]/gu, "");
}

const oneLine = (text: string) => visible(decode(text).replace(/\s+/g, " ")).trim();

/** Tidy decoded text: no spaces at line ends, no more than one empty line. */
function tidy(raw: string): string {
  return visible(decode(raw).replaceAll("\u00a0", " ").replace(/\r\n?/g, "\n"))
    .split("\n").map(line => line.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Text of a page that is not HTML. */
export const plainText = (body: string): PageText =>
  ({ title: null, text: visible(body.replace(/\r\n?/g, "\n")).trim(), news: false, profile: false, paywall: false, optOut: false, password: false });

/** What the meta tags read so far say about the page. */
function judgeMetas(page: PageText, metas: Map<string, string>): void {
  page.optOut ||= metas.get("tdm-reservation") === "1";
  page.profile ||= metas.get("og:type") === "profile";
  page.paywall ||= /^(?:locked|metered)$/i.test(metas.get("article:content_tier") ?? "");
  // An article filed under a section, with a publication time, is how
  // newspapers and magazines mark their pages. Some blogs do too, and are then
  // not read either.
  page.news ||= NEWS_METAS.some(name => metas.has(name))
    || (metas.get("og:type") === "article" && metas.has("article:published_time") && metas.has("article:section"));
}

export interface ReadOptions {
  /** Read the whole page, whatever it says about itself: the caller named this page. */
  whole?: boolean;
  /** Write headings, lists, links, code and table rows as Markdown. Links are made absolute against this address. */
  markdownFrom?: string | LinkBase;
  /** How much may be written. What does not fit is left out, and the budget says so. */
  budget?: OutputBudget;
  /** This is a piece of a document, such as a feed's entry, and not a page: no part of it is taken for a menu or for the page's main content. */
  piece?: boolean;
}

const HEADING = /^h[1-6]$/;
/** Elements with an empty line around them in Markdown, which otherwise joins two lines into one paragraph. */
const SPACED = new Set(["p", "h1", "h2", "h3", "h4", "h5", "h6", "pre", "blockquote", "table", "ul", "ol", "dl", "figure"]);
/** Elements before which an open table row ends. */
const ROW_ENDS = new Set(["tr", "thead", "tbody", "tfoot"]);
const CELLS = new Set(["td", "th"]);
/** A reference with its semicolon. Without one, "&copy=" in an address or a line of code is not a reference. */
export const CLOSED_REFERENCE = /&(?:#(?:x[\da-f]+|\d+)|[a-z][a-z\d]{1,30});/gi;

/** A table row whose cells are longer than this, or hold a heading, code or another table, is layout: its cells are written one below the other. */
const MAX_CELL_CHARS = 1_000;
/** Cells joined over columns or rows that are counted in one page, so a few bytes cannot ask for millions of empty cells. */
const MAX_SPANNED_CELLS = 20_000;

/** A table being written as Markdown. Places are numbers of pieces. */
interface Table {
  at: number;
  /** For each column, how many rows to come a cell above still covers. Replaced, never changed in place: an open Drop may hold it. */
  covered: number[];
  row: Row | null;
}
interface Row { at: number; before: string | undefined; layout: boolean; cells: { at: number; across: number; down: number }[]; drops: number }
interface Link { at: number; href: string; drops: number }
interface Item { at: number; from: number; to: number; drops: number }

/** An open element whose text goes when it closes, and how things stood when it opened: that is how they stand again afterwards. */
interface Drop {
  name: string;
  at: number;
  /** Counts the page's drops. */
  number: number;
  /** An element around it has closed. */
  over: boolean;
  pre: number;
  fenced: boolean;
  mark: number;
  lists: number;
  link: Link | null;
  item: Item | null;
  tables: number;
  table: Table | undefined;
  covered: number[];
  row: Row | null;
  cells: number;
  layout: boolean;
}

/** What a heading's link to itself shows. */
const ANCHOR_SIGN = /^[¶#§]$/;

/** A link target for Markdown, written as HTML because the finished text is decoded once more: "" for one within the page, null for one that leads nowhere. */
function linkTarget(href: string, base: LinkBase): string | null {
  const target = decode(href, CLOSED_REFERENCE).trim();
  if (target.startsWith("#")) return "";
  if (target === "" || target.length >= MAX_VALUE_CHARS) return null;
  return absoluteLink(target, base)?.replaceAll("(", "%28").replaceAll(")", "%29").replaceAll("&", "&amp;") ?? null;
}

export function readPageText(html: string, options: ReadOptions = {}): PageText {
  const markdown = options.markdownFrom !== undefined;
  const page: PageText = { title: null, text: "", news: false, profile: false, paywall: false, optOut: false, password: false };
  const metas = new Map<string, string>();
  const pieces: string[] = [];
  /** For each piece, whether it is the text of a link. */
  const linked: boolean[] = [];
  /** The open elements that may be dropped, by name; null for one that is kept. */
  const open = new Map<string, (Drop | null)[]>();
  /** Those to drop, the last opened last. */
  const drops: Drop[] = [];
  let dropCount = 0;
  /** Did something begin before an element that is still open and may be dropped? Then it cannot be rewritten yet: part of it may go. */
  const isUnsettled = (from: { drops: number }) => drops.length > 0 && drops[drops.length - 1]!.number > from.drops;
  let headingAt = -1;
  let mainFrom = -1;
  let mainTo = -1;
  let pre = 0;
  /** Markdown only: is a code block open? */
  let fenced = false;
  /** Markdown only: where the last heading or list mark was written. What follows stays on its line. */
  let markAt = -2;
  let inLink = false;
  /** Markdown only: what relative links are read against. */
  let base = typeof options.markdownFrom === "string" ? linkBase(options.markdownFrom) : options.markdownFrom ?? NO_BASE;
  let based = false;
  const { budget } = options;
  /** May this much more be written? Once something did not fit, nothing that follows is: the text ends there. The page is still read on, so that hidden parts close. */
  const fits = (length: number) => {
    if (!budget) return true;
    if (budget.cut || length > budget.left) { budget.cut = true; return false; }
    budget.left -= length;
    return true;
  };
  const push = (text: string) => { if (fits(text.length)) { pieces.push(text); linked.push(inLink); } };
  const tables: Table[] = [];
  const cutTo = (length: number) => {
    if (budget) for (let i = length; i < pieces.length; i++) budget.left += pieces[i]!.length;
    if (length < pieces.length) pieces.length = linked.length = length;
    while (tables.length > 0 && tables[tables.length - 1]!.at > pieces.length) tables.pop();
    const table = tables[tables.length - 1];
    const row = table?.row;
    // What is left of a row that lost its beginning has no columns.
    if (row && row.at > pieces.length) table.row = { at: pieces.length, before: pieces[pieces.length - 1], layout: true, cells: [], drops: dropCount };
    else if (row && row.cells.length > 0 && row.cells[row.cells.length - 1]!.at > pieces.length) row.layout = true;
    if (markAt >= pieces.length) markAt = -2;
  };

  /** Is the text so far empty, or does it end in a space or a new line? */
  const atSpace = () => { const last = pieces[pieces.length - 1]; return last === undefined || last.endsWith(" ") || last.endsWith("\n"); };
  /** Markdown only: open lists, with the number of the last item in a numbered one, and where the open link's text began. */
  const lists: { ordered: boolean; item: number }[] = [];
  let link: Link | null = null;
  const pushMark = (mark: string) => { markAt = pieces.length; push(mark); };
  const addText = (from: number, to: number) => {
    if (to <= from) return;
    let text = html.slice(from, to);
    if (pre === 0) {
      text = text.replace(/\s+/g, " ");
      if (atSpace()) text = text.trimStart();
    } else if (fenced && pieces[pieces.length - 2] === "```" && pieces[pieces.length - 1] === "\n") {
      // HTML drops a line break right after <pre>.
      text = text.replace(/^\r?\n/, "");
    }
    if (text) push(text);
  };
  const newLine = (spaced = false) => {
    // A heading or list mark that nothing followed.
    if (markdown && pre === 0 && markAt === pieces.length - 1 && !(drops.length > 0 && drops[drops.length - 1]!.at > markAt)) cutTo(pieces.length - 1);
    const last = pieces[pieces.length - 1];
    if (last === undefined || last === "\n\n") return;
    if (last !== "\n") push(spaced ? "\n\n" : "\n");
    else if (spaced) pieces[pieces.length - 1] = "\n\n";
  };
  const closeLink = () => {
    if (!link || link.at > pieces.length || isUnsettled(link)) { link = null; return; }
    const { at, href } = link;
    link = null;
    if (budget?.cut) return;
    const all = pieces.slice(at).join("");
    const before = all.slice(0, all.length - all.trimStart().length);
    const after = all.slice(all.trimEnd().length);
    const mark = /^#{1,6} /.exec(all.trim())?.[0] ?? "";
    const text = all.trim().slice(mark.length);
    if (text === "") return;
    // Only now: a link that shows nothing costs nothing.
    const target = linkTarget(href, base);
    if (target === null) return;
    const row = tables[tables.length - 1]?.row;
    const holdsRow = !!row && row.at > at;
    if (target === "") {
      if (!holdsRow && ANCHOR_SIGN.test(text)) { cutTo(at); if (after) push(after); }
      return;
    }
    if (holdsRow || text.includes("\n")) { newLine(); push(`<${target}>`); newLine(); return; }
    if (!fits(target.length + 4)) return;
    const inHeading = headingAt > at;
    cutTo(at);
    for (const piece of [before, mark, `[${text}](${target})`, after]) if (piece) { pieces.push(piece); linked.push(true); }
    if (budget) budget.left -= all.length;
    if (inHeading) headingAt = at + (before ? 1 : 0);
  };
  /**
   * The open list item, and where a link to the page in another language
   * began and ended in it. An item that holds nothing else is left out:
   * Wikipedia puts hundreds of them between a page's heading and its text.
   */
  let item: Item | null = null;
  const leaveOutTranslation = (tag: Tag, closing: boolean) => {
    if (tag.name === "li") {
      if (closing && item && !isUnsettled(item) && item.to !== -1 && item.to <= pieces.length
        && /^[-\d.\s]*$/.test(pieces.slice(item.at, item.from).join("")) && pieces.slice(item.to).join("").trim() === "") {
        cutTo(item.at);
      }
      item = closing ? null : { at: pieces.length, from: -1, to: -1, drops: dropCount };
    } else if (tag.name === "a" && item) {
      if (!closing && item.from === -1 && tag.attrs.has("hreflang")) item.from = pieces.length;
      else if (closing && item.from !== -1 && item.to === -1) item.to = pieces.length;
    }
  };
  let spanned = 0;
  const span = (value: string | undefined) => {
    const count = value && /^\s*\d{1,4}(?!\d)/.test(value) ? parseInt(value, 10) : 1;
    if (count <= 1 || spanned >= MAX_SPANNED_CELLS) return 1;
    return Math.min(count, 1_000);
  };
  /** Write the open row on one line, with a place for every column: an empty cell left out would move the next value under the wrong heading. */
  const endRow = (table: Table | undefined) => {
    const row = table?.row;
    if (!table || !row) return;
    table.row = null;
    if (isUnsettled(row) || budget?.cut) return;
    table.covered = [...table.covered];
    if (link && link.at >= row.at) closeLink();
    let layout = row.layout || headingAt >= row.at || mainFrom >= row.at;
    const columns: string[] = [];
    const passCovered = () => {
      while (table.covered[columns.length]! > 0) { table.covered[columns.length]!--; columns.push(""); }
    };
    let linkChars = 0, chars = 0;
    row.cells.forEach((cell, i) => {
      passCovered();
      const end = row.cells[i + 1]?.at ?? pieces.length;
      let text = "";
      for (let p = cell.at; p < end && !layout; p++) {
        text += pieces[p];
        chars += pieces[p]!.length;
        if (linked[p]) linkChars += pieces[p]!.length;
        layout = text.length > MAX_CELL_CHARS || pieces[p] === "```" || /^#{1,6} $/.test(pieces[p]!);
      }
      const across = spanned + cell.across * cell.down > MAX_SPANNED_CELLS ? 1 : cell.across;
      const down = across * cell.down + spanned > MAX_SPANNED_CELLS ? 1 : cell.down;
      if (across * down > 1) spanned += across * down;
      for (let n = 0; n < across; n++) {
        if (down > 1) table.covered[columns.length] = down - 1;
        columns.push(n === 0 ? text.replace(/\s+/g, " ").trim().replace(/\||&(?:#124|#x7c|vert|verbar|VerticalLine);/gi, "\\|") : "");
      }
    });
    const { covered } = table;
    while (covered.length > 0 && !(covered[covered.length - 1]! > 0)) covered.pop();
    spanned += Math.max(0, covered.length - columns.length);
    if (spanned > MAX_SPANNED_CELLS) table.covered = [];
    else while (columns.length < covered.length) { if (covered[columns.length]! > 0) passCovered(); else columns.push(""); }
    if (layout || (row.cells.length === 1 && columns[0] !== "" && columns.slice(1).every(column => column === ""))) return;
    if (item && item.at >= row.at) item = null;
    cutTo(row.at);
    if (row.before !== undefined) pieces[row.at - 1] = row.before;
    if (columns.every(column => column === "")) return;
    const line = `|${columns.map(column => (column ? ` ${column} |` : " |")).join("")}`;
    pieces.push(line);
    linked.push(linkChars > chars / 2);
    if (budget) budget.left -= line.length;
  };
  /** The Markdown that stands for this tag. True when the tag also decided its own line. */
  const writeMark = (tag: Tag, closing: boolean): boolean => {
    const { name } = tag;
    if (name === "base") {
      // Links are read from the page's first <base>, as a browser does.
      const href = based || options.piece ? undefined : tag.attrs.get("href");
      if (href !== undefined) {
        based = true;
        base = href.length >= MAX_VALUE_CHARS ? NO_BASE : baseFrom(decode(href, CLOSED_REFERENCE).trim(), base);
      }
      return true;
    }
    if (name === "a") {
      closeLink();
      const href = closing || pre > 0 ? undefined : tag.attrs.get("href");
      if (href !== undefined) link = { at: pieces.length, href, drops: dropCount };
      return false;
    }
    if (name === "code" && pre === 0) { push("`"); return false; }
    if (name === "ul" || name === "ol") {
      if (closing) lists.pop(); else lists.push({ ordered: name === "ol", item: 0 });
      newLine(lists.length === (closing ? 0 : 1));
      return true;
    }
    if (name === "pre") {
      if (fenced !== closing || pre > 1) return true;
      fenced = !closing;
      const code = pieces[pieces.length - 1];
      if (closing && code?.trim()) pieces[pieces.length - 1] = code.trimEnd();
      newLine(!closing);
      push("```");
      newLine(closing);
      return true;
    }
    const table = tables[tables.length - 1];
    if (name === "table") {
      if (closing) { endRow(tables.pop()); return false; }
      if (table?.row) table.row.layout = true;
      const onMark = markAt === pieces.length - 1;
      if (!onMark) newLine(lists.length === 0);
      tables.push({ at: pieces.length, covered: [], row: null });
      return true;
    }
    if (name === "tr" && table) {
      endRow(table);
      if (markAt !== pieces.length - 1) newLine();
      if (!closing) table.row = { at: pieces.length, before: pieces[pieces.length - 1], layout: false, cells: [], drops: dropCount };
      return true;
    }
    if (ROW_ENDS.has(name) && table) { endRow(table); table.covered = []; return false; }
    if (closing) return false;
    if (HEADING.test(name)) { newLine(true); pushMark(`${"#".repeat(Number(name[1]))} `); return true; }
    if (name === "li") {
      newLine();
      const list = lists[lists.length - 1];
      if (list) list.item++;
      pushMark(`${"  ".repeat(Math.min(Math.max(lists.length - 1, 0), 10))}${list?.ordered ? `${list.item}.` : "-"} `);
      return true;
    }
    if ((name === "td" || name === "th") && table) {
      table.row ??= { at: pieces.length, before: pieces[pieces.length - 1], layout: false, cells: [], drops: dropCount };
      if (link && link.at >= table.row.at) closeLink();
      if (table.row.cells.length > 0 && !pieces[pieces.length - 1]?.endsWith("\n")) push("\n");
      table.row.cells.push({ at: pieces.length, across: span(tag.attrs.get("colspan")), down: span(tag.attrs.get("rowspan")) });
      return true;
    }
    // A paragraph right after a mark belongs to its line.
    return BLOCKS.has(name) && markAt === pieces.length - 1;
  };
  const enter = (name: string, drop: Drop | null) => {
    const same = open.get(name);
    if (same) same.push(drop); else open.set(name, [drop]);
    if (drop) drops.push(drop);
  };
  /** How things stand now, for an element to drop. */
  const newDrop = (name: string): Drop => {
    const table = tables[tables.length - 1];
    const row = table?.row ?? null;
    return {
      name, at: pieces.length, number: ++dropCount, over: false, pre, fenced, mark: markAt, lists: lists.length, link, item,
      tables: tables.length, table, covered: table?.covered ?? [], row, cells: row?.cells.length ?? 0, layout: row?.layout ?? false,
    };
  };
  /** Close an element, and drop what it held if it is one to drop. */
  const leave = (name: string) => {
    const drop = open.get(name)?.pop();
    if (!drop) return;
    if (drop.over) {
      // Closed with the element around it. In plain text it still takes what follows with it, as it always has.
      if (markdown) return;
    } else {
      for (let last = drops.pop(); last && last !== drop; last = drops.pop()) last.over = true;
    }
    const from = drop.at;
    cutTo(from);
    if (headingAt >= from) headingAt = -1;
    if (mainFrom >= from) mainFrom = mainTo = -1;
    if (item !== drop.item) item = null;
    if (markdown) {
      ({ pre, fenced } = drop);
      lists.length = Math.min(lists.length, drop.lists);
      if (link !== drop.link) link = null;
      tables.length = Math.min(tables.length, drop.tables);
      const { table, row } = drop;
      if (table && table === tables[tables.length - 1]) {
        table.covered = drop.covered;
        table.row = row;
        if (row) { row.cells.length = Math.min(row.cells.length, drop.cells); row.layout = drop.layout; }
      }
      // A heading or list mark still waits for what comes next.
      if (drop.mark === pieces.length - 1) { markAt = drop.mark; return; }
    }
    newLine();
  };

  let pos = 0;
  while (pos < html.length) {
    let lt = html.indexOf("<", pos);
    while (lt !== -1 && !startsMarkup(html, lt)) lt = html.indexOf("<", lt + 1);
    if (lt === -1) { addText(pos, html.length); break; }
    addText(pos, lt);
    const next = html[lt + 1];
    if (next === "!" || next === "?") {
      const end = html.startsWith("<!--", lt) ? /--!?>/g : />/g;
      end.lastIndex = lt + 2;
      if (!end.exec(html)) break;
      pos = end.lastIndex;
      continue;
    }
    const closing = next === "/";
    const nameAt = closing ? lt + 2 : lt + 1;
    if (!isLetter(html.charCodeAt(nameAt))) {
      const gt = html.indexOf(">", nameAt);
      if (gt === -1) break;
      pos = gt + 1;
      continue;
    }
    const tag = readTag(html, nameAt);
    if (tag.end === -1) break;
    pos = tag.end;

    // A cell or a row may leave out its end tag. A hidden one then ends where the next begins.
    const last = markdown ? drops[drops.length - 1] : undefined;
    if (last && tables.length > 0 && last.tables === tables.length && ((closing && tag.name === "table") || ROW_ENDS.has(tag.name) || (!closing && CELLS.has(tag.name)))) {
      if (CELLS.has(last.name) || (last.name === "tr" && !CELLS.has(tag.name) && !(closing && tag.name === "tr"))) leave(last.name);
    }
    const { attrs } = tag;
    const isHidden = !closing && !DROPPED.has(tag.name) && !NEVER_HIDDEN.has(tag.name) && !RAW_TEXT.has(tag.name)
      && ((attrs.has("hidden") && attrs.get("hidden") !== "until-found")
        || (CONTAINERS.has(tag.name) && DROPPED_ROLE.test(attrs.get("role")?.trim() ?? ""))
        || /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attrs.get("style") ?? ""));
    // Before the element's own mark is written, which goes with it.
    let drop = isHidden ? newDrop(tag.name) : null;
    if (tag.name === "pre") pre = closing ? Math.max(0, pre - 1) : pre + 1;
    if (DROPPED.has(tag.name)) {
      if (closing) leave(tag.name);
      else if (!tag.selfClosing || (tag.name !== "svg" && tag.name !== "math")) enter(tag.name, newDrop(tag.name));
      continue;
    }
    if (tag.name === "a") inLink = !closing;
    if (tag.name === "h1" && !closing && headingAt === -1) headingAt = pieces.length;
    if (tag.name === "main") {
      if (!closing && mainFrom === -1) mainFrom = pieces.length;
      else if (closing && mainFrom !== -1 && mainTo === -1) mainTo = pieces.length;
    }
    if (options.whole && !closing) leaveOutTranslation(tag, closing);
    if (markdown && writeMark(tag, closing)) { /* the line is decided */ }
    else if (BLOCKS.has(tag.name)) newLine(markdown && SPACED.has(tag.name) && lists.length === 0);
    else if (tag.name === "td" || tag.name === "th") { if (!atSpace()) push(" "); }
    if (options.whole && closing) leaveOutTranslation(tag, closing);
    if (!NEVER_HIDDEN.has(tag.name) && !RAW_TEXT.has(tag.name)) {
      if (closing) leave(tag.name);
      else {
        if (drop) {
          const table = tables[tables.length - 1];
          // A cell that is not shown has no column, and a row that is not shown is no row. The row before it has ended.
          if (tag.name === "td" || tag.name === "th") table?.row?.cells.pop();
          else if (table && ROW_ENDS.has(tag.name)) { table.row = null; drop = newDrop(tag.name); }
          drop.at = markdown ? Math.min(drop.at, pieces.length) : pieces.length;
        }
        enter(tag.name, drop);
      }
    }
    if (closing) continue;

    const rdfaType = tag.attrs.get("typeof");
    if (rdfaType) {
      page.news ||= NEWS_IN_TYPEOF.test(rdfaType);
      page.profile ||= PROFILE_IN_TYPEOF.test(rdfaType);
    }
    const itemtype = tag.attrs.get("itemtype");
    if (itemtype) {
      page.news ||= NEWS_IN_ITEMTYPE.test(itemtype);
      page.profile ||= /schema\.org\/ProfilePage\b/.test(itemtype);
    }
    if (tag.attrs.get("itemprop")?.trim() === "isAccessibleForFree") {
      page.paywall ||= FALSE_VALUE.test((tag.attrs.get("content") ?? tag.attrs.get("href") ?? "").trim());
    }
    if (tag.name === "input" && tag.attrs.get("type")?.trim().toLowerCase() === "password") page.password = true;
    if (tag.name === "meta") {
      const name = (tag.attrs.get("property") ?? tag.attrs.get("name"))?.trim().toLowerCase();
      if (name && !metas.has(name)) metas.set(name, tag.attrs.get("content")?.trim() ?? "");
      // A rule for Google's crawler counts too, as it does in an X-Robots-Tag header.
      if (name === "robots" || name === "googlebot") page.optOut ||= asksNotToBeCopied(tag.attrs.get("content") ?? "");
      judgeMetas(page, metas);
    }
    if (RAW_TEXT.has(tag.name)) {
      const end = new RegExp(`</${tag.name}(?=[\\s/>])`, "gi");
      end.lastIndex = pos;
      const stop = end.exec(html)?.index ?? html.length;
      if (tag.name === "title" && page.title === null && !open.get("svg")?.length) page.title = oneLine(html.slice(pos, stop)) || null;
      if (tag.name === "script" && /ld\+json/i.test(tag.attrs.get("type") ?? "")) {
        const data = html.slice(pos, stop).replaceAll("\\/", "/");
        page.news ||= NEWS_IN_JSON.test(data);
        page.profile ||= PROFILE_IN_JSON.test(data);
        page.paywall ||= PAYWALL_IN_JSON.test(data);
      }
      pos = stop;
    }
    if (!options.whole && html.length > READ_WHOLE_CHARS && (page.news || page.profile || page.paywall || page.optOut)) return page;
  }

  /** The text from one piece to another, without a menu that comes before the page's heading. */
  const between = (from: number, to: number) => {
    if (!options.piece && headingAt > from && headingAt < to) {
      let all = 0, links = 0;
      for (let i = from; i < headingAt; i++) { all += pieces[i]!.length; if (linked[i]) links += pieces[i]!.length; }
      if (links > all / 2) from = headingAt;
    }
    return tidy(pieces.slice(from, to).join(""));
  };
  endRow(tables.pop());
  const main = mainTo === -1 || options.piece ? "" : between(mainFrom, mainTo);
  page.text = main.length >= MIN_MAIN_CHARS ? main : between(0, pieces.length);
  return page;
}
