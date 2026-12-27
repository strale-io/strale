/** One CSV reader for the tools that take caller CSV. */
import { describe, expect, it } from "vitest";
import "./csv-to-json.js";
import "./csv-clean.js";
import "./schema-infer.js";
import { getDirectExecutor } from "./index.js";
import { CapabilityRefusalError } from "../lib/capability-refusal.js";

const run = async (slug: string, input: Record<string, unknown>) =>
  (await getDirectExecutor(slug)!(input)).output as Record<string, any>;
const toJson = (csv_string: string, extra: Record<string, unknown> = {}) => run("csv-to-json", { csv_string, ...extra });

describe("csv-to-json reads RFC 4180", () => {
  it("doubled quotes and line breaks inside quotes", async () => {
    const out = await toJson('a,b\n"say ""hi""","line one\nline two"\n3,4');
    expect(out.data).toEqual([{ a: 'say "hi"', b: "line one\nline two" }, { a: 3, b: 4 }]);
  });

  it("CR, CRLF, a BOM and spaces around quoted fields", async () => {
    for (const nl of ["\r", "\r\n", "\n"]) {
      const out = await toJson(`\uFEFFa,b${nl}  "x, y"  ,2${nl}${nl}z,3${nl}`);
      expect(out.columns).toEqual(["a", "b"]);
      expect(out.data).toEqual([{ a: "x, y", b: 2 }, { a: "z", b: 3 }]);
    }
  });

  it("a quote in the middle of a field is an ordinary character", async () => {
    expect((await toJson('size,n\n5" pipe,2')).data).toEqual([{ size: '5" pipe', n: 2 }]);
  });

  it("keeps as text what a number would change", async () => {
    const out = await toJson("a,b,c,d,e,f,g,h\n01234,12345678901234567890,0.1234567890123456789,1.10,42,-7.5,\"123\",TRUE");
    expect(out.data[0]).toEqual({
      a: "01234", b: "12345678901234567890", c: "0.1234567890123456789",
      d: 1.1, e: 42, f: -7.5, g: 123, h: true,
    });
    expect((await toJson("a,b,c\n00.5,0.50000000000000000000,0.0000001")).data[0]).toEqual({ a: "00.5", b: 0.5, c: 1e-7 });
  });

  it("columns called __proto__ or constructor are ordinary columns", async () => {
    const out = await toJson("__proto__,constructor,toString\n1,2,3");
    expect(JSON.stringify(out.data)).toBe('[{"__proto__":1,"constructor":2,"toString":3}]');
  });

  it("keeps both of two columns with the same name", async () => {
    const out = await toJson("a,a,a_2,a\n1,2,3,4");
    expect(out.columns).toEqual(["a", "a_3", "a_2", "a_4"]);
    expect(out.data).toEqual([{ a: 1, a_3: 2, a_2: 3, a_4: 4 }]);
  });

  it("finds the delimiter outside quotes, over the first records", async () => {
    expect((await toJson('"a;b;c",d\n1,2')).detected_delimiter).toBe(",");
    expect((await toJson("price, incl. VAT, SEK;qty\n10;2\n11;3")).detected_delimiter).toBe(";");
    expect((await toJson("notes\nx;y")).data).toEqual([{ notes: "x;y" }]);
  });

  it("refuses an unclosed quote and names the line", async () => {
    for (const [csv, line] of [['a,b\n1,2\n3,"four\n5,6', 3], ['\n\na\n"x', 4], ['a,b\n"12 inch,1\nfoo,"bar",2', 2]] as const) {
      const error = await toJson(csv).then(() => undefined, (e: unknown) => e as Error);
      expect(error).toBeInstanceOf(CapabilityRefusalError);
      expect(error!.message).toContain(`line ${line}`);
    }
  });
});

describe("csv-clean", () => {
  it("keeps quotes, line breaks and a quote in mid-field", async () => {
    const out = await run("csv-clean", { csv: 'a,b\r\n5" pipe,"x\r\ny"\r\n"say ""hi""",2' });
    expect(out.csv).toBe('a,b\n"5"" pipe","x\ny"\n"say ""hi""",2');
  });

  it("answers an unclosed quote as before", async () => {
    const out = await run("csv-clean", { csv: 'a,b\n1,"two\n3,4' });
    expect(out).toMatchObject({ csv: 'a,b\n1,"two\n3,4"', row_count: 2 });
  });

  it("finds the delimiter below a title line", async () => {
    expect((await run("csv-clean", { csv: "Report\na;b\n1;2" })).detected_delimiter).toBe(";");
  });
});

describe("schema-infer reads the same CSV", () => {
  it("line breaks and doubled quotes stay inside their field", async () => {
    const out = await run("schema-infer", { data: 'a,b\n"x;\ny","say ""hi"""' });
    expect(out.total_rows).toBe(1);
    expect(out.fields.map((f: { sample_values: unknown[] }) => f.sample_values[0])).toEqual(["x;\ny", 'say "hi"']);
  });
});
