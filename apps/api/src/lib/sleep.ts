/**
 * The pause before an upstream is tried again. It is a module of its own so a
 * test of what happens after the pause can mock it instead of waiting it out.
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
