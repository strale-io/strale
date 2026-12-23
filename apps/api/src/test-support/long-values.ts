/** Long inputs and a time budget, for tests that a tool answers any value promptly. */

const CHARS = [..." !\"#$%&'()*+,-./0:;<=>?@A[\\]^_`a{|}~\n"];
/** Beginnings that some of our tools treat in a way of their own. */
const STARTS = ["", "0x", "X", "T", "D", "```"];

/** Long values of many kinds. `salt` makes each attempt's values new. */
function longValues(length: number, salt: number): string[] {
  return STARTS.flatMap((start) => CHARS.map((char) => start + char.repeat(length + salt)))
    .flatMap((value) => [value, `${value}!`]);
}

/**
 * Whether one of three attempts reads all its long values within the budget.
 * Counts this process's own CPU time, so other work on the machine does not
 * fail a test; each test file runs in a process of its own. An attempt ends
 * once it is over. A yes or no, so a failing test prints no timings.
 */
export async function readsLongValuesWithin(budgetMs: number, length: number, read: (value: string) => unknown): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = process.cpuUsage();
    let over = false;
    for (const value of longValues(length, attempt)) {
      await read(value);
      const used = process.cpuUsage(start);
      if ((over = (used.user + used.system) / 1_000 > budgetMs)) break;
    }
    if (!over) return true;
  }
  return false;
}
