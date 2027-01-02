/**
 * From an uploaded file to what will be checked: the column, whether there is
 * a header, and one check per distinct value. The download reads the file again
 * with the same rules, so the row a buyer paid for is the row that gets the
 * answer.
 */
import { isBlankRow, parseTable, writeTable, type Problem } from "./csv.js";
import { CHECKED_AT_COLUMN, LIST_MAX_ANSWER_CHARS, LIST_MAX_COLUMNS, LIST_MAX_ROWS, LIST_MAX_VALUE_CHARS, type ListTool } from "./config.js";

export interface ListPlan {
  ok: true;
  delimiter: string;
  hasHeader: boolean;
  /** Zero-based. */
  column: number;
  columnNames: string[];
  /** Rows with something in any cell, the header left out. */
  rowCount: number;
  /** Rows with a value in the chosen column: the ones that get an answer. */
  valueRows: number;
  /** Distinct values: what is checked and charged. */
  values: string[];
  /** Distinct values that do not look like the thing. They are checked like the rest. */
  unlikely: number;
}

export interface PlanProblem extends Problem {
  /** When choosing another column would help. */
  columns?: string[];
}

const count = (n: number) => n.toLocaleString("en-GB");

/** One header and the most rows; the reader stops there, so a file costs no more than a full list to refuse. */
const LIMITS = {
  rows: LIST_MAX_ROWS + 1,
  columns: LIST_MAX_COLUMNS,
  tooMany: {
    rows: `The file has more than ${count(LIST_MAX_ROWS)} rows. A list can have at most ${count(LIST_MAX_ROWS)}, blank rows included. Split the file and upload the parts.`,
    columns: `The file has more than ${LIST_MAX_COLUMNS} columns. A list can have at most ${LIST_MAX_COLUMNS}.`,
  },
};

function columnNames(header: readonly string[] | null, width: number): string[] {
  return Array.from({ length: width }, (_, i) => header?.[i]?.trim().slice(0, 120) || `Column ${i + 1}`);
}

const TOO_LONG = Symbol("too long");

/** What a cell asks: null for nothing. */
function keyOf(cell: string | undefined, tool: ListTool): string | null | typeof TOO_LONG {
  const v = (cell ?? "").trim();
  if (!v) return null;
  if (v.length > LIST_MAX_VALUE_CHARS) return TOO_LONG;
  return tool.normalise(v) || null;
}

const looksRight = (cell: string | undefined, tool: ListTool) => !!cell && cell.length <= LIST_MAX_VALUE_CHARS && tool.looksRight(cell);

/** The column with the most cells that look right; a header that says so settles a tie. */
function bestColumn(rows: string[][], width: number, tool: ListTool): number {
  let best = -1;
  let bestScore = 0;
  for (let c = 0; c < width; c++) {
    const matches = rows.reduce((n, r) => n + (looksRight(r[c], tool) ? 1 : 0), 0);
    if (!matches) continue;
    const header = (rows[0]![c] ?? "").slice(0, 200).trim().toLowerCase();
    const word = tool.headerWords.findIndex((w) => header.includes(w));
    const score = matches + (word === -1 ? 0 : 0.5 - word / 100);
    if (score > bestScore) { best = c; bestScore = score; }
  }
  return best;
}

