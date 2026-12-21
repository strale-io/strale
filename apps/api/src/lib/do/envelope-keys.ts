/**
 * Detects the common mistake of sending the /v1/do request envelope as the
 * tool's `inputs` ({"inputs": {"capability_slug": …, "inputs": …}}).
 *
 * A key the capability's own input schema declares is a real parameter, never
 * a confusion: Google round-2 report 01 found ~19 manifests that declare a
 * `task` input (e.g. danish-company-data's anyOf, invoice-extract's optional
 * hint), and every such call was refused with "you passed the request body as
 * inputs" before this check consulted the schema.
 */
export function envelopeKeysIn(
  input: Record<string, unknown>,
  envelopeKeys: ReadonlySet<string>,
  schemaProperties: Record<string, unknown> | null | undefined,
): string[] {
  const declared = schemaProperties && typeof schemaProperties === "object" ? schemaProperties : {};
  return Object.keys(input).filter(
    (k) => envelopeKeys.has(k) && !Object.prototype.hasOwnProperty.call(declared, k),
  );
}
