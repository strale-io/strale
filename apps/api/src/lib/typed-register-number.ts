/**
 * Whether a text sent as a company name is a register number.
 *
 * Several company registers can be asked with a name or a number in one field.
 * Each tool tells the two apart itself and hands over that rule here, so that a
 * bundle which falls back on the caller's text as the name (`missingNameGate`)
 * reads it the way the tool did. Like executors, the rules are there once the
 * tools are loaded.
 */
const RULES = new Map<string, (text: string) => boolean>();

/** `find`: the number the tool looks up for a text, or null when it reads the text as a name. Throws for digits that are neither. */
export function readsRegisterNumber(registerSlug: string, find: (text: string) => unknown): void {
  RULES.set(registerSlug, (text) => {
    try {
      return Boolean(find(text));
    } catch {
      // The tool refuses these digits as another register's number, so they are no name either.
      return true;
    }
  });
}

/** False for a register without a rule: its bundles ask for a number, never for a name. */
export function isRegisterNumber(registerSlug: string, typed: unknown): boolean {
  return typeof typed === "string" && (RULES.get(registerSlug)?.(typed.trim()) ?? false);
}
