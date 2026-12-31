/**
 * Compares JSON-LD nodes with the properties Google's pages list as required
 * (google-required-properties.ts). Says what is absent, never what Google will do.
 */
import { GOOGLE_PAGES, NO_REQUIRED_PROPERTIES, type GooglePage } from "./google-required-properties.js";

export type JsonObject = Record<string, unknown>;
export const isObject = (value: unknown): value is JsonObject => typeof value === "object" && value !== null && !Array.isArray(value);

/** Entries looked at in one list, e.g. the offers of a product. */
export const LIST_LIMIT = 100;
/** Nodes with one @id that are read together. */
export const SAME_ID_LIMIT = 20;
const MISSING_LIMIT = 50;
/** Values looked at on one page. Nodes that refer to each other could otherwise multiply without end. */
const WORK_LIMIT = 300_000;

export interface PageCheck { page: string; url: string; lists_required_properties: boolean; missing: string[] }

const SCHEMA_PREFIX = /^(?:schema:|https?:\/\/(?:www\.)?schema\.org\/)/;
export const schemaName = (type: string) => type.replace(SCHEMA_PREFIX, "");

/** Not null, not blank, not an empty list or object. */
function filled(value: unknown, depth = 0): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value !== "object" || depth > 5) return true;
  if (Array.isArray(value)) return value.length > LIST_LIMIT || value.some((entry) => filled(entry, depth + 1));
  if ("@value" in value) return filled(value["@value"], depth + 1);
  for (const _key in value) return true;
  return false;
}

const isReference = (node: JsonObject) => Object.keys(node).every((key) => key === "@id" || key === "@type" || key === "@context");

/** The nodes of a page by their @id, which is an address relative to the page: "#a" and "https://page/#a" are one. */
export class NodeIndex {
  /** Set when more than SAME_ID_LIMIT nodes describe one thing. */
  cut = false;
  private readonly byId = new Map<string, JsonObject[]>();
  constructor(private readonly base: string) {}

  idOf(node: JsonObject): string | null {
    const id = node["@id"];
    if (typeof id !== "string" || id.trim() === "") return null;
    return URL.canParse(id, this.base) ? new URL(id, this.base).href : id;
  }

  /** Keeps a node that says something about its @id. One that only refers to it adds nothing. */
  add(node: JsonObject): void {
    if (typeof node["@id"] !== "string" || isReference(node)) return;
    const id = this.idOf(node);
    if (id === null) return;
    const same = this.byId.get(id);
    if (!same) this.byId.set(id, [node]);
    else if (same.length < SAME_ID_LIMIT) same.push(node);
    else this.cut = true;
  }

  withIdOf(node: JsonObject): JsonObject[] {
    const id = this.idOf(node);
    return id === null ? [] : this.byId.get(id) ?? [];
  }
}

/** Reads properties across every node on the page that has the same @id. */
export class NodeReader {
  /** Set when a list was longer than LIST_LIMIT. */
  listCut = false;
  private work = 0;
  private readonly sameAs = new Map<JsonObject, JsonObject[]>();
  constructor(private readonly nodes: NodeIndex) {}

  /** True once the work limit is spent. What was read last is then incomplete and must not be reported. */
  get stopped(): boolean {
    return this.work > WORK_LIMIT;
  }

  /** The node and the others that describe the same thing. */
  same(node: JsonObject): JsonObject[] {
    let same = this.sameAs.get(node);
    if (!same) {
      const others = this.nodes.withIdOf(node);
      same = others.includes(node) ? others : [node, ...others];
      this.sameAs.set(node, same);
    }
    return same;
  }

  /** The filled values of a property, lists opened. */
  values(nodes: JsonObject[], property: string): unknown[] {
    const found: unknown[] = [];
    for (const node of nodes) {
      if (this.stopped) return [];
      const value = node[property] ?? node[`schema:${property}`] ?? node[`https://schema.org/${property}`] ?? node[`http://schema.org/${property}`];
      const entries = Array.isArray(value) ? value : [value];
      if (entries.length > LIST_LIMIT) this.listCut = true;
      this.work += 1 + Math.min(entries.length, LIST_LIMIT);
      for (const entry of entries.slice(0, LIST_LIMIT)) if (filled(entry)) found.push(entry);
    }
    if (found.length > LIST_LIMIT) this.listCut = true;
    return found.slice(0, LIST_LIMIT);
  }

