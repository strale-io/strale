/**
 * The files people really have: what is read from them, what is refused and in
 * which words, and what the download looks like in a spreadsheet.
 */
import { describe, expect, it } from "vitest";
import { decodeFile, neutraliseFormula, parseTable, writeTable } from "./csv.js";
import { CHECK_A_LIST_LIVE, LIST_CHECKS, LIST_MAX_COLUMNS, LIST_MAX_FILE_BYTES, LIST_MAX_ROWS, LIST_MAX_VALUE_CHARS, listToolBySlug, listTools, type ListTool } from "./config.js";
import { settlementFor } from "./runner.js";
import { answerIsNotKept } from "../not-kept-outputs.js";
import { planList, renderList, type ItemAnswer, type ListPlan } from "./plan.js";

const [email, emailGroups] = listTools("email") as [ListTool, ListTool];
const iban = listToolBySlug("iban-validate")!;
const website = listToolBySlug("url-health-check")!;
const cellsOf = (tool: ListTool, output: Record<string, unknown>) => (tool.answers(output, ["a@b.se"])[0] as { cells: string[] }).cells;
const read = (text: string) => {
  const t = parseTable(text, { rows: 100, columns: 100, tooMany: { rows: "", columns: "" } });
  if (!t.ok) throw new Error(t.problem);
  return t.rows;
};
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

it("is switched on", () => {
  expect(CHECK_A_LIST_LIVE).toBe(1);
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
    expect(read('a,b\n"x\ny","say ""hi"""\n')[1]).toEqual(["x\ny", 'say "hi"']);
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
    expect(problem(rows(LIST_MAX_ROWS + 1))!.problem).toContain("The file has more than 1,000 rows. A list can have at most 1,000, blank rows included.");
    // No header, so every line is a row.
    expect(problem(rows(LIST_MAX_ROWS + 1).slice("email\n".length))!.problem).toContain("more than 1,000 rows");
    expect(problem("Name,Email\n", email, "Email")!.problem).toBe("The file has a header but no rows.");
  });

  it("counts blank rows between the others, and drops the ones a spreadsheet leaves at the end", () => {
    const blanks = ",\n".repeat(LIST_MAX_ROWS);
    expect(problem(`name,email\nA,a@b.se\n${blanks}C,c@d.se\n`)!.problem).toContain("blank rows included");
    const text = `name,email\r\nA,a@b.se\r\n${blanks.replace(/\n/g, "\r\n")} ,\t\r\n`;
    const p = plan(text);
    expect([p.rowCount, p.values]).toEqual([1, ["a@b.se"]]);
    expect(renderList(text, email, known(p), new Map()).split("\r\n")).toHaveLength(3);
  });

  it("takes 200 columns and not 201, also in the last row", () => {
    const wide = (n: number, end: string) => `email${",".repeat(n - 1)}\na@b.se${",x".repeat(n - 1)}${end}`;
    for (const end of ["", "\n"]) {
      expect(plan(wide(LIST_MAX_COLUMNS, end)).columnNames).toHaveLength(LIST_MAX_COLUMNS);
      expect(problem(wide(LIST_MAX_COLUMNS + 1, end))!.problem).toContain("more than 200 columns");
    }
  });

  it("says how many values do not look right, without refusing them", () => {
    expect(plan("email\na@b.se\nnot an address\n")).toMatchObject({ unlikely: 1, values: ["a@b.se", "not an address"] });
  });
});

it("uses only tools whose answers are kept", () => {
  const slugs = LIST_CHECKS.flatMap((check) => listTools(check).map((tool) => tool.slug));
  expect(slugs).toContain("email-validate");
  expect(slugs.filter(answerIsNotKept)).toEqual([]);
});

