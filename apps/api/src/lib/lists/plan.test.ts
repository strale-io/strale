/**
 * The files people really have: what is read from them, what is refused and in
 * which words, and what the download looks like in a spreadsheet.
 */
import { describe, expect, it } from "vitest";
import { decodeFile, neutraliseFormula, parseTable, writeTable } from "./csv.js";
import { CHECK_A_LIST_LIVE, LIST_MAX_ROWS, listTool } from "./config.js";
import { settlementFor } from "./runner.js";
import { planList, renderList, type ItemAnswer, type ListPlan } from "./plan.js";

const email = listTool("email")!;
const iban = listTool("iban")!;
const website = listTool("website")!;
const utf8 = (s: string) => new TextEncoder().encode(s);

function textOf(bytes: Uint8Array): string {
  const d = decodeFile(bytes);
  if (!d.ok) throw new Error(d.problem);
  return d.text;
}
function plan(text: string, tool = email, wanted?: string): ListPlan {
  const p = planList(text, tool, wanted);
  if (!p.ok) throw new Error(p.problem);
  return p;
}
const problem = (text: string, tool = email, wanted?: string) => {
  const p = planList(text, tool, wanted);
  return p.ok ? null : p;
};
const known = (p: ListPlan) => ({ delimiter: p.delimiter, hasHeader: p.hasHeader, column: p.column });
const done = (...cells: string[]): ItemAnswer => ({ state: "done", cells, error: null, checkedAt: "2027-01-01 10:00:00" });

it("is switched off", () => {
  expect(CHECK_A_LIST_LIVE).toBe(0);
});

describe("reading a file", () => {
  it("reads UTF-8 with and without a byte order mark, UTF-16 and Windows-1252", () => {
    expect(textOf(utf8("\uFEFFnamn,epost\nÅsa,a@b.se"))).toBe("namn,epost\nÅsa,a@b.se");
    const wide = "namn\tepost\nÅsa\ta@b.se";
    const le = new Uint8Array(2 + wide.length * 2);
    le.set([0xff, 0xfe]);
    [...wide].forEach((ch, i) => le.set([ch.charCodeAt(0) & 0xff, ch.charCodeAt(0) >> 8], 2 + i * 2));
    expect(textOf(le)).toBe(wide);
    expect(textOf(new Uint8Array([0xc5, 0x73, 0x61, 0x3b, 0x61, 0x40, 0x62, 0x2e, 0x73, 0x65]))).toBe("Åsa;a@b.se");
  });

  it("refuses a workbook, a picture and an empty file in words that say what to do", () => {
    const refusal = (b: Uint8Array) => { const d = decodeFile(b); return d.ok ? null : d.problem; };
    expect(refusal(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0]))).toContain("save or download the sheet as CSV");
    expect(refusal(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]))).toContain("not a CSV file");
    expect(refusal(utf8("%PDF-1.7\n"))).toContain("not a CSV file");
    expect(refusal(new Uint8Array())).toBe("The file is empty.");
    expect(refusal(utf8("\uFEFF \r\n\r\n"))).toBe("The file is empty.");
  });

  it("finds the separator, also when commas stand inside the cells, and obeys Excel's sep= line", () => {
    expect(plan("Name;Email\r\n\"Berg, Åsa\";a@b.se\r\nOlle;o@b.se\r\n").delimiter).toBe(";");
    expect(plan("Name\tEmail\nA\ta@b.se\n").delimiter).toBe("\t");
    const sep = plan("sep=;\r\nName;Email\r\nA;a@b.se\r\n");
    expect([sep.delimiter, sep.columnNames, sep.rowCount]).toEqual([";", ["Name", "Email"], 1]);
  });

  it("keeps quoted line breaks and doubled quotes inside one cell, and names the line of a quote left open", () => {
    const t = parseTable('a,b\n"x\ny","say ""hi"""\n');
    expect(t.ok && t.rows[1]).toEqual(["x\ny", 'say "hi"']);
    expect(problem('Name,Email\nA,a@b.se\n"B,b@b.se\nC,c@b.se\n')!.problem).toContain("opened on line 3");
  });
});

describe("what will be checked", () => {
  it("checks a duplicate once, whatever its case, spacing or spelling", () => {
    const p = plan("email\na@b.se\nA@B.se \n\n c@d.se\na@b.se\n");
    expect([p.rowCount, p.valueRows, p.values]).toEqual([4, 4, ["a@b.se", "c@d.se"]]);
    expect(plan("iban\nSE45 5000 0000 0583 9825 7466\nse4550000000058398257466\n", iban).values).toEqual(["SE4550000000058398257466"]);
    expect(plan("site\nexample.com\nhttps://example.com/\nhttps://EXAMPLE.com/#top\n", website).values).toHaveLength(1);
  });

  it("does not count blank rows or rows with an empty cell as checks", () => {
    const p = plan("name,email\nA,a@b.se\n,\n\nB,\nC,c@d.se\n");
    expect([p.rowCount, p.valueRows, p.values.length]).toEqual([3, 2, 2]);
  });

  it("loses no row of a file without a header", () => {
    const p = plan("a@b.se\nc@d.se");
    expect([p.hasHeader, p.values.length, p.columnNames]).toEqual([false, 2, ["Column 1"]]);
    // The first value is badly written, and is still a value.
    expect(plan("a@b\nc@d.se").values).toEqual(["a@b", "c@d.se"]);
  });

  it("finds the column by its cells, and by its header when two fit", () => {
    expect(plan("id,who\n1,a@b.se\n2,c@d.se").column).toBe(1);
    expect(plan("Owner,Email\no@x.se,a@b.se\no@x.se,c@d.se").column).toBe(1);
  });

  it("takes a column by name or number, and answers a wrong one with the names there are", () => {
    expect(plan("Owner,Email\no@x.se,a@b.se", email, "owner").column).toBe(0);
    expect(plan("Owner,Email\no@x.se,a@b.se", email, "2").column).toBe(1);
    expect(problem("Owner,Email\no@x.se,a@b.se", email, "Phone")).toMatchObject({ columns: ["Owner", "Email"] });
    expect(problem("Name,Email\nA,a@b.se", email, "Name")!.problem).toBe("Nothing in the column “Name” looks like an email address. Choose another column.");
    expect(problem("Name,Email\nA,a@b.se", iban)).toMatchObject({ columns: ["Name", "Email"] });
  });

  it("refuses more rows than the limit and a header alone", () => {
    const rows = (n: number) => `email\n${Array.from({ length: n }, (_, i) => `u${i}@b.se`).join("\n")}`;
    expect(plan(rows(LIST_MAX_ROWS)).values).toHaveLength(LIST_MAX_ROWS);
    expect(problem(rows(LIST_MAX_ROWS + 1))!.problem).toContain("The file has 1,001 rows. A list can have at most 1,000.");
    expect(problem("Name,Email\n", email, "Email")!.problem).toBe("The file has a header but no rows.");
  });

  it("says how many values do not look right, without refusing them", () => {
    expect(plan("email\na@b.se\nnot an address\n")).toMatchObject({ unlikely: 1, values: ["a@b.se", "not an address"] });
  });
});

