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
      a: "01234", b: "12345678901234567890", c: 0.12345678901234568,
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

describe("the delimiter, with the other one inside cells", () => {
  const found = async (csv: string) => (await toJson(csv)).detected_delimiter;

  it.each([
    "Name;Price, SEK\nA;1,50\nB;2,00",
    "Pris, kr;Antal\n1,50;2\n3,00;4",
    "Artikel;Pris (kr, inkl. moms)\nA;12,50\nB;9,90",
    "Name;Price, SEK;Note\nA;1,50\nB;2,00;x",
    "Namn;Adress, ort, land;Pris, kr\nA;Storgatan 1, Lund, SE;1,50",
    "Artikel;Beskrivning, kort, lang;Pris\nA;rod, stor, tung;1,50\nB;bla, liten, latt;2,50",
    "Bezeichnung;Preis, netto\nSchraube;0,05\nMutter;0,02",
    "Datum;Betrag, EUR;Verwendungszweck\n01.02.2026;-12,00;Miete, Januar\n02.02.2026;5,00;Gutschrift",
    "Nachname, Vorname;Ort\nMuller, Hans;Koln\nSchmidt, Eva;Bonn",
    "Kund;Belopp\nAndersson, Bo;1 234,50\nEk, Anna;99",
  ])("semicolon: %s", async (csv) => {
    expect(await found(csv)).toBe(";");
  });

  it.each([
    "name,tags\nbob,a;b\nann,c;d",
    "name,note\nbob,hello; world\nann,x",
    "id,roles; groups,name\n1,a;b,x\n2,c;d,y",
    "id,a;b,c\n1,2,3",
    "name, tags\nbob, a;b\nann, c;d",
    "sku,description,price\n1,red; large,5\n2,blue; small,6",
    '"Last; First",age\n"Ek; Anna",40',
    "email,cc\na@x.se,b@x.se;c@x.se\nd@x.se,e@x.se;f@x.se",
    "css,selector\ncolor:red;,a\nmargin:0;,b",
    "a,b,c\n1,2;3,4\n5,6;7,8",
  ])("comma: %s", async (csv) => {
    expect(await found(csv)).toBe(",");
  });

  it("reads the decimal comma file whole", async () => {
    expect((await toJson("Name;Price, SEK\nA;1,50\nB;2,00")).data[0]).toEqual({ Name: "A", "Price, SEK": "1,50" });
  });
});

describe("quotes inside a quoted field", () => {
  it.each([
    [String.raw`"John "JJ" Smith, Jr",3`, 'John "JJ" Smith, Jr'],
    [String.raw`"p, \"q\", r",3`, 'p, "q", r'],
    [String.raw`"say \"hi\"",3`, 'say "hi"'],
    [String.raw`"5\" pipe",3`, '5" pipe'],
    [String.raw`"a \""b\""",3`, String.raw`a \"b\"`],
    [String.raw`"C:\dir\",3`, "C:\\dir\\"],
    [String.raw`"a" b,3`, "a b"],
  ])("%s keeps its second column", async (line, name) => {
    for (const tail of ["", "\nx,4"]) {
      expect((await toJson(`name,n\n${line}${tail}`)).data[0]).toEqual({ name, n: 3 });
    }
  });

  it("does not run into the next quoted field", async () => {
    expect((await toJson('a,b\n"x" y,"z"')).data).toEqual([{ a: "x y", b: "z" }]);
  });

  it("csv-clean repairs them", async () => {
    const out = await run("csv-clean", { csv: String.raw`name,n` + "\n" + String.raw`"John "JJ" Smith, Jr",3` + "\n" + String.raw`"p, \"q\", r",4` });
    expect(out.csv).toBe('name,n\n"John ""JJ"" Smith, Jr",3\n"p, ""q"", r",4');
  });

  it("stays linear on lines full of stray quotes", async () => {
    for (const piece of ['"a"b,', '"a\\"b,', '\\"', '"a"b ,   ']) {
      const started = performance.now();
      await toJson(`h,i\n"${piece.repeat(100_000)}`).catch((e) => expect(e).toBeInstanceOf(CapabilityRefusalError));
      expect(performance.now() - started).toBeLessThan(3_000);
    }
  }, 30_000);
});

describe("numbers", () => {
  it("keeps long decimals as numbers, long whole numbers and leading zeros as text", async () => {
    const out = await toJson("a,b,c,d\n12.3333333333333333,12345678901234567890,007,12345678901234567890.5");
    expect(out.data[0]).toEqual({ a: 12.333333333333334, b: "12345678901234567890", c: "007", d: "12345678901234567890.5" });
  });
});

describe("csv-clean title lines", () => {
  const TABLE = "name;qty;price\nA;1;2\nB;2;3";
  it.each([
    "Sales report, Q1 2026",
    "Sales,Q1",
    "Report, 2026, final\n",
    "Sales, Q1\nRegion: North, South",
    "Export, all\n\nGenerated 2026-01-01",
    '"Sales, Q1"',
  ])("%s", async (title) => {
    const out = await run("csv-clean", { csv: `${title}\n${TABLE}` });
    expect(out.detected_delimiter).toBe(";");
    expect(out.csv.split("\n").slice(-3)).toEqual(["name,qty,price", "A,1,2", "B,2,3"]);
  });

  it("a title above rows with decimal commas", async () => {
    const out = await run("csv-clean", { csv: "Sales,Q1\nname;price\nA;1,50\nB;2,00" });
    expect(out.detected_delimiter).toBe(";");
  });
});

describe("schema-infer reads the same CSV", () => {
  it("line breaks and doubled quotes stay inside their field", async () => {
    const out = await run("schema-infer", { data: 'a,b\n"x;\ny","say ""hi"""' });
    expect(out.total_rows).toBe(1);
    expect(out.fields.map((f: { sample_values: unknown[] }) => f.sample_values[0])).toEqual(["x;\ny", 'say "hi"']);
  });
});
