/**
 * Output fields that a tool returns when it is called on its own but not as a
 * step of a bundle. A tool can then gain a field without changing what a bundle
 * it is part of has been sold as returning.
 *
 * Adding a field here takes it away from bundle buyers, so list only fields
 * that no bundle has returned yet.
 */
const LEFT_OUT: ReadonlyMap<string, readonly string[]> = new Map([
  ["meta-extract", ["hreflang", "structured_data"]],
]);

/** The step's output as the bundle returns it. The input is not changed. */
export function bundleStepOutput(slug: string, output: Record<string, unknown>): Record<string, unknown> {
  const fields = LEFT_OUT.get(slug);
  if (!fields || typeof output !== "object" || output === null) return output;
  const { limits_reached: lines, ...rest } = Object.fromEntries(Object.entries(output).filter(([name]) => !fields.includes(name)));
  // Each line starts with the field it is about. A cut in a field the bundle
  // does return has to be said; without one the bundle answers as it always has.
  const kept = Array.isArray(lines) ? lines.filter((line) => !fields.includes(String(line).split(/[^a-z_]/, 1)[0]!)) : [];
  return kept.length ? { ...rest, limits_reached: kept } : rest;
}
