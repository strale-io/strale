/**
 * Long inputs and a stopwatch, for tests that a tool answers in time that
 * does not depend on what a caller put into an over-long value.
 */

const CHARS = [..."./?#:@-_0a [{,\"`\n"];

/** One long value per character, each distinct per `salt` so no engine cache is reused. */
export function longValues(length: number, salt: number, prefix = ""): string[] {
  return CHARS.map((char) => `${prefix}${char.repeat(length + salt)}!`);
}

/**
 * Whether one of three runs fits the budget: a slow machine delays one
 * run, slow code delays all. A yes or no, so a failing test prints no timings.
 */
export async function withinBudget(budgetMs: number, run: (attempt: number) => unknown): Promise<boolean> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const start = performance.now();
    await run(attempt);
    if (performance.now() - start < budgetMs) return true;
  }
  return false;
}
