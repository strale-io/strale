import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0234: invoice-extract's stored tests read an invoice (2027-01-02).
 *
 * They were given a photo with no invoice on it and passed on an answer with
 * every field null. The tool now refuses such a page, so the stored tests would
 * fail on a correct refusal. The manifest names our own sample invoice instead,
 * but nothing syncs test_suites from a manifest.
 *
 * Only this tool's suites that hold exactly the old address change. Their
 * baselines came from the photo and are cleared, to be captured again. At most
 * a handful of rows, on the schedule they already have, so not a bulk operation
 * (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
export const TEST_INVOICE_0234 = {
  from: "https://httpbin.org/image/jpeg",
  to: "https://strale.io/sample-invoice.pdf",
} as const;

export async function runMigration0234_invoiceExtractTestInvoice(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  const res = await tx.execute(sql`
    UPDATE test_suites
       SET input = jsonb_set(input, '{url}', to_jsonb(${TEST_INVOICE_0234.to}::text)),
           baseline_output = NULL,
           baseline_captured_at = NULL,
           updated_at = now()
     WHERE capability_slug = 'invoice-extract'
       AND input->>'url' = ${TEST_INVOICE_0234.from}
    RETURNING id
  `);
  const rows = Array.isArray(res) ? res.length : ((res as { rows?: unknown[] }).rows?.length ?? 0);
  return {
    block: "0234_invoiceExtractTestInvoice",
    outcome: `${rows} suite(s) now read the sample invoice`,
    rows_affected: rows,
    duration_ms: Date.now() - startedAt,
  };
}
