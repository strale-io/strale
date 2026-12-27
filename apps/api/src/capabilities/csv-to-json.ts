import { inputRefusal } from "../lib/capability-refusal.js";
import { registerCapability, type CapabilityInput } from "./index.js";
import { withinOneCall } from "../lib/time-limit.js";
import { detectDelimiter, parseCsv } from "../lib/csv.js";

registerCapability("csv-to-json", async (input: CapabilityInput) => withinOneCall(
  () => convert(input),
  () => inputRefusal("'csv_string' must be a table that can be converted in one call.", "csv_string", "Send 'csv_string' in smaller parts, or with shorter column names."),
));

function convert(input: CapabilityInput) {
  const csvString = (input.csv_string as string) ?? (input.csv as string) ?? (input.task as string) ?? "";
  if (!csvString.trim()) throw inputRefusal("'csv_string' is required.", "csv_string", "Send 'csv_string' as a non-empty CSV string.");

  const hasHeader = (input.has_header as boolean) ?? true;
  const delimiter = (input.delimiter as string) || (detectDelimiter(csvString) ?? ",");

  const { rows, blank, badQuoteLine } = parseCsv(csvString, delimiter);
  if (badQuoteLine !== null) {
    throw inputRefusal(`'csv_string' must be CSV with every quoted field closed: the quote opened on line ${badQuoteLine} is not.`, "csv_string", "Send 'csv_string' with every quoted field closed, and a quote inside a field written as two quotes.");
  }
  const lines = rows.filter((_, i) => !blank[i]).map((r) => r.map((v) => v.trim()));
  if (lines.length === 0) throw inputRefusal("CSV is empty.", "csv_string", "Send 'csv_string' with at least one non-empty row.");

  const columns = hasHeader ? uniqueNames(lines[0]!) : lines[0]!.map((_, i) => `column_${i}`);
  const data = (hasHeader ? lines.slice(1) : lines).map((values) =>
    // fromEntries, so a column called __proto__ is a column like any other.
    Object.fromEntries(columns.map((col, i) => [col, typed(values[i] ?? "")])),
  );

  return {
    output: {
      data,
      columns,
      row_count: data.length,
      detected_delimiter: delimiter === "\t" ? "tab" : delimiter,
    },
    provenance: { source: "algorithmic", fetched_at: new Date().toISOString() },
  };
}

/** A second column of the same name becomes `name_2`, so neither loses its data. */
function uniqueNames(names: string[]): string[] {
  const taken = new Set(names);
  const seen = new Set<string>();
  const next = new Map<string, number>();
  return names.map((name) => {
    if (!seen.has(name)) {
      seen.add(name);
      return name;
    }
    let n = next.get(name) ?? 2;
    while (taken.has(`${name}_${n}`)) n++;
    next.set(name, n + 1);
    taken.add(`${name}_${n}`);
    return `${name}_${n}`;
  });
}

/** Numbers and booleans, but text wherever reading a number would lose digits. */
function typed(val: string): unknown {
  if (/^-?\d+(\.\d+)?$/.test(val)) return /^-?0\d/.test(val) || !keepsValue(val) ? val : Number(val);
  if (val.toLowerCase() === "true") return true;
  if (val.toLowerCase() === "false") return false;
  return val;
}

function keepsValue(val: string): boolean {
  const n = Number(val);
  if (!val.includes(".")) return Number.isSafeInteger(n);
  // By hand: /0+$/ takes quadratic time on a long run of zeros.
  let end = val.length;
  while (val[end - 1] === "0") end--;
  if (val[end - 1] === ".") end--;
  const written = val.slice(0, end);
  if (String(n) === written) return true;
  // Up to 15 significant digits survive a double; String() may only spell them differently.
  const digits = written.replace("-", "").replace(".", "");
  let first = 0;
  while (digits[first] === "0") first++;
  return Number.isFinite(n) && digits.length - first <= 15 && (n !== 0 || first === digits.length);
}
