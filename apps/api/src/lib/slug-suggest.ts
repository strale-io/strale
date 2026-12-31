/**
 * "Did you mean" for a slug that names nothing.
 *
 * An agent that guesses `email-validator` for `email-validate` should be told
 * the slug does not exist and offered the near miss, not refused for payment.
 * Pure and cheap: a bounded edit distance (the search engine's own) over the
 * slugs the caller passes in, then shared hyphen-separated words as a fallback
 * for reordered names (`company-data-sweden` → `swedish-company-data`).
 *
 * The caller decides which slugs are eligible. Pass only slugs that are safe
 * to show (active, visible, servable): this function never filters.
 */
import { editDistance } from "./search/keyword.js";

const MAX_INPUT_CHARS = 100;

function words(slug: string): string[] {
  return slug.split(/[-_\s]+/).filter((w) => w.length >= 3);
}

function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  // validate / validator, swedish / sweden: same first four letters.
  return a.length >= 4 && b.length >= 4 && a.slice(0, 4) === b.slice(0, 4);
}

export function closestSlugs(input: string, candidates: readonly string[], limit = 3): string[] {
  const query = input.trim().toLowerCase().slice(0, MAX_INPUT_CHARS);
  if (!query || limit <= 0) return [];
  const maxDistance = Math.max(2, Math.ceil(query.length * 0.34));
  const queryWords = words(query);

  const scored: Array<{ slug: string; tier: number; key: number }> = [];
  for (const slug of new Set(candidates)) {
    if (slug === input.trim()) continue;
    const distance = editDistance(query, slug, maxDistance);
    if (distance <= maxDistance) {
      scored.push({ slug, tier: 0, key: distance });
      continue;
    }
    const slugWords = words(slug);
    const shared = queryWords.filter((q) => slugWords.some((s) => sameWord(q, s))).length;
    if (shared > 0) scored.push({ slug, tier: 1, key: -shared });
  }

  scored.sort((a, b) => a.tier - b.tier || a.key - b.key || a.slug.localeCompare(b.slug));
  return scored.slice(0, limit).map((s) => s.slug);
}

/** The `fix` sentence for an unknown slug: the near misses first, then what else to do. */
export function didYouMeanFix(didYouMean: readonly string[], otherwise: string): string {
  return didYouMean.length
    ? `Did you mean ${didYouMean.map((s) => `'${s}'`).join(", ")}? Otherwise ${otherwise}`
    : otherwise.charAt(0).toUpperCase() + otherwise.slice(1);
}
