// The Markdown version of a built page, made from the page's own HTML.
//
// astro.config.mjs runs writeTextVersions() after every build. Each page that announces a text version
// (<link rel="alternate" type="text/markdown">, written by src/layouts/Base.astro on every page that may
// be indexed) gets a file at its own address plus ".md"; the homepage is /index.md. Nothing is listed by
// hand, so a new page gets one by being built. If a page cannot be converted the build fails.
//
// Only <main> is read: no menu, footer, scripts or form controls, and nothing is added that the page does
// not say. An author can leave a block out with data-text-version="skip", for content the page shows twice
// (a table for wide screens and the same facts as cards for narrow ones).
//
// Plain JavaScript, not TypeScript, because the build configuration loads it before anything compiles.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fromHtml } from "hast-util-from-html";
import { toMdast } from "hast-util-to-mdast";
import { gfmStrikethroughToMarkdown } from "mdast-util-gfm-strikethrough";
import { gfmTableToMarkdown } from "mdast-util-gfm-table";
import { toMarkdown } from "mdast-util-to-markdown";

/** @typedef {{ type: string, tagName?: string, value?: string, properties?: Record<string, any>, children?: Node[] }} Node */

/** Never content: controls, drawings, menus (breadcrumbs too) and scripts. A form's own sentences stay. */
const DROP = new Set(["button", "datalist", "iframe", "input", "nav", "noscript", "script", "select", "style", "svg", "template", "textarea"]);
const CONTROL = new Set(["input", "select", "textarea"]);
const INLINE = new Set(["b", "em", "i", "span", "strong"]);
const HEADING = /^h[1-6]$/;

/** @returns {Node} */
const el = (/** @type {string} */ tagName, /** @type {Node[]} */ children, /** @type {Record<string, any>} */ properties = {}) => ({ type: "element", tagName, properties, children });
/** @returns {Node} */
const text = (/** @type {string} */ value) => ({ type: "text", value });
/** @returns {string} */
const textOf = (/** @type {Node} */ n) => n.type === "text" ? n.value ?? "" : (n.children ?? []).map(textOf).join("");
const classes = (/** @type {Node} */ n) => /** @type {string[]} */ (n.properties?.className ?? []);

/** Depth first; the first element that matches. @returns {Node | undefined} */
function find(/** @type {Node} */ n, /** @type {(n: Node) => boolean} */ is) {
  if (n.type === "element" && is(n)) return n;
  for (const c of n.children ?? []) { const hit = find(c, is); if (hit) return hit; }
}
/** @returns {Node[]} */
const findAll = (/** @type {Node} */ n, /** @type {(n: Node) => boolean} */ is) => [...(n.type === "element" && is(n) ? [n] : []), ...(n.children ?? []).flatMap((c) => findAll(c, is))];

const hasControl = (/** @type {Node} */ n) => Boolean(find(n, (c) => CONTROL.has(c.tagName ?? "")));

/** Text that only makes sense beside a control: its label, its group's name, and the help it points to. */
function controlText(/** @type {Node} */ main) {
  const labels = findAll(main, (n) => n.tagName === "label" && (n.properties?.htmlFor !== undefined || hasControl(n)));
  const legends = findAll(main, (n) => n.tagName === "fieldset" && hasControl(n)).flatMap((f) => (f.children ?? []).filter((c) => c.tagName === "legend"));
  const helpIds = new Set(findAll(main, (n) => CONTROL.has(n.tagName ?? "")).flatMap((c) => c.properties?.ariaDescribedBy ?? []));
  return new Set([...labels, ...legends, ...findAll(main, (n) => helpIds.has(n.properties?.id))]);
}

/** The address in full, or undefined for one that cannot be read. */
function absolute(/** @type {unknown} */ href, /** @type {string} */ base) {
  return URL.canParse(String(href), base) ? new URL(String(href), base).href : undefined;
}

