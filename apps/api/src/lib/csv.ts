/**
 * The one reader for CSV a caller sends (RFC 4180): quoted fields, doubled
 * quotes, line breaks inside quotes, CR, LF and CRLF, a BOM.
 *
 * A quote opens a quoted field only when nothing but spaces comes before it in
 * the field, and closes it only when the delimiter or the line end follows,
 * spaces allowed; anywhere else it is an ordinary character. So is `\"` inside
 * a quoted field where it cannot be the closing quote, without its backslash.
 * If no closing quote turns up on the same line, the first such quote closed
 * the field after all. Spaces around a quoted field stay in the field: callers
 * trim.
 */

export interface CsvRecords {
  rows: string[][];
  /** For each row, true when its line held nothing but whitespace. */
  blank: boolean[];
  /**
   * The line on which a quoted field opened that was never closed properly:
   * the text ended inside it, or it ran over several lines and held a bare
   * quote or had more text after its closing quote. Null otherwise.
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
  /** The first quote in this quoted field that was read as text. */
  let stray: { at: number; length: number } | null = null;
  /** Up to here a quote that could have been text closes its field instead, so no stretch is read twice. */
  let plainUntil = 0;
  /** A `\"` read as text waits for its partner, which may stand before a delimiter. */
  let escapeOpen = false;

  const pad = (c: string | undefined) => c === " " || (c === "\t" && delimiter !== "\t");
  const closes = (quote: number) => {
    let j = quote + 1;
    while (pad(text[j])) j++;
    return j >= text.length || text[j] === delimiter || text[j] === "\n" || text[j] === "\r";
  };
  /** A delimiter before a quote: most likely the next field's opening quote. */
  const afterDelimiter = (quote: number) => {
    let j = quote - 1;
    while (pad(text[j])) j--;
    return text[j] === delimiter;
  };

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

  for (let i = start; filled < maxRows; i++) {
    const ch = text[i];
    if (inQuote && stray && (ch === undefined || ch === "\n" || ch === "\r" || (ch === '"' && afterDelimiter(i)))) {
      // Go back: the stray quote was the closing one.
      plainUntil = i + 1;
      field = field.slice(0, stray.length);
      i = stray.at;
      stray = null;
      inQuote = false;
      closed = true;
      continue;
    }
    if (ch === undefined) break;
    const newline = ch === "\n" || (ch === "\r" && text[i + 1] !== "\n");
    if (inQuote) {
      if (ch === "\\" && text[i + 1] === '"' && (escapeOpen || (text[i + 2] !== '"' && !closes(i + 1)))) {
        escapeOpen = !escapeOpen;
        field += '"';
        i++;
      } else if (ch !== '"') {
        field += ch;
      } else if (text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (closes(i) || i < plainUntil) {
        inQuote = false;
        closed = true;
        stray = null;
      } else {
        stray ??= { at: i, length: field.length };
        // A quoted field that ran on to a later line and holds a bare quote has probably swallowed rows.
        if (openedAt !== line) badQuoteLine ??= openedAt;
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
      escapeOpen = false;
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

/** In the order that settles a tie: a comma is the likeliest to be part of a cell. */
const DELIMITERS = [";", "\t", "|", ","];
const SAMPLE_ROWS = 5;

/**
 * The delimiter of a text whose first row is its header: one that occurs in the
 * header outside quotes. Preferred, in turn: one not always followed by a space
 * there ("Price, SEK" is prose), the one whose count the most of the first rows
 * repeat, then the one that occurs most. Null when the header has none.
 */
export function detectDelimiter(text: string): string | null {
  let best: { delimiter: string; score: number[] } | null = null;
  for (const delimiter of DELIMITERS) {
    const { rows, blank } = parseCsv(text, delimiter, SAMPLE_ROWS);
    const [header, ...rest] = rows.filter((_, i) => !blank[i]);
    const count = (header?.length ?? 1) - 1;
    if (count === 0) continue;
    const bare = header!.slice(1).some((f) => !f.startsWith(" ")) ? 1 : 0;
    const score = [bare, rest.filter((r) => r.length === header!.length).length, count];
    const differs = best ? score.findIndex((n, i) => n !== best!.score[i]) : 0;
    if (!best || (differs >= 0 && score[differs]! > best.score[differs]!)) best = { delimiter, score };
  }
  return best?.delimiter ?? null;
}
