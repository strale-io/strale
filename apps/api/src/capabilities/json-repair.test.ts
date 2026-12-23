import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { outcomeFromError } from "../lib/execution-outcome.js";
import { MAX_DEPTH, MAX_RESULT_CHARS, formatJson, quoteUnsafeIntegers } from "./json-repair.js";

async function repair(json: string) {
  const handler = getExecutor("json-repair");
  if (!handler) throw new Error("json-repair not registered");
  return (await handler({ json })).output as {
    json: string;
    parsed: Record<string, unknown>;
    valid: boolean;
    fixes_applied: string[];
  };
}

describe("json-repair large integers (reported 2026-12-12)", () => {
  it("keeps every digit of an integer beyond 2^53 in the json text", async () => {
    const out = await repair('{"order_id":1234567890123456789,}');
    expect(out.json).toContain("1234567890123456789");
    expect(out.json).not.toContain("1234567890123456800");
    expect(JSON.parse(out.json.replace(/(\d{16,})/g, '"$1"'))).toEqual({ order_id: "1234567890123456789" });
  });

  it("returns the unsafe integer as an exact string in parsed and says so", async () => {
    const out = await repair('{"order_id":1234567890123456789,}');
    expect(out.parsed.order_id).toBe("1234567890123456789");
    expect(out.fixes_applied).toContain("Removed trailing commas");
    expect(out.fixes_applied.some((f) => f.includes("2^53"))).toBe(true);
  });

  it("leaves safe numbers, floats and digits inside strings alone", async () => {
    const out = await repair('{"a": 42, "b": -1.5e3, "c": "9999999999999999999", d: [9007199254740991]}');
    expect(out.parsed).toEqual({ a: 42, b: -1500, c: "9999999999999999999", d: [9007199254740991] });
    expect(out.fixes_applied.some((f) => f.includes("2^53"))).toBe(false);
  });
});

describe("formatJson", () => {
  it("matches JSON.stringify indentation for ordinary input", () => {
    const src = '{"name":"Te\\"st","v":[1,2,{"x":null}],"e":{},"l":[],"t":true}';
    expect(formatJson(src)).toBe(JSON.stringify(JSON.parse(src), null, 2));
  });
});

describe("json-repair bounds its result", () => {
  /** Lists in lists around one value, whole or cut off before the closing brackets. */
  const nested = (levels: number, value = "1", closed = true) => "[".repeat(levels) + value + (closed ? "]".repeat(levels) : "");
  const refusal = (json: string) => repair(json).then(() => { throw new Error("answered"); }, (err: unknown) => err as Error);

  it.each([["whole", true], ["cut off", false]])("repairs a %s document at the nesting limit", async (_label, closed) => {
    const out = await repair(nested(MAX_DEPTH, "1", closed));
    expect(out.json).toBe(JSON.stringify(JSON.parse(nested(MAX_DEPTH)), null, 2));
  });

  it.each([
    ["one level over the limit", nested(MAX_DEPTH + 1)],
    ["one level over the limit, cut off", nested(MAX_DEPTH + 1, "1", false)],
    ["objects over the limit", '{"a":'.repeat(MAX_DEPTH + 1) + "1"],
    ["far over the limit", nested(5_000)],
  ])("refuses a document nested %s, unbilled and as the caller's to change", async (_label, json) => {
    const err = await refusal(json);
    expect(err.message).toBe(`'json' must be nested at most ${MAX_DEPTH} levels deep.`);
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
  });

  it("refuses a document whose indented text is over the size limit, unbilled", async () => {
    const err = await refusal(nested(100, "0" + ",0".repeat(100_000)));
    expect(err.message).toBe("'json' must be smaller: indented, the repaired text is over 5,000,000 characters.");
    expect(outcomeFromError(err)).toMatchObject({ billable: false, fault: "caller", counts_against_capability: false });
  });

  it("repairs a large flat document, below the size limit", async () => {
    const out = await repair("[0" + ",0".repeat(200_000));
    expect(out.parsed).toHaveLength(200_001);
    expect(out.json.length).toBeLessThan(MAX_RESULT_CHARS);
  });
});

describe("quoteUnsafeIntegers", () => {
  it("quotes only integers outside strings that lose precision", () => {
    expect(quoteUnsafeIntegers('[-12345678901234567890,"123456789012345678901",1]')).toEqual({
      text: '["-12345678901234567890","123456789012345678901",1]',
      count: 1,
    });
  });
});
