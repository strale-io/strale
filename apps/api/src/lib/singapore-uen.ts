/**
 * Singapore's Unique Entity Number, in the formats ACRA issues. Shared by the
 * register tool and the status check, so both agree on what is a UEN.
 *
 *   Businesses:           NNNNNNNNX    (9 characters)
 *   Local companies:      YYYYNNNNNX   (10)
 *   Other entities:       TyyPQnnnnX, SyyPQnnnnX, RyyPQnnnnX (10)
 *   Foreign companies:    FNNNNNNNNX   (10)
 */
const UEN = "(?:\\d{8,9}|[A-Z]\\d{2}[A-Z]{2}\\d{4}|[A-Z]\\d{8})[A-Z]";
const UEN_RE = new RegExp(`^${UEN}$`);
const UEN_IN_TEXT_RE = new RegExp(`(?<![\\p{L}\\p{N}])${UEN}(?![\\p{L}\\p{N}])`, "gu");

/** The UEN when the whole text is one, give or take its label, spaces, dots, hyphens and case. */
export function asUen(text: string): string | null {
  const cleaned = text.trim().replace(/^UEN\b[\s:.#-]*/i, "").replace(/[\s.-]/g, "").toUpperCase();
  return UEN_RE.test(cleaned) ? cleaned : null;
}

/** The different UENs that stand as words of their own in a text. */
export function uensInText(text: string): string[] {
  return [...new Set(text.toUpperCase().match(UEN_IN_TEXT_RE) ?? [])];
}
