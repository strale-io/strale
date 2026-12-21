// Shared rules for the manifest lints (cost_class enum, example-output sanity).
// Kept as pure functions so vitest can test them without the on-disk manifests.

// Mirrors the DB CHECK constraint from startup-migration block 0067.
export const COST_CLASS_ENUM = [
  "free_unlimited",
  "free_quota",
  "paid_with_free_tier",
  "paid_prepaid",
  "paid_subscription",
];

/** Returns a message when a manifest declares a cost_class outside the enum; absent is not this rule's concern. */
export function invalidCostClass(manifest) {
  const v = manifest?.cost_class;
  if (v === undefined || v === null || v === "") return null;
  if (COST_CLASS_ENUM.includes(v)) return null;
  return `cost_class "${v}" is not one of ${COST_CLASS_ENUM.join(" | ")}`;
}

// Text a successful example never contains: it means the example was captured
// from a failed or stubbed call (the health-check input was a placeholder).
const FAILURE_PATTERNS = [
  /\bis not a valid\b/i,
  /\bnot a valid (?:sql|statement|query|url|input)\b/i,
  /\bunable to (?:optimi[sz]e|analy[sz]e|extract|determine|parse|generate|process)\b/i,
  /\binvalid input provided\b/i,
  /\bonly a test\b/i,
  /\btest_value\b/i,
  /\bplease provide (?:a|an|the)\b/i,
  /\bno (?:valid|actual|substantive) (?:content|data|text|contract|trace|transcript|posting)\b/i,
  /^N\/A$/,
];

/** Every string leaf of the example that reads like a failure, as "path: text". */
export function exampleFailureHits(example) {
  const hits = [];
  (function walk(v, path) {
    if (typeof v === "string") {
      if (FAILURE_PATTERNS.some((rx) => rx.test(v.trim()))) hits.push(`${path || "(root)"}: ${v.slice(0, 80)}`);
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
  })(example, "");
  return hits;
}
