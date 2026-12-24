/** Deeper than any real document, and well within what every later step can read. */
export const MAX_NESTING = 500;

/** How deep a JSON value is nested, and how many spaces it takes to print it indented by two. */
export function jsonShape(value: unknown): { depth: number; indentation: number } {
  let depth = 0;
  let indentation = 0;
  const open: Array<[value: unknown, level: number]> = [[value, 0]];
  for (let next = open.pop(); next; next = open.pop()) {
    const [current, level] = next;
    indentation += 2 * level;
    if (typeof current !== "object" || current === null) continue;
    depth = Math.max(depth, level + 1);
    for (const child of Object.values(current)) open.push([child, level + 1]);
  }
  return { depth, indentation };
}
