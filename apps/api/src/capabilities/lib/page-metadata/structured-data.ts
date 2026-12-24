/**
 * Every JSON-LD block of a page: whether it parses, what it describes, and for
 * a few types which properties of Google's lists are absent.
 *
 * The page is hostile input. One pass finds the blocks, nothing recurses into
 * them, and the work goes back to the event loop between blocks.
 */
import { tagAttributes, tagEnd } from "../../../lib/company-enrich/structured-metadata.js";
import { jsonLdTexts, type PageText } from "./head-values.js";
import { GOOGLE_REQUIRED_AS_OF, PAGES_BY_TYPE } from "./google-required-properties.js";
import { findJsonError, type JsonError } from "./json-error.js";
import { comparePage, isObject, LIST_LIMIT, NodeReader, SAME_ID_LIMIT, schemaName, type JsonObject, type PageCheck } from "./required-properties.js";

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

const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

/** The text of each JSON-LD script as a browser finds it. `page` has no comments. */
function* scripts({ html, lower }: PageText): Generator<string> {
  let cursor = 0;
  for (;;) {
    const start = lower.indexOf("<script", cursor);
    if (start < 0) return;
    const open = tagEnd(html, start, TAG_LENGTH_LIMIT);
    if (open < 0) {
      cursor = start + TAG_LENGTH_LIMIT;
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
  [node["@context"]].flat().slice(0, TYPE_LIMIT).some((c) => isSchemaOrg(c) || (isObject(c) && isSchemaOrg(c["@vocab"])));
const typesOf = (node: JsonObject) =>
  [node["@type"]].flat().slice(0, TYPE_LIMIT).filter((t): t is string => typeof t === "string");

interface Entry { node: JsonObject; path: string; schemaOrg: boolean }

/** The things a block describes: its top level, `@graph`, and what a page node names as its subject. */
function entriesOf(value: unknown, onCut: () => void): Entry[] {
  const entries: Entry[] = [];
  const queue: Array<{ value: unknown; path: string; schemaOrg: boolean; depth: number }> = [{ value, path: "$", schemaOrg: false, depth: 0 }];
  for (let i = 0; i < queue.length; i++) {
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

/** Adds every object with an @id and something else to the index. Returns false when the limit was reached. */
function indexIds(value: unknown, byId: Map<string, JsonObject[]>, budget: { nodes: number }): boolean {
  const stack: unknown[] = [value];
  while (stack.length) {
    const current = stack.pop();
    if (typeof current !== "object" || current === null) continue;
    if (budget.nodes-- <= 0) return false;
    if (isObject(current) && typeof current["@id"] === "string" && Object.keys(current).length > 1) {
      const same = byId.get(current["@id"]) ?? [];
      if (same.length < SAME_ID_LIMIT) same.push(current);
      byId.set(current["@id"], same);
    }
    for (const child of Array.isArray(current) ? current : Object.values(current)) {
      if (typeof child === "object" && child !== null) stack.push(child);
    }
  }
  return true;
}

/** True when lists and objects are nested deeper than `limit`. */
export function nestsDeeper(value: unknown, limit: number): boolean {
  let level: unknown[] = [value];
  for (let depth = 0; level.length; depth++) {
    if (depth > limit) return true;
    const next: unknown[] = [];
    for (const current of level) {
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
export async function readJsonLd(page: PageText, limitsReached: string[]): Promise<unknown[]> {
  const blocks: unknown[] = [];
  let [length, sinceTurn, tooMany, tooDeep] = [0, 0, false, false];
  for (const text of jsonLdTexts(page)) {
    if ((sinceTurn += text.length + 1_000) > 500_000) {
      await turn();
      sinceTurn = 0;
    }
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
    if (nestsDeeper(block, NESTING_LIMIT)) {
      tooDeep = true;
      continue;
    }
    blocks.push(block);
    length += text.length;
  }
  if (tooMany) limitsReached.push(`json_ld: cut after ${blocks.length.toLocaleString("en-US")} blocks. At most ${JSON_LD_BLOCK_LIMIT.toLocaleString("en-US")} blocks and ${JSON_LD_LENGTH_LIMIT.toLocaleString("en-US")} characters are returned.`);
  if (tooDeep) limitsReached.push(`json_ld: a block nested deeper than ${NESTING_LIMIT} levels was left out.`);
  return blocks;
}

/** `page` is the page without comments. */
export async function readStructuredData(page: PageText, limitsReached: string[]): Promise<StructuredDataReport> {
  const blocks: StructuredDataReport["blocks"] = [];
  const items: StructuredDataReport["items"] = [];
  const byId = new Map<string, JsonObject[]>();
  const budget = { nodes: NODE_LIMIT };
  const judged: Array<Entry & { block: number; types: string[] }> = [];
  let [count, invalid, sinceTurn, searchedAll, indexed] = [0, 0, 0, true, true];

  for (const raw of scripts(page)) {
    count++;
    if ((sinceTurn += raw.length + 1_000) > 500_000) {
      await turn();
      sinceTurn = 0;
    }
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
      if (blocks.length < BLOCK_LIMIT) error = findJsonError(raw.trimEnd().replace(/^\s+/, (space) => space.replace(/[^\r\n]/g, " ")));
    }
    const entries = value === undefined ? [] : entriesOf(value, () => { searchedAll = false; });
    if (value !== undefined && indexed) indexed = indexIds(value, byId, budget);
    if (blocks.length < BLOCK_LIMIT) {
      blocks.push({
        number: count,
        parsed: value !== undefined,
        size_characters: raw.length,
        types: distinctTypes(entries),
        schema_org_context: value === undefined ? null : entries.some((entry) => entry.schemaOrg),
        error,
      });
    }
    for (const entry of entries) {
      if (judged.length > NODE_LIMIT) {
        searchedAll = false;
        break;
      }
      const types = typesOf(entry.node).filter((t) => (entry.schemaOrg || t !== schemaName(t)) && PAGES_BY_TYPE.has(schemaName(t))).map(schemaName);
      if (types.length) judged.push({ ...entry, block: count, types: [...new Set(types)] });
    }
  }

  await turn();
  const read = new NodeReader(byId);
  const seen = new Set<string>();
  let [cutItems, cutMissing] = [false, false];
  for (const { node, path, block, types } of judged) {
    // Nodes with one @id are one thing, read together and listed once.
    const key = typeof node["@id"] === "string" ? `${types.join()} ${node["@id"]}` : null;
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
    if (items.length % 20 === 0) await turn();
  }

  if (count > blocks.length) limitsReached.push(`structured_data.blocks: only the first ${BLOCK_LIMIT} are returned. The counts cover all.`);
  if (cutItems) limitsReached.push(`structured_data.items: only the first ${ITEM_LIMIT} are returned.`);
  if (read.stopped) limitsReached.push(`structured_data.items: the comparison stopped after ${items.length} items, because the page's objects refer to each other too often.`);
  if (cutMissing) limitsReached.push("structured_data.items: a list of missing properties was cut to 50 entries.");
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

function distinctTypes(entries: Entry[]): string[] {
  const types = new Set<string>();
  for (const { node } of entries) {
    for (const type of typesOf(node)) {
      if (types.size === TYPE_LIMIT) return [...types];
      types.add(schemaName(type).slice(0, TYPE_LENGTH_LIMIT));
    }
  }
  return [...types];
}
