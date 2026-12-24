/**
 * Output fields that a tool returns when it is called on its own but not as a
 * step of a bundle. A tool can then gain a field without changing what a bundle
 * it is part of has been sold as returning.
 *
 * Adding a field here takes it away from bundle buyers, so list only fields
 * that no bundle has returned yet.
 */
const LEFT_OUT: ReadonlyMap<string, readonly string[]> = new Map([
  ["meta-extract", ["hreflang", "structured_data", "limits_reached"]],
]);

/** The step's output as the bundle returns it. The input is not changed. */
export function bundleStepOutput(slug: string, output: Record<string, unknown>): Record<string, unknown> {
  const fields = LEFT_OUT.get(slug);
  if (!fields || typeof output !== "object" || output === null) return output;
  return Object.fromEntries(Object.entries(output).filter(([name]) => !fields.includes(name)));
}
