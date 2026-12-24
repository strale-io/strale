/**
 * Every JSON-LD block of a page: whether it parses, what it describes, and for
 * a few types which properties of Google's lists are absent.
 *
 * The page is hostile input. One pass finds the blocks, nothing recurses into
 * them, and the reading can pause between blocks and within them.
 */
import { tagAttributes, tagEnd } from "../../../lib/company-enrich/structured-metadata.js";
import type { Reading } from "./breaks.js";
import { jsonLdTexts, type PageText } from "./head-values.js";
import { GOOGLE_REQUIRED_AS_OF, PAGES_BY_TYPE } from "./google-required-properties.js";
import { findJsonError, type JsonError } from "./json-error.js";
import { comparePage, isObject, LIST_LIMIT, NodeIndex, NodeReader, SAME_ID_LIMIT, schemaName, type JsonObject, type PageCheck } from "./required-properties.js";

export const BLOCK_LIMIT = 200;
export const ITEM_LIMIT = 200;
/** Objects searched: for types in one block, for references by @id across all blocks. */
export const NODE_LIMIT = 50_000;
/** Steps from the top of a block down to an item, e.g. $.@graph[0].mainEntity is three. */
const ITEM_DEPTH_LIMIT = 10;
/** Deepest nesting returned in `json_ld`. */
export const NESTING_LIMIT = 100;
const TYPE_LIMIT = 20;
const TYPE_LENGTH_LIMIT = 100;
const TAG_LENGTH_LIMIT = 8 * 1024;

export interface StructuredDataReport {
  block_count: number;
  parsed_count: number;
  invalid_count: number;
  blocks: Array<{
    number: number;
    parsed: boolean;
    size_characters: number;
    types: string[];
    schema_org_context: boolean | null;
    error: JsonError | null;
  }>;
  items: Array<{ block: number; path: string; types: string[]; compared_with: PageCheck[] }>;
  google_lists_read_on: string;
  not_checked: string;
}

/** Most JSON-LD returned in `json_ld`: blocks, and characters of their text. */
export const JSON_LD_BLOCK_LIMIT = 1_000;
export const JSON_LD_LENGTH_LIMIT = 2_000_000;

export const STRUCTURED_DATA_NOT_CHECKED =
  "Items of these types are compared with the properties that Google's public documentation lists as required: Organization, Article, NewsArticle, BlogPosting, " +
  "Product, BreadcrumbList, FAQPage, LocalBusiness and Event, with schema.org's more specific kinds of the last two. " +
  "Values are not checked, only whether a property is there, and Google's lists for reviews and ratings are not used. " +
  "A complete item says nothing about whether Google will show a rich result.";

