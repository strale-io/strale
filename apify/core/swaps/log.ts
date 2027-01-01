/**
 * The API's log goes to its own sink. Here a short line goes to the run's log,
 * and only when asked for: these notes are for whoever works on the tool, and
 * every result that matters to the person running it is in the output table.
 */
const verbose = process.argv.includes("--verbose");

export type LogContext = Record<string, unknown>;

export function logWarn(label: string, message: string, _context?: LogContext): void {
  if (verbose) console.error(`[${label}] ${message}`);
}

export function logError(label: string, err: unknown, _context?: LogContext): void {
  if (verbose) console.error(`[${label}] ${err instanceof Error ? err.message : String(err)}`);
}
