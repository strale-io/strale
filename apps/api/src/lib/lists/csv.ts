/**
 * Reading and writing the spreadsheets people have: CSV with commas,
 * semicolons or tabs, with or without a byte order mark, in UTF-8, UTF-16 or
 * Windows-1252, as Excel, Numbers and Google Sheets save them.
 *
 * Nothing here logs or throws a cell's content; a problem is a plain sentence
 * that names a line or a column.
 */

export const DELIMITERS = [",", ";", "\t", "|"] as const;

export interface Decoded { ok: true; text: string }
export interface Problem { ok: false; problem: string }

const startsWith = (b: Uint8Array, ...sig: number[]) => sig.every((v, i) => b[i] === v);

/** Bytes to text, or the reason this is not a CSV file. */
export function decodeFile(bytes: Uint8Array): Decoded | Problem {
  if (bytes.length === 0) return { ok: false, problem: "The file is empty." };
  if (startsWith(bytes, 0x50, 0x4b, 0x03, 0x04) || startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    return { ok: false, problem: "This is a workbook, not a CSV file. In Excel, Numbers or Google Sheets, save or download the sheet as CSV and upload that." };
  }
  const notText: Problem = { ok: false, problem: "This file is not a CSV file. Save the sheet as CSV and upload that." };
  let text: string;
  if (startsWith(bytes, 0xff, 0xfe)) text = new TextDecoder("utf-16le").decode(bytes);
  else if (startsWith(bytes, 0xfe, 0xff)) text = new TextDecoder("utf-16be").decode(bytes);
  else {
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      // Older Excel on Windows saves "CSV" in the Western code page.
      text = new TextDecoder("windows-1252").decode(bytes);
    }
  }
  text = text.replace(/^\uFEFF/, "");
  // Any other control character means a picture, a PDF or the like. Postgres
  // cannot store NUL in text either.
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008\u000E-\u001F]/.test(text) || text.startsWith("%PDF-")) return notText;
  if (!text.trim()) return { ok: false, problem: "The file is empty." };
  return { ok: true, text };
}

/** What a reader takes before it stops. A file of 1 MB can hold half a million rows or cells. */
export interface Limits { rows: number; columns: number }

/**
 * Split text into records. A quote opens a quoted cell only at the start of a
 * cell, as spreadsheets write them, so `5" pipe` stays as it is. Stops at the
 * first record or cell past the limits and says which it was.
 */
export function splitRecords(text: string, delimiter: string, max: Limits): { rows: string[][]; openQuoteLine: number | null; over: keyof Limits | null } {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let cellStart = true;
  let line = 1;
  let quoteLine = 1;
  const endCell = () => { row.push(cell); cell = ""; cellStart = true; };
  const endRow = () => { endCell(); rows.push(row); row = []; };
  let i = 0;
  for (; i < text.length; i++) {
    if (rows.length >= max.rows) return { rows, openQuoteLine: null, over: "rows" };
    if (row.length >= max.columns) return { rows, openQuoteLine: null, over: "columns" };
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
    } else if (ch === '"' && cellStart) {
      quoted = true;
      quoteLine = line;
      cellStart = false;
    } else if (ch === delimiter) endCell();
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRow();
      line++;
    } else {
      cell += ch;
      cellStart = false;
    }
  }
  if (cell !== "" || row.length > 0 || !cellStart) {
    if (row.length >= max.columns) return { rows, openQuoteLine: null, over: "columns" };
    endRow();
  }
  return { rows, openQuoteLine: quoted ? quoteLine : null, over: null };
}

export const isBlankRow = (row: readonly string[]): boolean => row.every((c) => c.trim() === "");

/** Enough of the file to tell its delimiter by. */
const SNIFF = { chars: 65_536, rows: 50, columns: Infinity };

/** The delimiter under which the first records agree best on their number of cells. */
export function sniffDelimiter(text: string): string {
  const start = text.slice(0, SNIFF.chars);
  let best: string = ",";
  let bestScore = 0;
  for (const d of DELIMITERS) {
    const rows = splitRecords(start, d, SNIFF).rows.filter((r) => !isBlankRow(r));
    // The last record may have been cut in two.
    if (start.length < text.length && rows.length > 1) rows.pop();
    const width = rows[0]?.length ?? 1;
    if (width < 2) continue;
    const share = rows.filter((r) => r.length === width).length / rows.length;
    const score = share * share * width;
    if (score > bestScore) { best = d; bestScore = score; }
  }
  return best;
}

/** Without the blank rows a spreadsheet leaves at the end. Looked for from the end, so a megabyte of them costs nothing more. */
function withoutTail(text: string, delimiter: string): string {
  let end = text.length;
  while (end > 0 && (text[end - 1] === delimiter || text[end - 1]!.trim() === "")) end--;
  const rest = /\r\n|\n|\r/.exec(text.slice(end));
  return rest ? text.slice(0, end + rest.index) : text;
}

export interface Table {
  ok: true;
  delimiter: string;
  rows: string[][];
  /** Cells in the widest record. */
  width: number;
}

export function parseTable(text: string, max: Limits & { tooMany: Record<keyof Limits, string> }, knownDelimiter?: string): Table | Problem {
  // `sep=;` is a note Excel writes and reads, not a row.
  const sep = /^"?sep=([,;|\t])"?(?:\r\n|\n|\r)/i.exec(text);
  const body = sep ? text.slice(sep[0].length) : text;
  const delimiter = knownDelimiter ?? sep?.[1] ?? sniffDelimiter(body);
  const { rows, openQuoteLine, over } = splitRecords(withoutTail(body, delimiter), delimiter, max);
  if (over) return { ok: false, problem: max.tooMany[over] };
  if (openQuoteLine !== null) {
    return { ok: false, problem: `The quotation mark opened on line ${openQuoteLine + (sep ? 1 : 0)} is never closed, so the rows after it cannot be told apart. Fix that cell and upload the file again.` };
  }
  let width = 0;
  for (const r of rows) width = Math.max(width, r.length);
  return { ok: true, delimiter, rows, width };
}

/** One sign and a plain number, as amounts and phone numbers are written: nothing a spreadsheet would run. */
const PLAIN_NUMBER = /^[+-]?\d[\d ]*(?:[.,]\d+)*%?$/;
/** What starts a formula in Excel, Sheets, Numbers or LibreOffice, full-width forms included. */
const FORMULA_START = /^[\s\u00A0\uFEFF]*[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/;

/**
 * A cell that a spreadsheet would read as a formula gets a leading apostrophe,
 * so it opens as text. Plain numbers such as -12.50 and +46701234567 are left
 * alone.
 */
export function neutraliseFormula(cell: string): string {
  if (PLAIN_NUMBER.test(cell)) return cell;
  return FORMULA_START.test(cell) || /^[\t\r\n]/.test(cell) ? `'${cell}` : cell;
}

export function writeCell(cell: string): string {
  const safe = neutraliseFormula(cell);
  // Every delimiter a program may guess is quoted, not only this file's own, so
  // no cell can open a second one.
  return /[",;\t|\r\n]|^\s|\s$/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** The file as Excel opens it without asking: byte order mark, CRLF, the delimiter it came with. */
export function writeTable(rows: readonly (readonly string[])[], delimiter: string): string {
  return `\uFEFF${rows.map((r) => r.map(writeCell).join(delimiter)).join("\r\n")}\r\n`;
}