describe("the download", () => {
  it("is the same file with the answers added, duplicates filled in both places", () => {
    const text = "Name;Email\r\nÅsa;a@b.se\r\nOlle;A@b.se\r\nTom;\r\nPer;p@q.se\r\nEva;e@f.se\r\n";
    const p = plan(text);
    const out = renderList(text, email, known(p), new Map<string, ItemAnswer>([
      ["a@b.se", done("Domain accepts email", "", "No", "")],
      ["p@q.se", { state: "failed", cells: null, error: "The lookup timed out.", checkedAt: null }],
      ["e@f.se", { state: "queued", cells: null, error: null, checkedAt: null }],
    ]));
    expect(out.startsWith("\uFEFF")).toBe(true);
    expect(out.slice(1).split("\r\n")).toEqual([
      "Name;Email;Strale result;Strale reason;Strale shared inbox;Strale did you mean;Strale checked at (UTC)",
      "Åsa;a@b.se;Domain accepts email;;No;;2027-01-01 10:00:00",
      "Olle;A@b.se;Domain accepts email;;No;;2027-01-01 10:00:00",
      "Tom;;Not checked;The cell is empty.;;;",
      "Per;p@q.se;Could not be checked;The lookup timed out. Not charged.;;;",
      "Eva;e@f.se;Not checked;The list stopped before this row.;;;",
      "",
    ]);
  });

  it("keeps blank rows in place and gives a file without a header one", () => {
    const text = "a@b.se\n\nc@d.se\n";
    const rows = renderList(text, email, known(plan(text)), new Map()).slice(1).split("\r\n");
    expect(rows[0]).toMatch(/^Column 1,Strale result,/);
    expect(rows[2]).toBe(",,,,,");
  });

  it("opens no cell as a formula, whether it came with the file or with an answer", () => {
    for (const bad of ["=1+1", "+cmd|' /C calc'!A0", "-2+3", "@SUM(A1)", " =1", "\t=1", "\uFF1D1+1", "\r=1"]) expect(neutraliseFormula(bad)).toBe(`'${bad}`);
    for (const fine of ["-12.50", "+46 70 123 45 67", "-3,5%", "a@b.se", "", "1=1"]) expect(neutraliseFormula(fine)).toBe(fine);
    expect(writeTable([["=HYPERLINK(\"http://x\";\"y\")"]], ",")).toBe("\uFEFF\"'=HYPERLINK(\"\"http://x\"\";\"\"y\"\")\"\r\n");
    const text = "=evil(),email\nx,a@b.se\n";
    const out = renderList(text, email, known(plan(text)), new Map([["a@b.se", done("=cmd()", "", "", "")]]));
    for (const row of parseTable(out.slice(1)).ok ? (parseTable(out.slice(1)) as { rows: string[][] }).rows : []) {
      for (const cell of row) expect(cell).not.toMatch(/^[=+\-@]/);
    }
  });
});

describe("the words for an answer", () => {
  it("never says a mailbox exists", () => {
    expect(email.cells({ format_valid: true, has_mx_records: true, is_disposable: false, is_role_address: true })).toEqual(["Domain accepts email", "", "Yes", ""]);
    expect(email.cells({ format_valid: false })[0]).toBe("Not valid");
    expect(email.cells({ format_valid: true, has_mx_records: false, did_you_mean: "a@gmail.com" })).toEqual(["Not valid", "The domain has no mail server.", "No", "a@gmail.com"]);
    expect(email.cells({ format_valid: true, has_mx_records: true, is_disposable: true })[0]).toBe("Disposable");
  });
  it("says in plain words that nobody answered, and keeps the tool's own words for a bad address", () => {
    const failed = (error: string) => settlementFor({ httpStatus: 500, body: { error_code: "execution_failed", message: "The capability failed to execute. You were not charged.", details: { error } } }, website);
    expect(failed("external service unavailable: website a.se: URL did not answer, the site refused the connection; retry later.")).toMatchObject({ kind: "failed", error: "The website did not answer." });
    expect(failed("Invalid URL format")).toMatchObject({ kind: "failed", error: "Invalid URL format." });
  });

  it("has a cell for every column", () => {
    for (const t of [email, iban, website]) expect(t.cells({})).toHaveLength(t.columns.length);
  });
});
