import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

// ─── Block 0165: vendor_accounts rows for four paid vendors ────────────────
//
// cobalt, einsearch, sec-api and openapi are paid vendors whose executors
// call assertPaidCallAllowed(<name>) and, since this change, report a 401/403
// through recordVendorHttpFailure. That function UPDATEs the vendor's row, so
// with no row a refused key left no trace in the tower. These rows give it
// somewhere to land. Status starts 'unknown' (we have not measured anything),
// and monitor_mode is 'availability': none of the four has a known free
// balance endpoint, and a paid status call would be spend, so no balance
// adapter exists for them.
//
// ON CONFLICT DO NOTHING: a re-run, or an operator-edited row, is never
// overwritten.
export async function runMigration0165_seedVendorAccountsPaidCompanyData(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();

  const result = await tx.execute(sql`
    INSERT INTO vendor_accounts (
      provider_name, display_name, billing_model, plan_name, currency,
      payment_method, monitor_mode, status, status_reason, usage_unit, metadata
    ) VALUES
      ('cobalt', 'Cobalt Intelligence', 'pay_as_you_go', NULL, 'USD', 'unknown',
       'availability', 'unknown', 'Seeded; no balance endpoint known', 'lookup', '{}'::jsonb),
      ('einsearch', 'EINSearch', 'pay_as_you_go', NULL, 'USD', 'unknown',
       'availability', 'unknown', 'Seeded; no balance endpoint known', 'lookup', '{}'::jsonb),
      ('sec-api', 'sec-api.io', 'pay_as_you_go', NULL, 'USD', 'unknown',
       'availability', 'unknown', 'Seeded; no balance endpoint known', 'request', '{}'::jsonb),
      ('openapi', 'OpenAPI (openapi.com)', 'pay_as_you_go', NULL, 'EUR', 'unknown',
       'availability', 'unknown', 'Seeded; no balance endpoint known', 'request', '{}'::jsonb)
    ON CONFLICT (provider_name) DO NOTHING
  `);

  const rows = (result as { count?: number; rowCount?: number }).count
    ?? (result as { rowCount?: number }).rowCount
    ?? 0;
  return {
    block: "0165_seed_vendor_accounts_paid_company_data",
    outcome: rows > 0 ? "seeded vendor_accounts rows" : "vendor_accounts rows already present",
    rows_affected: rows,
    duration_ms: Date.now() - startedAt,
  };
}
