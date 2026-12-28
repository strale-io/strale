import { inputRefusal } from "../../lib/capability-refusal.js";
import { printJson } from "../../lib/json-shape.js";

/**
 * A caller's text, read whole or refused: cutting it would sell an answer about
 * part of it as an answer about all of it. Spaces around it do not count, and are
 * dropped when they would take it over the limit.
 */
export function wholeText(value: string, maxChars: number, field: string, what: string): string {
  const length = value.trim().length;
  if (length > maxChars) {
    throw inputRefusal(
      `'${field}' must be ${maxChars} characters or less, and ${what} sent is ${length}. Shorten it, or send the part you need.`,
      field,
      `Send '${field}' with ${maxChars} characters or less: shorten it, or send only the part you need.`,
    );
  }
  return value.length > maxChars ? value.trim() : value;
}

/** A caller's object as JSON, indented when that fits and compact when only that does. */
export function wholeJson(value: unknown, maxChars: number, field: string): string {
  const indented = printJson(value);
  return indented.length <= maxChars ? indented : wholeText(JSON.stringify(value), maxChars, field, "the JSON");
}