/** A cell that spans rows or columns is repeated in each place it covers: Markdown tables have no spans. */
function unspan(/** @type {Node} */ table) {
  /** @type {Map<number, { cell: Node, left: number }>} */
  const carried = new Map();
  for (const row of findAll(table, (n) => n.tagName === "tr")) {
    const cells = (row.children ?? []).filter((c) => c.tagName === "td" || c.tagName === "th");
    /** @type {Node[]} */
    const out = [];
    const takeCarried = () => {
      for (let c = carried.get(out.length); c; c = carried.get(out.length)) {
        if (--c.left === 0) carried.delete(out.length);
        out.push(c.cell);
      }
    };
    for (const cell of cells) {
      takeCarried();
      const { rowSpan = 1, colSpan = 1, ...properties } = cell.properties ?? {};
      const plain = { ...cell, properties };
      for (let i = 0; i < Number(colSpan); i++) {
        if (Number(rowSpan) > 1) carried.set(out.length, { cell: plain, left: Number(rowSpan) - 1 });
        out.push(plain);
      }
    }
    takeCarried();
    row.children = out;
  }
}

/** The nodes that stand for `n` in the text version. @returns {Node[]} */
function tidy(/** @type {Node} */ n, /** @type {{ url: string, tabs: Map<string, string>, controlText: Set<Node> }} */ page) {
  if (n.type === "text") return [n];
  if (n.type !== "element" || !n.tagName) return [];
  const p = n.properties ?? {};
  if (DROP.has(n.tagName) || p.dataTextVersion === "skip" || p.role === "tablist" || page.controlText.has(n)) return [];
  // A tab that is not selected is hidden on the page but one press away, so it stays, under its own name.
  if (p.hidden !== undefined && p.hidden !== false && p.role !== "tabpanel") return [];
  if (p.ariaHidden === "true") {
    // Decoration, except the dot or slash that keeps two pieces of a line apart.
    const mark = textOf(n).trim();
    return mark && !/[\p{L}\p{N}]/u.test(mark) ? [text(` ${mark} `)] : [];
  }
  if (n.tagName === "pre") return [n];
  if (n.tagName === "table") unspan(n);
  let children = apart((n.children ?? []).flatMap((c) => tidy(c, page)));

  if (HEADING.test(n.tagName)) children = children.map((c) => (c.tagName === "br" ? text(" ") : c));
  if (n.tagName === "a") return link(children, p.href === undefined ? undefined : absolute(p.href, page.url));
  if (INLINE.has(n.tagName) && !textOf(el("span", children)).trim()) return [];
  if (n.tagName === "img") {
    const src = absolute(p.src, page.url);
    if (!p.alt) return [];
    return src ? [{ ...n, properties: { alt: p.alt, src } }] : [text(String(p.alt))];
  }
  if (n.tagName === "table") {
    const caption = children.find((c) => c.tagName === "caption");
    if (caption) return [el("p", [el("strong", caption.children ?? [])]), { ...n, children }];
  }
  if (n.tagName === "dl") return [el("ul", definitions(children))];
  if (n.tagName === "summary" || classes(n).includes("code-title")) return [el("p", [el("strong", children)])];
  if (p.role === "tabpanel") {
    const label = page.tabs.get(String((p.ariaLabelledBy ?? [])[0]));
    if (label) children = [el("p", [el("strong", [text(label)])]), ...children];
  }
  return [{ ...n, children }];
}

/**
 * A link. On a card that is one big link, only the card's name carries it and the rest of the card is
 * ordinary text, so a list of tools reads as a list and not as whole paragraphs of link text. Without an
 * address that can be read, the text stays and is not a link.
 * @returns {Node[]}
 */
function link(/** @type {Node[]} */ children, /** @type {string | undefined} */ href) {
  const whole = textOf(el("a", children));
  if (!whole.trim()) return [];
  const linked = (/** @type {Node[]} */ inside) => (href ? el("a", inside, { href }) : el("span", inside));
  const name = find(el("a", children), (n) => classes(n).some((c) => /-(title|name)$/.test(c)));
  if (name && textOf(name).trim() !== whole.trim()) {
    name.children = [linked(name.children ?? [])];
    return [el("div", children)];
  }
  // Space at the edge of a link (left by an icon) belongs outside it, or two links in a row run together.
  const [first, last] = [children[0], children.at(-1)];
  if (first?.type === "text") first.value = first.value?.trimStart();
  if (last?.type === "text") last.value = last.value?.trimEnd();
  return [...(/^\s/.test(whole) ? [text(" ")] : []), linked(children), ...(/\s$/.test(whole) ? [text(" ")] : [])];
}

