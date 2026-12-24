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

/** Null and blank text are how clients send a field they have nothing for. */
export const isSent = (value: unknown): boolean => value !== undefined && value !== null && !(typeof value === "string" && !value.trim());

/** What a number field held, for a refusal. */
export function shownValue(value: unknown): string {
  if (typeof value !== "string" && typeof value !== "number") return "a value that is neither text nor a number";
  const text = String(value).trim();
  return `"${text.length > 80 ? `${text.slice(0, 80)}…` : text}"`;
}

/** Words that say the digits after them are another number than a company's. */
const OTHER_USE_RE = new RegExp(
  "(?<![\\p{L}\\d])(?:acc|acct|accounts?|a ?/ ?c|utr|vat|paye|tax|customer|client|order|p\\.?o\\.?|invoice|inv|ref|reference|job|policy|sort ?code|phone|telephone|tel|mobile|fax)" +
    "[ .:#()-]*(?:(?:registration|registered|reg|reference|ref|number|nummer|no|nr|n°|id|code|is)[ .:#()-]*){0,3}$",
  "iu",
);
/** Whether the text right before some digits says that they are a bank account, a tax reference, a phone number and the like. */
export const saysOtherNumber = (before: string): boolean => OTHER_USE_RE.test(before);

/** Whether eight digits are a day of the years 1800 to 2099, written ddmmyyyy or yyyymmdd. */
export function isDayInDigits(digits: string): boolean {
  const [, d, m, y] = digits.match(/^(\d\d)(\d\d)((?:1[89]|20)\d\d)$/) ?? [];
  const [, y2, m2, d2] = digits.match(/^((?:1[89]|20)\d\d)(\d\d)(\d\d)$/) ?? [];
  return ([[y, m, d], [y2, m2, d2]] as const).some(([year, month, day]) => {
    if (!year) return false;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    return date.getUTCMonth() === Number(month) - 1 && date.getUTCDate() === Number(day);
  });
}
