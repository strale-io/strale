import { describe, expect, it } from "vitest";
import { getExecutor } from "./index.js";
import { formatJson, quoteUnsafeIntegers } from "./json-repair.js";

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

describe("quoteUnsafeIntegers", () => {
  it("quotes only integers outside strings that lose precision", () => {
    expect(quoteUnsafeIntegers('[-12345678901234567890,"123456789012345678901",1]')).toEqual({
      text: '["-12345678901234567890","123456789012345678901",1]',
      count: 1,
    });
  });
});