/** Two elements side by side with nothing between them are kept apart by the page's layout; here a space does it. @returns {Node[]} */
function apart(/** @type {Node[]} */ nodes) {
  return nodes.flatMap((n, i) => {
    const before = nodes[i - 1];
    const glued = before?.type === "element" && n.type === "element" && /[\p{L}\p{N}.,:;!?)%…]$/u.test(textOf(before)) && /^[\p{L}\p{N}\p{Sc}]/u.test(textOf(n));
    return glued ? [text(" "), n] : [n];
  });
}

/** Term and description pairs as list items: "**Term**: description". @returns {Node[]} */
function definitions(/** @type {Node[]} */ children) {
  /** @type {Node[]} */
  const items = [];
  for (const c of children.flatMap((c) => (c.tagName === "div" ? c.children ?? [] : [c]))) {
    if (c.tagName === "dt") items.push(el("li", [el("strong", c.children ?? [])]));
    else if (c.tagName === "dd") items.at(-1)?.children?.push(text(": "), ...(c.children ?? []));
  }
  return items;
}

/** The address of a page's text version, as an absolute address like the canonical one. */
export function textVersionUrl(/** @type {string} */ canonical) {
  const u = new URL(canonical);
  u.pathname = u.pathname === "/" ? "/index.md" : `${u.pathname}.md`;
  return u.href;
}

/**
 * The text version of one built page, or null when the page does not announce one.
 * @param {string} html
 * @returns {{ url: string, markdown: string } | null}
 */
export function textVersion(html) {
  const doc = /** @type {Node} */ (fromHtml(html));
  const headLink = (/** @type {string} */ rel, /** @type {string} */ type = "") => find(doc, (n) => n.tagName === "link" && (n.properties?.rel ?? []).includes(rel) && (!type || n.properties?.type === type))?.properties?.href;
  const url = headLink("alternate", "text/markdown");
  if (!url) return null;
  const canonical = headLink("canonical");
  const title = textOf(find(doc, (n) => n.tagName === "title") ?? text("")).trim();
  const main = find(doc, (n) => n.tagName === "main");
  if (!canonical || !title || !main) throw new Error(`${url}: the page has no canonical address, title or <main>`);
  if (url !== textVersionUrl(canonical)) throw new Error(`${url}: should be ${textVersionUrl(canonical)}`);

  const tabs = new Map(findAll(main, (n) => n.properties?.role === "tab").map((t) => [String(t.properties?.id), textOf(t).trim()]));
  const tree = toMdast(/** @type {any} */ ({ type: "root", children: tidy(main, { url: canonical, tabs, controlText: controlText(main) }) }));
  const body = toMarkdown(/** @type {any} */ (tree), { bullet: "-", emphasis: "_", rule: "-", listItemIndent: "one", extensions: [gfmTableToMarkdown({ tablePipeAlign: false }), gfmStrikethroughToMarkdown()] });
  if (!/^# /m.test(body)) throw new Error(`${url}: the text version has no page heading`);
  return { url, markdown: `---\ntitle: ${JSON.stringify(title)}\nurl: ${canonical}\n---\n\n${body}` };
}

/** Writes the text version of every page in a finished build. @returns {number} how many were written */
export function writeTextVersions(/** @type {string} */ dist) {
  let written = 0;
  for (const file of readdirSync(dist, { recursive: true }).map(String).filter((f) => f.endsWith(".html"))) {
    let version;
    try {
      version = textVersion(readFileSync(join(dist, file), "utf8"));
    } catch (cause) {
      throw new Error(`No Markdown version of ${file}: ${cause instanceof Error ? cause.message : cause}`, { cause });
    }
    if (!version) continue;
    writeFileSync(join(dist, new URL(version.url).pathname), version.markdown);
    written++;
  }
  return written;
}
