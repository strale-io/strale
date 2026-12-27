/**
 * The one reader for CSV a caller sends (RFC 4180): quoted fields, doubled
 * quotes, line breaks inside quotes, CR, LF and CRLF, a BOM.
 *
 * A quote opens a quoted field only when nothing but spaces comes before it in
 * the field; anywhere else it is an ordinary character. Spaces around a quoted
 * field stay in the field: callers trim.
 */

export interface CsvRecords {
  rows: string[][];
  /** For each row, true when its line held nothing but whitespace. */
  blank: boolean[];
  /**
   * The line on which a quoted field opened that was never closed properly:
   * the text ended inside it, or it ran over several lines and then had more
   * text after its closing quote. Null when every quoted field was well formed.
   */
  badQuoteLine: number | null;
}

/** `maxRows` stops after that many rows that are not blank. */
export function parseCsv(text: string, delimiter: string, maxRows = Infinity): CsvRecords {
  const rows: string[][] = [];
  const blank: boolean[] = [];
  let row: string[] = [];
  let field = "";
  /** Nothing but spaces in the field so far, so a quote still opens it. */
  let fresh = true;
  let inQuote = false;
  let closed = false;
  let line = 1;
  let openedAt = 0;
  let badQuoteLine: number | null = null;
  let filled = 0;
  const start = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  let rowStart = start;

  const endField = () => {
    row.push(field);
    field = "";
    fresh = true;
    closed = false;
  };
  const endRow = (end: number) => {
    endField();
    const empty = text.slice(rowStart, end).trim() === "";
    rows.push(row);
    blank.push(empty);
    if (!empty) filled++;
    row = [];
  };

  for (let i = start; i < text.length && filled < maxRows; i++) {
    const ch = text[i]!;
    const newline = ch === "\n" || (ch === "\r" && text[i + 1] !== "\n");
    if (inQuote) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuote = false;
          closed = true;
        }
      } else {
        field += ch;
      }
    } else if (ch === "\n" || ch === "\r") {
      if (newline) {
        endRow(i);
        rowStart = i + 1;
      }
    } else if (ch === delimiter) {
      endField();
    } else if (ch === '"' && fresh) {
      inQuote = true;
      fresh = false;
      openedAt = line;
    } else {
      if (ch !== " " && ch !== "\t") {
        fresh = false;
        if (closed && openedAt !== line) badQuoteLine ??= openedAt;
      }
      field += ch;
    }
    if (newline) line++;
  }
  if (inQuote) badQuoteLine ??= openedAt;
  if (filled < maxRows && rowStart < text.length) endRow(text.length);

  return { rows, blank, badQuoteLine };
}

/** In the order that settles a tie. */
const DELIMITERS = [",", ";", "\t", "|"];
const SAMPLE_ROWS = 5;

/**
 * The delimiter of a text whose first row is its header: one that occurs in the
 * header outside quotes, preferring the one whose count the most of the first
 * rows repeat, then the one that occurs most. Null when the header has none.
 */
export function detectDelimiter(text: string): string | null {
  let best: { delimiter: string; same: number; count: number } | null = null;
  for (const delimiter of DELIMITERS) {
    const { rows, blank } = parseCsv(text, delimiter, SAMPLE_ROWS);
    const counts = rows.filter((_, i) => !blank[i]).map((r) => r.length - 1);
    const count = counts[0] ?? 0;
    if (count === 0) continue;
    const same = counts.filter((c) => c === count).length;
    if (!best || same > best.same || (same === best.same && count > best.count)) best = { delimiter, same, count };
  }
  return best?.delimiter ?? null;
}