/** The text of each JSON-LD script as a browser finds it. `page` has no comments. */
function* scripts({ html, lower }: PageText, onSkipped: () => void): Generator<string> {
  let cursor = 0;
  for (;;) {
    const start = lower.indexOf("<script", cursor);
    if (start < 0) return;
    const open = tagEnd(html, start, TAG_LENGTH_LIMIT);
    if (open < 0) {
      cursor = start + TAG_LENGTH_LIMIT;
      if (lower.slice(start, cursor).includes("ld+json")) onSkipped();
      continue;
    }
    const close = lower.indexOf("</script", open + 1);
    const end = close < 0 ? html.length : close;
    const type = (tagAttributes(html.slice(start, open + 1)).get("type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (type === "application/ld+json") yield html.slice(open + 1, end);
    if (close < 0) return;
    cursor = close + "</script".length;
  }
}

const isSchemaOrg = (value: unknown) => typeof value === "string" && /^https?:\/\/(?:www\.)?schema\.org\/?(?:#.*)?$/i.test(value.trim());
const hasSchemaContext = (node: JsonObject) =>
  [node["@context"]].flat().some((c) => isSchemaOrg(c) || (isObject(c) && isSchemaOrg(c["@vocab"])));
const typesOf = (node: JsonObject) =>
  [node["@type"]].flat().slice(0, TYPE_LIMIT).filter((t): t is string => typeof t === "string");

interface Entry { node: JsonObject; path: string; schemaOrg: boolean }

/** The things a block describes: its top level, `@graph`, and what a page node names as its subject. */
function* entriesOf(value: unknown, onCut: () => void): Reading<Entry[]> {
  const entries: Entry[] = [];
  const queue: Array<{ value: unknown; path: string; schemaOrg: boolean; depth: number }> = [{ value, path: "$", schemaOrg: false, depth: 0 }];
  for (let i = 0; i < queue.length; i++) {
    if (i % 1_000 === 999) yield;
    const { value: current, path, schemaOrg, depth } = queue[i]!;
    if (typeof current !== "object" || current === null) continue;
    if (depth > ITEM_DEPTH_LIMIT || i >= NODE_LIMIT) {
      onCut();
      continue;
    }
    if (Array.isArray(current)) {
      if (current.length > NODE_LIMIT) onCut();
      // A queue that is already full takes no more, so nested lists cannot multiply.
      for (let n = 0; n < Math.min(current.length, NODE_LIMIT) && queue.length <= 2 * NODE_LIMIT; n++) queue.push({ value: current[n], path: `${path}[${n}]`, schemaOrg, depth: depth + 1 });
    } else if (isObject(current)) {
      const inSchema = schemaOrg || hasSchemaContext(current);
      entries.push({ node: current, path, schemaOrg: inSchema });
      for (const key of ["@graph", "mainEntity", "mainEntityOfPage", "breadcrumb"]) {
        if (typeof current[key] === "object" && current[key] !== null) queue.push({ value: current[key], path: `${path}.${key}`, schemaOrg: inSchema, depth: depth + 1 });
      }
    }
  }
  return entries;
}

/** Adds every object to the index. Returns false when the limit was reached. */
function* indexIds(value: unknown, index: NodeIndex, budget: { nodes: number }): Reading<boolean> {
  const stack: unknown[] = [value];
  while (stack.length) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null) continue;
    if (budget.nodes-- <= 0) return false;
    if (budget.nodes % 1_000 === 0) yield;
    if (isObject(current)) index.add(current);
    for (const child of Array.isArray(current) ? current : Object.values(current)) {
      if (typeof child === "object" && child !== null) stack.push(child);
    }
  }
  return true;
}

/** True when lists and objects are nested deeper than `limit`. */
export function* nestsDeeper(value: unknown, limit: number): Reading<boolean> {
  let level: unknown[] = [value];
  let seen = 0;
  for (let depth = 0; level.length; depth++) {
    if (depth > limit) return true;
    const next: unknown[] = [];
    for (const current of level) {
      if (++seen % 5_000 === 0) yield;
      if (typeof current !== "object" || current === null) continue;
      for (const child of Array.isArray(current) ? current : Object.values(current)) {
        if (typeof child === "object" && child !== null) next.push(child);
      }
    }
    level = next;
  }
  return false;
}

/** The `json_ld` field: the blocks that parse, as they stand. `page` is the page as sent. */
export function* readJsonLd(page: PageText, limitsReached: string[]): Reading<unknown[]> {
  const blocks: unknown[] = [];
  let [length, tooMany, tooDeep] = [0, false, false];
  for (const text of jsonLdTexts(page)) {
    yield;
    if (blocks.length === JSON_LD_BLOCK_LIMIT || length + text.length > JSON_LD_LENGTH_LIMIT) {
      tooMany = true;
      break;
    }
    let block: unknown;
    try {
      block = JSON.parse(text);
    } catch {
      // degraded-ok: json_ld holds the blocks that parse, as it always has; structured_data reads the page's live blocks and gives the reason, line and column of each that does not.
      continue;
    }
    // An answer nested thousands of levels deep cannot be written out again.
    if (yield* nestsDeeper(block, NESTING_LIMIT)) {
      tooDeep = true;
      continue;
    }
    blocks.push(block);
    length += text.length;
  }
  const most = `At most ${JSON_LD_BLOCK_LIMIT.toLocaleString("en-US")} blocks and ${JSON_LD_LENGTH_LIMIT.toLocaleString("en-US")} characters are returned.`;
  if (tooMany && blocks.length === 0) limitsReached.push(`json_ld: no block is returned, because one is too long. ${most}`);
  else if (tooMany) limitsReached.push(`json_ld: not every block is returned, only the first ${blocks.length.toLocaleString("en-US")}. ${most}`);
  if (tooDeep) limitsReached.push(`json_ld: a block nested deeper than ${NESTING_LIMIT} levels was left out.`);
  return blocks;
}

/** True when the text starts or ends with a space that JSON does not allow, such as a byte order mark. */
function hasOddSpace(raw: string): boolean {
  const lead = raw.length - raw.trimStart().length;
  return /[^ \t\r\n]/.test(raw.slice(0, lead) + raw.slice(raw.trimEnd().length));
}

/** `page` is the page without comments; `base` is the address its relative addresses start from. */
export function* readStructuredData(page: PageText, base: string, limitsReached: string[]): Reading<StructuredDataReport> {
  const blocks: StructuredDataReport["blocks"] = [];
  const items: StructuredDataReport["items"] = [];
  const index = new NodeIndex(base);
  const budget = { nodes: NODE_LIMIT };
  const judged: Array<Entry & { block: number; types: string[] }> = [];
  let [count, invalid, searchedAll, indexed] = [0, 0, true, true];
  let [skippedTag, oddSpace, cutTypes, cutTypeName] = [false, false, false, false];

  for (const raw of scripts(page, () => { skippedTag = true; })) {
    count++;
    yield;
    const text = raw.trim();
    let value: unknown;
    let error: JsonError | null = null;
    try {
      value = JSON.parse(text);
    } catch {
      // degraded-ok: a block that is not valid JSON is this check's finding; it is counted in invalid_count and listed with parsed:false and its error.
      invalid++;
      // Positions count from the start of the block as it stands in the page. What
      // trim() took away (a byte order mark, say) is not the error.
      if (blocks.length < BLOCK_LIMIT) error = yield* findJsonError(raw.trimEnd().replace(/^\s+/, (space) => space.replace(/[^\r\n]/g, " ")));
    }
    if (value !== undefined && hasOddSpace(raw)) oddSpace = true;
    yield;
    const entries = value === undefined ? [] : yield* entriesOf(value, () => { searchedAll = false; });
    if (value !== undefined && indexed) indexed = yield* indexIds(value, index, budget);
    if (blocks.length < BLOCK_LIMIT) {
      blocks.push({
        number: count,
        parsed: value !== undefined,
        size_characters: raw.length,
        types: distinctTypes(entries, () => { cutTypes = true; }, () => { cutTypeName = true; }),
        schema_org_context: value === undefined ? null : entries.some((entry) => entry.schemaOrg),
        error,
      });
    }
    for (const entry of entries) {
      if (judged.length > NODE_LIMIT) {
        searchedAll = false;
        break;
      }
      const given = entry.node["@type"];
      if (Array.isArray(given) && given.length > TYPE_LIMIT) cutTypes = true;
      const types = typesOf(entry.node).filter((t) => (entry.schemaOrg || t !== schemaName(t)) && PAGES_BY_TYPE.has(schemaName(t))).map(schemaName);
      if (types.length) judged.push({ ...entry, block: count, types: [...new Set(types)] });
    }
  }

  const read = new NodeReader(index);
  const seen = new Set<string>();
  let [cutItems, cutMissing] = [false, false];
  for (const { node, path, block, types } of judged) {
    // Nodes with one @id are one thing, read together and listed once.
    const id = index.idOf(node);
    const key = id === null ? null : `${types.join()} ${id}`;
    if (key !== null && seen.has(key)) continue;
    if (key !== null) seen.add(key);
    if (items.length === ITEM_LIMIT) {
      cutItems = true;
      break;
    }
    const pages = new Set(types.flatMap((type) => [...PAGES_BY_TYPE.get(type)!]));
    const comparedWith = [...pages].map((p) => comparePage(p, read, read.same(node), () => { cutMissing = true; }));
    if (read.stopped) break;
    items.push({ block, path, types, compared_with: comparedWith });
    yield;
  }

  if (count > blocks.length) limitsReached.push(`structured_data.blocks: only the first ${BLOCK_LIMIT} are returned. The counts cover all.`);
  if (skippedTag) limitsReached.push(`structured_data.blocks: a script tag that does not end within ${TAG_LENGTH_LIMIT.toLocaleString("en-US")} characters was not read.`);
  if (cutTypes) limitsReached.push(`structured_data: at most ${TYPE_LIMIT} types are listed for a block and read for one object.`);
  if (cutTypeName) limitsReached.push(`structured_data.blocks: the name of a type was cut to ${TYPE_LENGTH_LIMIT} characters.`);
  if (oddSpace) limitsReached.push("structured_data.blocks: a block that starts or ends with a byte order mark, or another space that JSON does not allow, is read here but is not in json_ld.");
  if (cutItems) limitsReached.push(`structured_data.items: only the first ${ITEM_LIMIT} are returned.`);
  if (read.stopped) limitsReached.push(`structured_data.items: the comparison stopped after ${items.length} items, because the page's objects refer to each other too often.`);
  if (cutMissing) limitsReached.push("structured_data.items: a list of missing properties was cut to 50 entries.");
  if (index.cut) limitsReached.push(`structured_data.items: only the first ${SAME_ID_LIMIT} objects with the same @id are read together, so a property may be listed as missing although a later one has it.`);
  if (read.listCut) limitsReached.push(`structured_data.items: only the first ${LIST_LIMIT} entries of a list were compared.`);
  if (!searchedAll) limitsReached.push(`structured_data: at most ${NODE_LIMIT.toLocaleString("en-US")} objects and ${ITEM_DEPTH_LIMIT} levels are searched for items, so types and items may be incomplete.`);
  if (!indexed) limitsReached.push(`structured_data.items: only the first ${NODE_LIMIT.toLocaleString("en-US")} objects were searched for references by @id.`);
  return {
    block_count: count,
    parsed_count: count - invalid,
    invalid_count: invalid,
    blocks,
    items,
    google_lists_read_on: GOOGLE_REQUIRED_AS_OF,
    not_checked: STRUCTURED_DATA_NOT_CHECKED,
  };
}

function distinctTypes(entries: Entry[], onCut: () => void, onCutName: () => void): string[] {
  const types = new Set<string>();
  for (const { node } of entries) {
    for (const type of typesOf(node)) {
      const name = schemaName(type).slice(0, TYPE_LENGTH_LIMIT);
      if (types.has(name)) continue;
      if (types.size === TYPE_LIMIT) {
        onCut();
        return [...types];
      }
      if (schemaName(type).length > TYPE_LENGTH_LIMIT) onCutName();
      types.add(name);
    }
  }
  return [...types];
}
