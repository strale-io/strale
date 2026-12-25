/**
 * One page of BODACC records. An answer that does not hold the records and their
 * count is a failed lookup: read as "no notices" it would tell the caller that a
 * company in liquidation has a clean record.
 */
export function readBodaccPage(body: unknown): { total_count: number; results: any[] } {
  const { total_count, results } = (body ?? {}) as { total_count?: unknown; results?: unknown };
  if (!Array.isArray(results) || typeof total_count !== "number" || !Number.isInteger(total_count) ||
    total_count < results.length || (total_count > 0 && results.length === 0)) {
    throw new Error("BODACC API returned an answer without a usable list of notices. Nothing was concluded from it.");
  }
  return { total_count, results };
}
