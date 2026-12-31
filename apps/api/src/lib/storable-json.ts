/**
 * Characters PostgreSQL cannot store in jsonb or text: U+0000, and UTF-16
 * surrogates that are not part of a pair (JSON.stringify writes those as
 * `\udXXX`, which jsonb rejects). One of them anywhere in a tool's output
 * makes the write that records a finished call fail, so the call errors
 * after the work is done. Seen on 2026-11-19 with `url-to-text` on PDFs.
 */
const UNSTORABLE = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const HAS_UNSTORABLE = /\u0000|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** Lists and objects inside each other, at most: toStorableJson looks no deeper. */
export const MAX_STORABLE_DEPTH = 200;

export interface StorableResult<T> {
  value: T;
  /** Characters removed, across every string and key. */
  removed: number;
}

/**
 * Return `value` with those characters removed from every string and object
 * key, walking arrays and plain objects only. Anything else (Dates, Buffers,
 * class instances) is passed through untouched. Copy-on-write: when nothing
 * needs removing, the same references come back.
 */
export function toStorableJson<T>(value: T): StorableResult<T> {
  let removed = 0;
  const clean = (text: string): string => {
    if (!HAS_UNSTORABLE.test(text)) return text;
    return text.replace(UNSTORABLE, () => {
      removed++;
      return "";
    });
  };
  const walk = (node: unknown, depth: number): unknown => {
    if (typeof node === "string") return clean(node);
    if (depth > MAX_STORABLE_DEPTH || typeof node !== "object" || node === null) return node;
    if (Array.isArray(node)) {
      let copy: unknown[] | undefined;
      for (let i = 0; i < node.length; i++) {
        const next = walk(node[i], depth + 1);
        if (next !== node[i]) (copy ??= node.slice())[i] = next;
      }
      return copy ?? node;
    }
    const proto = Object.getPrototypeOf(node);
    if (proto !== Object.prototype && proto !== null) return node;
    const entries = Object.entries(node as Record<string, unknown>);
    let changed = false;
    const cleaned = entries.map(([key, child]) => {
      const nextKey = clean(key);
      const next = walk(child, depth + 1);
      if (nextKey !== key || next !== child) changed = true;
      return [key, nextKey, next] as const;
    });
    if (!changed) return node;
    // defineProperty, so a cleaned key such as "__proto__" stays a key and
    // never sets the copy's prototype. A cleaned key that matches a key the
    // object already has never overwrites it: the dirty one is dropped.
    const copy: Record<string, unknown> = {};
    const original = new Set(entries.map(([key]) => key));
    for (const [key, nextKey, next] of cleaned) {
      if (nextKey !== key && (original.has(nextKey) || Object.prototype.hasOwnProperty.call(copy, nextKey))) continue;
      Object.defineProperty(copy, nextKey, { value: next, enumerable: true, writable: true, configurable: true });
    }
    return copy;
  };
  const result = walk(value, 0) as T;
  return { value: result, removed };
}

/**
 * True when lists and objects nest more than MAX_STORABLE_DEPTH levels in
 * `value`. Such an input is refused before anything is paid: what sits deeper is
 * not cleaned, and at a few thousand levels the row cannot be written at all.
 * Uses no recursion, so no depth can exhaust the stack.
 */
export function nestsTooDeep(value: unknown): boolean {
  let level: object[] = typeof value === "object" && value !== null ? [value] : [];
  for (let depth = 1; level.length > 0; depth++) {
    if (depth > MAX_STORABLE_DEPTH) return true;
    const next: object[] = [];
    for (const node of level) {
      for (const child of Object.values(node)) if (typeof child === "object" && child !== null) next.push(child);
    }
    level = next;
  }
  return false;
}

/** What the caller is told, on every rail. */
export const NESTS_TOO_DEEP = {
  message: `The input has lists or objects nested more than ${MAX_STORABLE_DEPTH} levels deep. Nothing was run or charged.`,
  fix: `Send an input with at most ${MAX_STORABLE_DEPTH} levels of nesting.`,
};

/**
 * `text.slice(0, max)`, backed off by one when the cut would land between the
 * two halves of a surrogate pair (an emoji, say). A plain slice there leaves a
 * lone high surrogate at the end, which jsonb then refuses.
 */
export function sliceStorable(text: string, max: number): string {
  let end = Math.max(0, Math.min(max, text.length));
  if (end > 0 && end < text.length) {
    const last = text.charCodeAt(end - 1);
    if (last >= 0xd800 && last <= 0xdbff) end--;
  }
  return text.slice(0, end);
}