describe("the download", () => {
  it("is the same file with the answers added, duplicates filled in both places", () => {
    const text = "Name;Email\r\nÅsa;a@b.se\r\nOlle;A@b.se\r\nTom;\r\nPer;p@q.se\r\nEva;e@f.se\r\n";
    const p = plan(text);
    const out = renderList(text, email, known(p), new Map<string, ItemAnswer>([
      ["a@b.se", done("Domain accepts email", "", "No", "")],
      ["p@q.se", { state: "failed", cells: null, error: "The lookup timed out. Not charged.", checkedAt: null }],
      ["e@f.se", { state: "queued", cells: null, error: null, checkedAt: null }],
    ]));
    expect(out.startsWith("\uFEFF")).toBe(true);
    expect(out.slice(1).split("\r\n")).toEqual([
      "Name;Email;Strale result;Strale reason;Strale shared inbox;Strale did you mean;Strale checked at (UTC)",
      "Åsa;a@b.se;Domain accepts email;;No;;2027-01-01 10:00:00",
      "Olle;A@b.se;Domain accepts email;;No;;2027-01-01 10:00:00",
      "Tom;;Not checked;The cell is empty.;;;",
      "Per;p@q.se;Could not be checked;The lookup timed out. Not charged.;;;",
      "Eva;e@f.se;Not checked;The list had not reached this row when this file was made.;;;",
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
    for (const row of read(out.slice(1))) {
      for (const cell of row) expect(cell).not.toMatch(/^[=+\-@]/);
    }
  });
});

describe("the words for an answer", () => {
  it("never says a mailbox exists", () => {
    expect(cellsOf(email, { format_valid: true, has_mx_records: true, is_disposable: false, is_role_address: true })).toEqual(["Domain accepts email", "", "Yes", ""]);
    expect(cellsOf(email, { format_valid: false })[0]).toBe("Not valid");
    expect(cellsOf(email, { format_valid: true, has_mx_records: false, did_you_mean: "a@gmail.com" })).toEqual(["Not valid", "The domain has no mail server.", "No", "a@gmail.com"]);
    expect(cellsOf(email, { format_valid: true, has_mx_records: true, is_disposable: true })[0]).toBe("Disposable");
    expect(cellsOf(email, { format_valid: true, has_mx_records: false, reason: "The domain states that it accepts no email (null MX)." }).slice(0, 2)).toEqual(["Not valid", "The domain says it accepts no email."]);
  });

  it("gives each address of a group its own answer, and does not call an unanswered one in a paid group free", () => {
    const one = { format_valid: true, has_mx_records: true };
    const output = { results: [{ ...one, email: "c@d.se" }, { ...one, email: "a@b.se", has_mx_records: false, mx_checked: false }] };
    expect(emailGroups.answers(output, ["a@b.se", "c@d.se", "e@f.se"])).toEqual([
      { error: "The domain's mail settings could not be looked up." },
      { cells: ["Domain accepts email", "", "No", ""] },
      { error: "The domain's mail settings could not be looked up." },
    ]);
    expect(emailGroups.input(["a@b.se", "c@d.se"])).toEqual({ emails: ["a@b.se", "c@d.se"] });
  });
  it("says in plain words that nobody answered, and keeps the tool's own words for a bad address", () => {
    const failed = (error: string) => settlementFor({ httpStatus: 500, body: { error_code: "execution_failed", message: "The capability failed to execute. You were not charged.", details: { error } } }, website, ["a.se"]);
    expect(failed("external service unavailable: website a.se: URL did not answer, the site refused the connection; retry later.")).toMatchObject({ kind: "failed", error: "The website did not answer. Not charged." });
    expect(failed("Invalid URL format")).toMatchObject({ kind: "failed", error: "Invalid URL format. Not charged." });
  });

  it("cuts a long reason between characters, so that the database can store it", () => {
    const s = settlementFor({ httpStatus: 500, body: { error_code: "execution_failed", details: { error: `${"x".repeat(299)}\u{1F600} and more` } } }, website, ["a.se"]);
    expect(s).toMatchObject({ kind: "failed", error: `${"x".repeat(299)}. Not charged.` });
  });

  it.each([["spend_cap_exceeded", "account_hourly_limit_too_low"], ["key_hourly_cap_exceeded", "key_hourly_limit_too_low"]])(
    "%s: waits while the hour can make room, and stops when one call costs more than the whole limit", (code, reason) => {
      const over = (details: object) => settlementFor({ httpStatus: 429, body: { error_code: code, message: "x", details } }, website, ["a.se"]);
      const wait = { kind: "again", waitSeconds: 300, wait: "hourly_limit" };
      expect(over({ spent_cents: 9, requested_cents: 3, limit_cents: 10, retry_after_seconds: 60 })).toEqual(wait);
      expect(over({ spent_cents: 9, requested_cents: 3, limit_cents: 10 })).toEqual(wait); // the wait could not be worked out
      expect(over({ spent_cents: 0, requested_cents: 3, limit_cents: 3 })).toEqual(wait);
      expect(over({ spent_cents: 0, requested_cents: 3, limit_cents: 2 })).toEqual({ kind: "stop", reason });
    });

  it.each(["request_in_progress", "internal_error", "transaction_finalization_failed"])(
    "does not say \"Not charged\" after %s: what the call cost is read from its transaction", (code) => {
      expect(settlementFor({ httpStatus: 500, body: { error_code: code, message: "x" } }, website, ["a.se"])).toEqual({ kind: "leave" });
    });

  it("has a cell for every column", () => {
    for (const t of [email, iban, website]) expect(cellsOf(t, {})).toHaveLength(t.columns.length);
  });

  it("names one site for every address of it", () => {
    for (const v of ["example.co.uk", "https://www.example.co.uk/a", "http://shop.example.co.uk:8080"]) expect(website.site(v)).toBe("example.co.uk");
    expect([website.site("http://192.0.2.1/"), website.site("not a site"), email.site("a@b.se")]).toEqual(["192.0.2.1", null, null]);
  });
});

/**
 * One megabyte can hold half a million rows or cells, and the API does other
 * customers' work on the same thread. Each of these took between 2 and 110
 * seconds, or never ended, before the limits were checked while reading.
 */
describe("a hostile megabyte", () => {
  const MB = LIST_MAX_FILE_BYTES;
  const fill = (unit: string, head = "") => head + unit.repeat(Math.floor((MB - head.length) / unit.length));
  const header = `email${",c".repeat(LIST_MAX_COLUMNS - 1)}\n`;
  const files: Array<[string, string, ListTool]> = [
    ["blank lines under a wide header", fill("\n", `${header}a@b.se\n`), email],
    ["blank lines between two values", `${fill("\n", `${header}a@b.se\n`).slice(0, -8)}\nc@d.se`, email],
    ["short rows", fill("a\n", "email\n"), email],
    ["one row of cells", fill("a,"), email],
    ["a full table of short web addresses", `${fill(`${"a.bcd,".repeat(LIST_MAX_COLUMNS - 1)}a.bcd\n`)}`, website],
    ["a full list of one address with a long answer", "a@b.se\n".repeat(LIST_MAX_ROWS), email],
    ["long addresses that do not end like one", fill(`a@${".".repeat(LIST_MAX_VALUE_CHARS - 5)} x\n`, "email\na@b.se\n"), email],
    ["one endless address", `email\na@b.se\na@${".".repeat(MB - 30)} x`, email],
    ["one endless first cell", `${".".repeat(MB - 30)} x,a@b.se`, website],
    ["one cell of spaces", `email\na@b.se\n"${" ".repeat(MB - 30)}x"`, email],
    ["quotes", fill('"', "email\na@b.se\n"), email],
  ];
  it.each(files)("%s", (_, text, tool) => {
    const started = performance.now();
    const p = planList(text, tool);
    const out = p.ok ? renderList(text, tool, known(p), new Map(p.values.map((v) => [v, done("x".repeat(50_000), "", "", "")]))) : "";
    const ms = performance.now() - started;
    expect(ms).toBeLessThan(1_500); // a slow CI machine; 0.3 s here at most
    expect(out.length).toBeLessThan(6 * MB);
  });
});
