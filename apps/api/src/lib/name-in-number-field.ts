/**
 * Company tools whose number field has also promised to take a company name.
 * These tell a name from a value that stands for "nothing", and from a number
 * that was written wrong. Neither may be looked up as a name: a register can
 * hold a company that is called so.
 */

/** Compared with the whole value, so "TBC Limited" is a name. A closed list: words that are also ordinary names stay out of it. */
const PLACEHOLDERS: ReadonlySet<string> = new Set([
  "", "unknown", "n a", "na", "none", "null", "nil", "undefined", "tbc", "tbd", "xxx", "pending", "not available", "not applicable",
  "not known", "not provided", "test",
]);

/** Whether the whole value says that there is none: "N/A", "unknown", "<null>", "-". */
export const isPlaceholder = (value: string): boolean =>
  PLACEHOLDERS.has(value.toLowerCase().replace(/[\s/\\._\-–—<>()[\]{}"'?*]+/g, " ").trim());

const count = (value: string, what: RegExp) => value.match(what)?.length ?? 0;

/**
 * Whether a value without a valid number still looks like one ("2065",
 * "SC1234", "#"): no letters, or digits and no word of four letters and either
 * fewer than three letters or fewer letters than digits. `hasLegalForm` settles
 * it: "1066 Ltd" is a name.
 */
export function looksLikeNumber(value: string, hasLegalForm: boolean): boolean {
  const letters = count(value, /\p{L}/gu);
  const digits = count(value, /\d/g);
  if (letters === 0) return true;
  if (digits === 0 || hasLegalForm || /\p{L}{4}/u.test(value)) return false;
  return letters < 3 || letters < digits;
}