  has(nodes: JsonObject[], property: string): boolean {
    return this.values(nodes, property).length > 0;
  }

  /** The values of a property as nodes; a plain text becomes a node with nothing in it. */
  children(nodes: JsonObject[], property: string): JsonObject[][] {
    return this.values(nodes, property).map((value) => (isObject(value) ? this.same(value) : []));
  }

  isA(nodes: JsonObject[], type: string): boolean {
    return nodes.some((node) => [node["@type"]].flat().slice(0, 20).some((t) => typeof t === "string" && schemaName(t) === type));
  }
}

type Check = (read: NodeReader, node: JsonObject[], missing: (what: string) => void) => void;

const each = (nodes: JsonObject[][], name: string, visit: (node: JsonObject[], path: string, index: number) => void) =>
  nodes.forEach((node, i) => visit(node, nodes.length > 1 ? `${name}[${i}]` : name, i));

/** The property itself, or the same one inside priceSpecification. */
const priced = (read: NodeReader, offer: JsonObject[], property: string) =>
  read.has(offer, property) || read.children(offer, "priceSpecification").some((spec) => read.has(spec, property));

const CHECKS: Partial<Record<GooglePage, Check>> = {
  product_snippet(read, product, missing) {
    if (!read.has(product, "name")) missing("name");
    if (!["review", "aggregateRating", "offers"].some((p) => read.has(product, p))) missing("review, aggregateRating or offers (one of them)");
    each(read.children(product, "offers"), "offers", (offer, path) => {
      if (read.isA(offer, "AggregateOffer")) {
        for (const p of ["lowPrice", "priceCurrency"]) if (!read.has(offer, p)) missing(`${path}.${p}`);
      } else if (!priced(read, offer, "price")) missing(`${path}.price or ${path}.priceSpecification.price`);
    });
  },
  merchant_listing(read, product, missing) {
    for (const p of ["name", "image", "offers"]) if (!read.has(product, p)) missing(p);
    each(read.children(product, "offers"), "offers", (offer, path) => {
      if (read.isA(offer, "AggregateOffer")) return missing(`${path} as an Offer (an AggregateOffer is given)`);
      for (const p of ["price", "priceCurrency"]) if (!priced(read, offer, p)) missing(`${path}.${p} or ${path}.priceSpecification.${p}`);
    });
  },
  breadcrumb(read, list, missing) {
    const entries = read.children(list, "itemListElement");
    if (entries.length === 0) return missing("itemListElement");
    if (entries.length < 2) missing("itemListElement with at least two ListItems");
    const position = (entry: JsonObject[], index: number) => {
      const given = Number(read.values(entry, "position")[0]);
      return Number.isFinite(given) ? given : index + 1;
    };
    const last = Math.max(...entries.map(position));
    each(entries, "itemListElement", (entry, path, index) => {
      if (!read.has(entry, "position")) missing(`${path}.position`);
      if (!read.has(entry, "name") && !read.children(entry, "item").some((item) => read.has(item, "name"))) missing(`${path}.name`);
      if (!read.has(entry, "item") && position(entry, index) !== last) missing(`${path}.item`);
    });
  },
  local_business(read, business, missing) {
    for (const p of ["address", "name"]) if (!read.has(business, p)) missing(p);
  },
  event(read, event, missing) {
    for (const p of ["location", "name", "startDate"]) if (!read.has(event, p)) missing(p);
    each(read.children(event, "location"), "location", (location, path) => {
      if (!read.has(location, "address")) missing(`${path}.address`);
    });
  },
};

export function comparePage(page: GooglePage, read: NodeReader, node: JsonObject[], onCut: () => void): PageCheck {
  const missing: string[] = [];
  CHECKS[page]?.(read, node, (what) => {
    if (missing.length < MISSING_LIMIT) missing.push(what);
    else onCut();
  });
  return { ...GOOGLE_PAGES[page], lists_required_properties: page !== "faq" && !NO_REQUIRED_PROPERTIES.has(page), missing };
}
