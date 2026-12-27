import { inputRefusal } from "../../lib/capability-refusal.js";

/**
 * A caller's text, read whole or refused: cutting it would sell an answer about
 * part of it as an answer about all of it. Spaces around it do not count, and are
 * dropped when they would take it over the limit.
 */
export function wholeText(value: string, maxChars: number, field: string, what: string): string {
  const length = value.trim().length;
  if (length > maxChars) {
    throw inputRefusal(
      `'${field}' must be ${maxChars} characters or less, and ${what} sent is ${length}. Split it and send one part per call.`,
      field,
      `Send '${field}' in parts of ${maxChars} characters or less, one part per call.`,
    );
  }
  return value.length > maxChars ? value.trim() : value;
}