/** `wanted`: a column name as it stands in the header, or its number from 1. */
export function planList(text: string, tool: ListTool, wanted?: string | null): ListPlan | PlanProblem {
  const table = parseTable(text, LIMITS);
  if (!table.ok) return table;
  const filled = table.rows.filter((r) => !isBlankRow(r));
  const first = filled[0];
  if (!first) return { ok: false, problem: "The file is empty." };
  // Names for choosing among: the first row, unless it already holds values.
  const offered = () => columnNames(first.some((c) => tool.isValue(c)) ? null : first, table.width);

  let column: number;
  const name = wanted?.trim() ?? "";
  if (name) {
    const byName = first.findIndex((c) => c.trim().toLowerCase() === name.toLowerCase());
    column = byName !== -1 ? byName : /^\d{1,4}$/.test(name) ? Number(name) - 1 : -1;
    if (column < 0 || column >= table.width) {
      return { ok: false, problem: "The file has no column with that name or number.", columns: offered() };
    }
  } else {
    column = bestColumn(filled, table.width, tool);
    if (column === -1) {
      return { ok: false, problem: `No column in this file holds ${tool.plural}. Choose another check or another file.`, columns: offered() };
    }
  }

  const hasHeader = !tool.isValue(first[column] ?? "");
  const names = columnNames(hasHeader ? first : null, table.width);
  const data = hasHeader ? filled.slice(1) : filled;
  if (data.length === 0) return { ok: false, problem: "The file has a header but no rows." };
  if (!hasHeader && table.rows.length > LIST_MAX_ROWS) return { ok: false, problem: LIMITS.tooMany.rows };

  const seen = new Set<string>();
  let valueRows = 0;
  let likely = 0;
  for (const row of data) {
    const key = keyOf(row[column], tool);
    if (typeof key !== "string") continue;
    valueRows++;
    if (seen.has(key)) continue;
    seen.add(key);
    if (looksRight(row[column], tool)) likely++;
  }
  if (likely === 0) {
    const article = tool.check === "website" ? "a" : "an";
    return { ok: false, problem: `Nothing in the column “${names[column]}” looks like ${article} ${tool.noun}. Choose another column.`, columns: names };
  }
  return {
    ok: true, delimiter: table.delimiter, hasHeader, column, columnNames: names,
    rowCount: data.length, valueRows, values: [...seen], unlikely: seen.size - likely,
  };
}

export interface ItemAnswer {
  /** done | failed; anything else was not checked. */
  state: string;
  /** The tool's columns, when done. */
  cells: string[] | null;
  /** Why a failed check failed, and that it cost nothing when it did. */
  error: string | null;
  checkedAt: string | null;
}

/** The buyer's own file with the answers added. */
export function renderList(
  text: string,
  tool: ListTool,
  known: { delimiter: string; hasHeader: boolean; column: number },
  answers: ReadonlyMap<string, ItemAnswer>,
): string {
  const table = parseTable(text, LIMITS, known.delimiter);
  if (!table.ok) throw new Error("a stored list could not be read again");
  const added = [...tool.columns, CHECKED_AT_COLUMN];
  const pad = (r: readonly string[]) => Array.from({ length: table.width }, (_, i) => r[i] ?? "");
  const short = (c: string) => c.slice(0, LIST_MAX_ANSWER_CHARS);
  const only = (result: string, reason: string, at = "") => added.map((_, i) => (i === 0 ? result : i === 1 ? reason : i === added.length - 1 ? at : ""));

  const answerCells = (row: readonly string[]): string[] => {
    if (isBlankRow(row)) return only("", "");
    const key = keyOf(row[known.column], tool);
    if (key === null) return only("Not checked", "The cell is empty.");
    if (typeof key !== "string") return only("Not checked", "The cell is too long.");
    const a = answers.get(key);
    if (a?.state === "done" && a.cells) return [...a.cells.map(short), a.checkedAt ?? ""];
    if (a?.state === "failed") return only("Could not be checked", short(a.error ?? "The check did not finish. Not charged."), a.checkedAt ?? "");
    return only("Not checked", "The list had not reached this row when this file was made.");
  };

  const out: string[][] = [];
  let started = false;
  for (const row of table.rows) {
    if (!started && !isBlankRow(row)) {
      started = true;
      out.push([...(known.hasHeader ? pad(row) : columnNames(null, table.width)), ...added]);
      if (known.hasHeader) continue;
    }
    out.push([...pad(row), ...answerCells(row)]);
  }
  return writeTable(out, known.delimiter);
}
