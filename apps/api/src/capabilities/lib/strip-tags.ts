/**
 * Page reads that take time in proportion to the page.
 *
 * Each gives the same answer as the regular expression named above it, and
 * stops as soon as no later tag could match. Case is ignored by the regex
 * engine itself: a lower-cased copy of a page can differ in length from it.
 */

/** `html.replace(/<tag[^>]*>[\s\S]*?<\/tag>/gi, "")` */
export function removeBlocks(html: string, tag: string): string {
  const open = new RegExp(`<${tag}`, "gi");
  const close = new RegExp(`</${tag}>`, "gi");
  let kept = "";
  let from = 0;
  for (let start = open.exec(html); start; start = open.exec(html)) {
    const end = html.indexOf(">", open.lastIndex);
    if (end === -1) break;
    close.lastIndex = end + 1;
    if (!close.exec(html)) break;
    kept += html.slice(from, start.index);
    from = open.lastIndex = close.lastIndex;
  }
  return kept + html.slice(from);
}

/** `html.replace(tags, by)`, for a pattern whose every match ends in `>`. */
export function replaceTags(html: string, tags: RegExp, by: string): string {
  const end = html.lastIndexOf(">") + 1;
  return html.slice(0, end).replace(tags, by) + html.slice(end);
}

/** Group 1 of `/<tag[^>]*>([\s\S]*?)<\/tag>/i`. */
export function blockContent(html: string, tag: string): string | null {
  const open = new RegExp(`<${tag}`, "gi");
  if (!open.exec(html)) return null;
  const end = html.indexOf(">", open.lastIndex);
  if (end === -1) return null;
  const close = new RegExp(`</${tag}>`, "gi");
  close.lastIndex = end + 1;
  const found = close.exec(html);
  return found ? html.slice(end + 1, found.index) : null;
}

/** Group 1 of `/<tag[^>]*>([^<]*)<\/tag>/i`. */
export function textOnlyContent(html: string, tag: string): string | null {
  const open = new RegExp(`<${tag}`, "gi");
  const close = new RegExp(`</${tag}>`, "iy");
  while (open.exec(html)) {
    const end = html.indexOf(">", open.lastIndex);
    if (end === -1) break;
    const next = html.indexOf("<", end + 1);
    if (next === -1) break;
    close.lastIndex = next;
    if (close.test(html)) return html.slice(end + 1, next);
    open.lastIndex = end + 1;
  }
  return null;
}

/**
 * For each `<tag`, where its attributes start and stop: at the next `>`, or at
 * the end of the page. Tags that share a `>` are read once, from the first.
 */
function* openTags(html: string, tag: string): Generator<[number, number]> {
  const open = new RegExp(`<${tag}`, "gi");
  while (open.exec(html)) {
    const from = open.lastIndex;
    const end = html.indexOf(">", from);
    const to = end === -1 ? html.length : end;
    yield [from, to];
    open.lastIndex = to;
  }
}

/** The text up to the next quote of either kind. */
function unquoted(html: string, at: number): string {
  const run = /[^"']*/y;
  run.lastIndex = at;
  return run.exec(html)![0];
}

/** The value of the last `name="value` that starts in [from, to) and is not empty. */
function lastValue(html: string, from: number, to: number, name: string): string | null {
  const attribute = new RegExp(`${name}=["']`, "gi");
  const tag = html.slice(from, to);
  let at = -1;
  while (attribute.exec(tag)) {
    const start = from + attribute.lastIndex;
    if (start < html.length && html[start] !== '"' && html[start] !== "'") at = start;
  }
  return at === -1 ? null : unquoted(html, at);
}

/** Group 1 of `/<html[^>]*lang=["']([^"']+)/i`. */
export function htmlLang(html: string): string | null {
  for (const [from, to] of openTags(html, "html")) {
    const value = lastValue(html, from, to, "lang");
    if (value !== null) return value;
  }
  return null;
}

/**
 * Group 1 of `/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)/i`,
 * or else of `/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i`.
 */
export function metaDescriptionContent(html: string): string | null {
  return contentAfterName(html) ?? contentBeforeName(html);
}

function contentAfterName(html: string): string | null {
  for (const [from, to] of openTags(html, "meta")) {
    const name = /name=["']description["']/i.exec(html.slice(from, to));
    if (!name) continue;
    const value = lastValue(html, from + name.index + name[0].length, to, "content");
    if (value !== null) return value;
  }
  return null;
}

/** The value may hold a `>`, so the name is looked for after the value, up to the next `>`. */
function contentBeforeName(html: string): string | null {
  const name = /name=["']description["']/gi;
  // Both only move forward: each value ends no earlier than the one before.
  let nameAt = -1;
  let tagEnd = -1;
  for (const [from, to] of openTags(html, "meta")) {
    const content = /content=["']/gi;
    const tag = html.slice(from, to);
    let found: string | null = null;
    while (content.exec(tag)) {
      const start = from + content.lastIndex;
      const value = unquoted(html, start);
      const after = start + value.length + 1;
      if (!value || after > html.length) continue;
      if (nameAt < after) {
        name.lastIndex = after;
        nameAt = name.exec(html)?.index ?? html.length;
      }
      if (tagEnd < after) {
        const end = html.indexOf(">", after);
        tagEnd = end === -1 ? html.length : end;
      }
      if (nameAt < tagEnd) found = value;
    }
    if (found !== null) return found;
  }
  return null;
}
