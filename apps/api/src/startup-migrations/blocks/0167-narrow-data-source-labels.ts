import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0167 — correct four public data-source labels that overstate (2026-12-21).
 *
 * `shipping-track` reads "HTTP fetch (carrier tracking APIs and portals)" but
 * its executor makes no request: it matches the tracking number against known
 * carrier patterns and builds tracking links. `bank-bic-lookup` reads
 * "SWIFT/BIC directory (bank identification)" but its executor holds a small
 * built-in table of major-bank BIC prefixes and ISO country codes.
 *
 * Production reads `capabilities.data_source`, not the manifest, so the
 * manifests/*.yaml edits need this block. Narrowing only (DEC-20260822-A
 * part 2); neither slug is in a compliance category, so the boot-time
 * manifest text sync would also reach them, but the block makes the change
 * independent of that path.
 *
 * `pii-redact` and `fake-data-generate` read "Algorithmic (...)" but their
 * executors only call the Anthropic API (no regex or local NLP step): the
 * submitted text of pii-redact leaves for Anthropic, which a buyer sending
 * personal data must be able to read. Added at the master session's request.
 *
 * Each UPDATE is scoped to one slug and guarded on the exact old text, so a
 * later edit is never overwritten and a re-run writes 0 rows. capabilities
 * .updated_at is deliberately not written (a copy-only change must not move
 * it; same rule as block 0143). Two rows at most; no bulk operation
 * (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
export const DATA_SOURCE_LABEL_FIXES: ReadonlyArray<{ slug: string; oldText: string; newText: string }> = [
  {
    slug: "shipping-track",
    oldText: "HTTP fetch" + " (carrier tracking APIs and portals)",
    newText: "Tracking-number pattern matching; returns carrier tracking links (no carrier lookup)",
  },
  {
    slug: "bank-bic-lookup",
    oldText: "SWIFT/BIC directory (bank identification)",
    newText: "Built-in table of major-bank BIC prefixes and ISO 3166 country codes (not the SWIFT BIC directory)",
  },
  {
    slug: "pii-redact",
    oldText: "Algorithmic (regex pattern matching + NLP entity recognition)",
    newText: "AI model (Anthropic API) identifies personal data in the submitted text; the text is sent to Anthropic for processing",
  },
  {
    slug: "fake-data-generate",
    oldText: "Algorithmic (synthetic data generation, no external data)",
    newText: "AI model (Anthropic API) generates synthetic records; no external data source",
  },
];

export async function runMigration0167_narrowDataSourceLabels(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  let affected = 0;

  for (const fix of DATA_SOURCE_LABEL_FIXES) {
    const res = await tx.execute(sql`
      UPDATE capabilities
         SET data_source = ${fix.newText}
       WHERE slug = ${fix.slug}
         AND data_source = ${fix.oldText}
    `);
    affected += (res as { count?: number }).count ?? 0;
  }

  return {
    block: "0167_narrow_data_source_labels",
    outcome:
      affected === 0
        ? "nothing to change (labels already narrowed, or rows not present)"
        : `narrowed data_source on ${affected} capability row(s)`,
    rows_affected: affected,
    duration_ms: Date.now() - startedAt,
  };
}
