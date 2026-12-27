import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { detectDelimiter, parseCsv } from "../lib/csv.js";
import { withinOneCall } from "../lib/time-limit.js";

/** Cells added to fill short rows; a wide header on many short rows multiplies. */
const MAX_PADDED_CELLS = 2_000_000;

registerCapability("csv-clean", async (input: CapabilityInput) => withinOneCall(
  () => clean(input),
  () => inputRefusal("'csv' must be a table that can be cleaned in one call.", "csv", "Send 'csv' in smaller parts."),
));

function clean(input: CapabilityInput) {
  const raw = ((input.csv as string) ?? (input.data as string) ?? (input.task as string) ?? "").trim();
  if (!raw) throw inputRefusal("'csv' is required. Provide a CSV string to clean.", "csv", "Send 'csv' as a CSV string with at least one non-empty row.");

  const issuesFixed: string[] = [];

  // Strip BOM
  let csv = raw;
  if (csv.charCodeAt(0) === 0xFEFF) {
    csv = csv.slice(1);
    issuesFixed.push("Removed BOM (Byte Order Mark)");
  }

  // Normalize line endings
  csv = csv.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

  const delimiter = delimiterOf(csv);
  if (delimiter !== ",") {
    issuesFixed.push(`Detected delimiter: '${delimiter}' (converted to comma)`);
  }

  // Parse rows respecting quoted fields
  const { rows } = parseCsv(csv, delimiter);
  // A last line of empty fields is dropped without being counted.
  if (rows.at(-1)?.every((f) => f === "")) rows.pop();

  if (rows.length === 0) throw inputRefusal("CSV has no data rows.", "csv", "Send 'csv' with at least one non-empty CSV row.");

  // Trim whitespace in all fields
  let trimmedCount = 0;
  for (const row of rows) {
    for (let i = 0; i < row.length; i++) {
      const trimmed = row[i].trim();
      if (trimmed !== row[i]) trimmedCount++;
      row[i] = trimmed;
    }
  }
  if (trimmedCount > 0) issuesFixed.push(`Trimmed whitespace in ${trimmedCount} fields`);

  // Normalize column count (pad short rows, flag long rows)
  const headerCols = rows[0]?.length ?? 0;
  const missingCells = rows.reduce((sum, row) => sum + Math.max(0, headerCols - row.length), 0);
  if (missingCells > MAX_PADDED_CELLS) {
    throw inputRefusal(`'csv' must be rows that fit its header: filling them up to ${headerCols} columns would add ${missingCells} empty cells.`, "csv", "Send 'csv' with a header that has as many columns as the rows, or in smaller parts.");
  }
  let paddedRows = 0;
  let truncatedRows = 0;
  for (const row of rows) {
    if (row.length < headerCols) {
      while (row.length < headerCols) row.push("");
      paddedRows++;
    } else if (row.length > headerCols && headerCols > 0) {
      // Trailing commas might cause extra empty fields
      while (row.length > headerCols && row[row.length - 1] === "") {
        row.pop();
        truncatedRows++;
      }
    }
  }
  if (paddedRows > 0) issuesFixed.push(`Padded ${paddedRows} short rows to match header`);
  if (truncatedRows > 0) issuesFixed.push(`Removed trailing empty columns from rows`);

  // Remove completely empty rows
  const nonEmptyRows = rows.filter((r) => r.some((f) => f !== ""));
  const removedEmpty = rows.length - nonEmptyRows.length;
  if (removedEmpty > 0) issuesFixed.push(`Removed ${removedEmpty} empty rows`);

  // Rebuild as standard CSV (comma-delimited, properly quoted)
  const cleanCsv = nonEmptyRows
    .map((row) =>
      row.map((field) => {
        if (field.includes(",") || field.includes('"') || field.includes("\n")) {
          return `"${field.replace(/"/g, '""')}"`;
        }
        return field;
      }).join(",")
    )
    .join("\n");

  return {
    output: {
      csv: cleanCsv,
      detected_delimiter: delimiter,
      row_count: nonEmptyRows.length,
      column_count: nonEmptyRows[0]?.length ?? 0,
      issues_fixed: issuesFixed,
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
}

/**
 * The header's delimiter. A line above the header is a title: it has none, or
 * one that the line below lacks or that most of the next rows do not use.
 */
function delimiterOf(csv: string): string {
  let first: string | null = null;
  let at = 0;
  for (let line = 0; line < 5; line++) {
    const rest = csv.slice(at);
    const found = detectDelimiter(rest);
    if (found) {
      first ??= found;
      const { rows, blank } = parseCsv(rest, found, 6);
      const below = rows.filter((_, i) => !blank[i]).slice(1);
      const using = below.filter((r) => r.length > 1).length;
      if (below.length === 0 || (below[0]!.length > 1 && using * 2 >= below.length)) return found;
    }
    at = csv.indexOf("\n", at) + 1;
    if (at === 0) break;
  }
  return first ?? ",";
}
