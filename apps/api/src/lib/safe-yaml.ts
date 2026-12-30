/**
 * Strict reading of one YAML document a caller sent. Moved out of
 * workflow-security-audit.ts (PR #1259), whose tests cover these limits.
 *
 * These bound the parts that are quadratic or expand. They do not bound total
 * time on a large input: run it under lib/time-limit.ts, or cap the input small.
 */
import { Composer, isAlias, isMap, isNode, isScalar, isSeq, Parser, Scalar, visit, type Alias, type Document, type Node, type Pair } from "yaml";

/** A string from the document as it appears in a message. */
const clip = (value: string, max = 200): string => (value.length <= max ? value : `${value.slice(0, max - 1)}…`);

/** Nesting of lists and mappings. Real workflows reach 6 to 8. */
export const MAX_DEPTH = 100;
/**
 * Anchors plus aliases. The library resolves each alias by scanning the list of
 * both, so its conversion is quadratic in this number: 21,000 aliases, which fit
 * in 64 KB, took 4.8 s, and 10,000 took 1.4 s.
 */
export const MAX_ANCHOR_NODES = 5_000;
/** Nodes converted again because `<<` copies its source each time. */
export const MAX_MERGE_NODES = 10_000;

/** A `<<` key, recognised the way the library's own conversion recognises it. */
function isMergeKey(key: unknown): boolean {
  if (!isScalar(key)) return false;
  return typeof key.value === "symbol" || (key.value === "<<" && (!key.type || key.type === Scalar.PLAIN));
}

/**
 * Refuses, on the node tree, everything that would make converting it to objects
 * expensive or lossy. Throws; returns nothing.
 *
 *   - A list or mapping used as a key (also through an alias). Converting one
 *     serialises it into a new string for every such key.
 *   - A repeated key. The library's own check (`uniqueKeys`) compares every key
 *     with every other and treats `1` and `"1"` as different, then lets one
 *     overwrite the other. This one is linear and compares the resulting
 *     property names, which refuses what js-yaml refused. `<<` may repeat, and
 *     a written key may override a merged one.
 *   - More than MAX_DEPTH levels, MAX_ANCHOR_NODES anchors and aliases, or
 *     MAX_MERGE_NODES nodes of `<<` expansion.
 */
function checkTree(doc: Document.Parsed): void {
  const anchors = new Map<string, Node>();
  const targets = new Map<Alias, Node>();
  const sizes = new Map<unknown, number>();
  let anchorNodes = 0;
  let merged = 0;

  const deref = (node: unknown): unknown => (isAlias(node) ? targets.get(node) : node);

  /** Nodes converted for `node`. An alias costs one: its target is reused. */
  const size = (node: unknown): number => {
    if (!isMap(node) && !isSeq(node)) return 1;
    const known = sizes.get(node);
    if (known !== undefined) return known;
    // A merge that leads back to a node still being counted never ends.
    sizes.set(node, Infinity);
    let n = 1;
    for (const item of node.items as unknown[]) {
      if (isSeq(node)) n += size(item);
      else {
        const { key, value } = item as Pair;
        n += isMergeKey(key) ? mergeSize(value) : size(key) + size(value);
      }
    }
    sizes.set(node, n);
    return n;
  };
  /** Nodes converted by `<<: value`: one mapping, or each in a list of them. */
  const mergeSize = (value: unknown): number => {
    const source = deref(value);
    return isSeq(source) ? source.items.reduce<number>((n, item) => n + size(deref(item)), 0) : size(source);
  };

  visit(doc, {
    // Document order, so an alias meets the latest anchor of its name before it.
    Node: (_key, node, path) => {
      if (isAlias(node) || node.anchor) {
        if (++anchorNodes > MAX_ANCHOR_NODES) throw new Error(`more than ${MAX_ANCHOR_NODES} anchors and aliases`);
      }
      if (isAlias(node)) {
        const target = anchors.get(node.source);
        if (!target) throw new Error(`unresolved alias: ${node.source}`);
        targets.set(node, target);
        return;
      }
      if (node.anchor) anchors.set(node.anchor, node);
      if ((isMap(node) || isSeq(node)) && path.filter((p) => isMap(p) || isSeq(p)).length >= MAX_DEPTH) {
        throw new Error(`nested more than ${MAX_DEPTH} levels deep`);
      }
      if (!isMap(node)) return;
      const names = new Set<string>();
      for (const { key, value } of node.items) {
        // The key has not been visited yet, so resolve an alias by name here.
        const k = isAlias(key) ? anchors.get(key.source) : key;
        if (isSeq(k)) throw new Error("a list cannot be used as a mapping key");
        if (isMap(k)) throw new Error("a mapping cannot be used as a mapping key");
        if (isMergeKey(key)) {
          // Merging a mapping into itself would never finish converting.
          const own = [...path, node] as unknown[];
          const sources = isAlias(value) ? [anchors.get(value.source)] : isSeq(value) ? value.items : [value];
          for (const s of sources) {
            const source = isAlias(s) ? anchors.get(s.source) : s;
            if (isNode(source) && own.includes(source)) throw new Error("a merge key refers to its own mapping");
          }
          continue;
        }
        const scalar = isScalar(k) ? k.value : k;
        const name = scalar === null || scalar === undefined ? "" : String(scalar);
        if (names.has(name)) throw new Error(`duplicated mapping key "${clip(name)}"`);
        names.add(name);
      }
    },
  });

  // Second pass: every alias now has its target.
  visit(doc, {
    Pair: (_key, pair) => {
      if (!isMergeKey(pair.key)) return;
      merged += mergeSize(pair.value);
      if (merged > MAX_MERGE_NODES) {
        throw new Error(`merge keys expand to more than ${MAX_MERGE_NODES} nodes (maxTotalMergeKeys)`);
      }
    },
  });
}

