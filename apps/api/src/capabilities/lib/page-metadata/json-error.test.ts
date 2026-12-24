import { describe, expect, it } from "vitest";
import { withoutBreaks } from "./breaks.js";
import { findJsonError as reading, JSON_REASONS } from "./json-error.js";

const findJsonError = (text: string) => withoutBreaks(reading(text));

const valid = (text: string) => { try { JSON.parse(text); return true; } catch { return false; } };

describe("findJsonError", () => {
  it.each([
    ["", "empty", 1, 1], ["  \n ", "empty", 2, 2], ['{"a":1', "ends_early", 1, 7], ['{"a":"b', "ends_early", 1, 8],
    ['{"a":1,}', "trailing_comma", 1, 8], ["[1,]", "trailing_comma", 1, 4], ['{\n  "a": 1\n  "b": 2}', "comma", 3, 3],
    ["{a:1}", "name", 1, 2], ['{"a" 1}', "colon", 1, 6], ['{"a": x}', "value", 1, 7], ['{"a":"x\ny"}', "control", 1, 8],
    ['{"a":"\\x"}', "escape", 1, 7], ["{} {}", "extra", 1, 4], ["{};", "extra", 1, 3], ["01", "extra", 1, 2],
  ] as const)("%j: %s at %i:%i", (text, reason, line, column) => {
    expect(findJsonError(text)).toEqual({ reason: JSON_REASONS[reason], line, column });
  });

  it("agrees with JSON.parse on whether a text is valid, on 200,000 generated texts", { timeout: 120_000 }, () => {
    const pieces = ["{", "}", "[", "]", ",", ":", '"a"', '"', "\\", "\\n", "\\u00e9", "\\u12", "1", "-", "0", ".5", "e+3", "true", "null", "nul", " ", "\n", "\u00a0", '"a":1', "{}", "[]"];
    let seed = 7;
    const next = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    let good = 0;
    for (let i = 0; i < 200_000; i++) {
      let text = "";
      for (let j = 1 + next(7); j > 0; j--) text += pieces[next(pieces.length)];
      if (i % 3 === 0) text = `[${text}]`;
      if (i % 3 === 1) text = `{"k":${text}}`;
      const ok = valid(text);
      if (ok) good++;
      if ((findJsonError(text) === null) !== ok) expect({ text, error: findJsonError(text) }).toEqual({ text, valid: ok });
    }
    expect(good).toBeGreaterThan(2_000);
  });

  it("never repeats the page's text", () => {
    expect(JSON.stringify(findJsonError('{"a": SECRET-LOOKING}'))).not.toContain("SECRET");
  });
});
