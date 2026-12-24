/** Deeper than any real document, and well within what every later step can read. */
export const MAX_NESTING = 500;

const MAX_INDENTATION = 2_000_000;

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

/** The value as JSON indented for reading, or on one line when the spaces would be most of the text. */
export function printJson(value: unknown): string {
  return JSON.stringify(value, null, jsonShape(value).indentation > MAX_INDENTATION ? undefined : 2);
}

/** Whether the value takes more than `max` characters as JSON; stops counting there. */
export function isLongerThan(value: unknown, max: number): boolean {
  let length = 0;
  const open = [value];
  while (open.length > 0) {
    const current = open.pop();
    if (typeof current === "string") length += current.length + 2;
    else if (Array.isArray(current)) for (const item of current) open.push(item);
    else if (typeof current === "object" && current !== null) {
      for (const [key, item] of Object.entries(current)) {
        length += key.length + 4;
        open.push(item);
      }
    }
    if (typeof current !== "string") length += 2;
    if (length > max) return true;
  }
  return false;
}