export const SECOND_DOCUMENT = "more than one YAML document";

/** The composer's error callback: `onError` is not part of the library's typed surface. */
type OnError = (source: unknown, code: string, message: string, warning?: boolean) => void;

/**
 * What `parseDocument` does, stopping at the first error. It has no option for
 * that, and collecting an error per line of a 64 KB input took up to 0.7 s.
 * Errors reach the composer two ways: as `error` tokens from the CST parser, and
 * through its `onError` callback, which is replaced here. Should a later version
 * stop calling it, the caller's check of `doc.errors` still refuses the input.
 */
function parseStrict(text: string, options: ConstructorParameters<typeof Composer>[0]): Document.Parsed {
  const composer = new Composer(options);
  let failure: Error | undefined;
  // The first one wins: the library catches a throw and reports it again.
  const fail = (message: string): never => {
    failure ??= new Error(message);
    throw failure;
  };
  const internals = composer as unknown as { onError: OnError };
  internals.onError = (_source, code, message, warning) => {
    // The one warning that refuses is failed on like an error. The others were
    // ignored, and a file of unknown directives raises one per line.
    if (!warning || code === "TAG_RESOLVE_FAILED") fail(message);
  };

  const docs: Document.Parsed[] = [];
  for (const token of new Parser().parse(text)) {
    if (token.type === "error") {
      fail(token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message);
    }
    for (const doc of composer.next(token)) docs.push(doc);
  }
  for (const doc of composer.end(true, text.length)) docs.push(doc);
  if (docs.length > 1) fail(SECOND_DOCUMENT);
  return docs[0]!;
}

/**
 * One YAML 1.2 document as plain objects, throwing on anything refused.
 *
 *   - `schema: "core"` keeps YAML 1.2 even under a `%YAML 1.1` directive, so
 *     `on:` is the string "on" and `yes` is not a boolean. `merge` keeps `<<`.
 *   - `resolveKnownTags: false` with the warning check below refuses `!!binary`,
 *     `!!set`, custom tags and the like instead of building other object types.
 *   - `maxAliasCount: -1` turns off the library's alias counter. Aliases share
 *     one object, so they expand nothing; the counter would refuse an anchor
 *     reused over 100 times, and counting walks the whole document per alias.
 *     `checkTree` bounds anchors, aliases and merge expansion instead.
 */
export function loadYaml(text: string): unknown {
  const doc = parseStrict(text, {
    schema: "core",
    merge: true,
    uniqueKeys: false, // checkTree does this
    resolveKnownTags: false,
    logLevel: "error",
  });
  const problem = doc.errors[0] ?? doc.warnings.find((w) => w.code === "TAG_RESOLVE_FAILED");
  if (problem) throw new Error(problem.message);
  checkTree(doc);
  return doc.toJS({ maxAliasCount: -1 });
}

/** Why `loadYaml` threw, for the caller's refusal. It can quote the input. */
export function yamlReason(error: unknown): string {
  return error instanceof RangeError || (error instanceof Error && error.message.includes("Maximum call stack"))
    ? `nested more than ${MAX_DEPTH} levels deep`
    : clip(error instanceof Error ? error.message : String(error), 1000);
}
