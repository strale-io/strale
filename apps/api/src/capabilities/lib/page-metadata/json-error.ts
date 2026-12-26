/**
 * Says where a text stops being JSON, and why, in fixed words. JSON.parse says
 * so too, but its message quotes the page, and its wording changes with the
 * runtime. One pass and no recursion, so a hostile block costs its length.
 */
import type { Reading } from "./breaks.js";

export interface JsonError { reason: string; line: number; column: number }

export const JSON_REASONS = {
  empty: "The block is empty.",
  ends_early: "The text ends before the JSON is complete.",
  value: "A value was expected here.",
  name: "A property name in double quotes was expected here.",
  colon: "A colon was expected after the property name.",
  comma: "A comma or a closing bracket was expected here.",
  trailing_comma: "There is a comma before a closing bracket.",
  control: "A line break or another control character inside a quoted text is not escaped.",
  escape: "The backslash is not followed by a valid escape.",
  extra: "There is more text after the end of the JSON.",
} as const;

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const PLAIN = /[^"\\\u0000-\u001f]*/y;
const ESCAPE = /\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})/y;
const SPACE = /[ \t\n\r]*/y;

/** The first error in `text`, or null when it is valid JSON. */
export function* findJsonError(text: string): Reading<JsonError | null> {
  let at = 0;
  const run = (pattern: RegExp): number => {
    pattern.lastIndex = at;
    const length = pattern.exec(text)?.[0].length ?? 0;
    at += length;
    return length;
  };
  const failed = (reason: keyof typeof JSON_REASONS): JsonError => {
    const before = text.slice(0, at);
    const lines = before.split(/\r\n|\r|\n/);
    return { reason: JSON_REASONS[at >= text.length && reason !== "empty" ? "ends_early" : reason], line: lines.length, column: lines.at(-1)!.length + 1 };
  };
  /** Reads a quoted text from its opening quote. */
  const quoted = (): JsonError | null => {
    at++;
    for (;;) {
      run(PLAIN);
      if (text[at] === '"') { at++; return null; }
      if (text[at] === "\\") {
        if (run(ESCAPE)) continue;
        return failed("escape");
      }
      return failed("control");
    }
  };

  /** Open brackets; true for an object. */
  const open: boolean[] = [];
  let expect: "value" | "value_or_end" | "name" | "name_or_end" | "after" = "value";
  let afterComma = false;
  run(SPACE);
  if (at >= text.length) return failed("empty");
  for (let count = 1; ; count++) {
    if (count % 5_000 === 0) yield;
    run(SPACE);
    const c = text[at];
    if (expect === "after") {
      if (open.length === 0) return c === undefined ? null : failed("extra");
      const inObject = open.at(-1)!;
      if (c === ",") {
        at++;
        afterComma = true;
        expect = inObject ? "name" : "value";
        continue;
      }
      if (c !== (inObject ? "}" : "]")) return failed("comma");
      at++;
      open.pop();
      continue;
    }
    if (afterComma && (c === "}" || c === "]")) return failed("trailing_comma");
    afterComma = false;
    if (expect === "name" || expect === "name_or_end") {
      if (c === "}" && expect === "name_or_end") { at++; open.pop(); expect = "after"; continue; }
      if (c !== '"') return failed("name");
      const error = quoted();
      if (error) return error;
      run(SPACE);
      if (text[at] !== ":") return failed("colon");
      at++;
      expect = "value";
      continue;
    }
    if (c === "]" && expect === "value_or_end") { at++; open.pop(); expect = "after"; continue; }
    if (c === "{" || c === "[") {
      at++;
      open.push(c === "{");
      expect = c === "{" ? "name_or_end" : "value_or_end";
      continue;
    }
    if (c === '"') {
      const error = quoted();
      if (error) return error;
    } else {
      const word = ["true", "false", "null"].find((w) => text.startsWith(w, at));
      if (word) at += word.length;
      else if (!run(NUMBER)) return failed("value");
    }
    expect = "after";
  }
}
