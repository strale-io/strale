import { sql } from "drizzle-orm";
import { X402_PAYABLE_LIFECYCLE_STATES } from "../../lib/x402-eligibility.js";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0176 — open the x402 rail for listed web and developer tools that
 * were never put on it (2026-12-22).
 *
 * Source: research PR #1232 (docs/research/2026-12-22-x402-market.md §7.1),
 * item 8 of the 2026-12-22 research triage. That report counts 56 active
 * manifests missing from /x402/catalog. Most of them are dark (not visible)
 * or fall in a group this block deliberately leaves alone (personal data,
 * compliance and screening, company data, finance, free tier). Comparing the
 * public GET /v1/capabilities with GET /x402/catalog on 2026-12-22 left two
 * listed web/developer tools that are sold on the wallet rail but not on
 * x402. Neither was ever switched off on purpose: both were created in
 * commit 3c112251 (2026-04-11) with the pre-merge-check bundle, and no block,
 * decision or deactivation reason names them since.
 *
 * x402_enabled is a DB-only field (capability-field-authority.ts: "operator-
 * toggled ... DB-driven, no-deploy"); no manifest field or boot sync writes
 * it, so a ledgered block is the codebase's mechanism (0100, 0112, 0162).
 *
 * What it writes: x402_enabled = true (and updated_at) for the slugs in
 * X402_ENABLE_0176, and nothing else. It never sets anything to false and
 * never touches visible or lifecycle_state. Each row must already be in the
 * exact shape the x402 catalogue would serve, so the change is the rail
 * switch alone:
 *   - is_active, visible, marketplace_eligible, lifecycle 'active' or
 *     'probation' (X402_PAYABLE_LIFECYCLE_STATES, the gateway's catalogue
 *     filter in x402-gateway-v2.ts), and
 *     no deactivation_reason (a human "no" is never re-litigated);
 *   - visible is required, not only checked: block 0099's CHECK forbids
 *     is_active AND NOT visible AND x402_enabled, so a dark row is skipped,
 *     never half-listed;
 *   - not free tier, no personal data, gdpr_art_22_classification
 *     'data_lookup': the exclusions re-checked against the row as it is in
 *     production, not only against the manifest (the test checks those);
 *   - avg_latency_ms at or under ASYNC_THRESHOLD_MS (10 s,
 *     lib/execution-routing.ts): the x402 rails run synchronously, so an
 *     async-path capability would do its work and then fail unpaid, the
 *     rule capability-promotion.ts applies before opening x402.
 * A row in any other state is left exactly as it is.
 *
 * Once only (startup_migration_ledger key X402_ENABLE_0176_LEDGER_KEY, and
 * run policy "once"): if the quality floor or an operator later takes one of
 * these off x402, a later boot does not put it back.
 *
 * Evidence: each opened row gets a health_monitor_events row in the same
 * statement. Its action_taken, 'x402_opened', deliberately does not match
 * LISTING_EVENT_MATCH_SQL ('promoted%'), so it does not restart the quality
 * floor's 30-day window: these tools were already listed and their history
 * on the wallet rail still counts.
 *
 * Two rows at most; no bulk operation (DEC-20260504-B). Only strings and
 * integers are bound; no Date or Buffer reaches a sql template
 * (DEC-20260504-A).
 *
 * Authority: DEC-20260815-A (Claude decides-then-tells on turning services
 * on, inside the existing price band); DEC-20261220-B (x402 is a primary
 * rail again).
 */

export interface X402Enable0176 {
  slug: string;
  /** Catalogue price, EUR cents (manifest price_cents). */
  priceCents: number;
  why: string;
}

export const X402_ENABLE_0176: readonly X402Enable0176[] = [
  {
    slug: "diff-review",
    priceCents: 10,
    why:
      "developer-tools; reviews a caller-supplied git diff with the default Claude model. " +
      "No personal data, not free tier, data_lookup default. External cost 1 cent " +
      "(llm-capability-costs.ts) against a 10 cent price. The prompt is bounded: " +
      "diff 12,000, context 2,000 and focus 200 characters.",
  },
  {
    slug: "workflow-security-audit",
    priceCents: 3,
    why:
      "security (developer tool); static analysis of a caller-supplied GitHub Actions " +
      "workflow, pure computation, no upstream. No personal data, not free tier, " +
      "data_lookup default, zero external cost. Input is capped at 64 KB before " +
      "parsing, an aliased job or step list is audited once, and steps walked and " +
      "findings returned are capped (workflow-security-audit.alias-bomb.test.ts); " +
      "js-yaml's merge-key budget refuses merge bombs (merge-bomb.test.ts).",
  },
];

/** Block label and startup_migration_ledger key (one id, as block 0112). */
const BLOCK = "0176_x402EnableWebDevTools";
export const X402_ENABLE_0176_LEDGER_KEY = BLOCK;

/** Mirrors ASYNC_THRESHOLD_MS in lib/execution-routing.ts (asserted by the test). */
export const X402_SYNC_LATENCY_CEILING_MS_0176 = 10_000;

const rowsOf = (res: unknown): Array<Record<string, unknown>> =>
  Array.isArray(res) ? (res as Array<Record<string, unknown>>) : [];

export async function runMigration0176_x402EnableWebDevTools(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  await tx.execute(sql`
    CREATE TABLE IF NOT EXISTS startup_migration_ledger (
      block text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now(),
      rows_affected integer NOT NULL DEFAULT 0
    )`);

  const prior = rowsOf(
    await tx.execute(sql`
      SELECT block FROM startup_migration_ledger WHERE block = ${BLOCK}
    `),
  );
  if (prior.length > 0) {
    return {
      block: BLOCK,
      outcome: "no change (already applied once; a later delisting is not undone)",
      rows_affected: 0,
      duration_ms: Date.now() - startedAt,
    };
  }

  const slugList = sql.join(
    X402_ENABLE_0176.map((e) => sql`${e.slug}`),
    sql`, `,
  );
  // The rail's own lifecycle rule (lib/x402-eligibility.ts), not a copy of it.
  const lifecycleList = sql.join(
    X402_PAYABLE_LIFECYCLE_STATES.map((s) => sql`${s}`),
    sql`, `,
  );
  const details = JSON.stringify({
    mode: "enforce",
    dec: "DEC-20260815-A",
    reason:
      "x402 opened for a listed web/developer tool that was never on the rail " +
      "(research PR #1232, 2026-12-22 triage item 8). Already visible and sold on " +
      "the wallet rail; no personal data, not free tier, data_lookup, synchronous.",
    source: "startup-migration 0176",
  });

  // One statement, so a flag flip never lands without its event.
  const opened = rowsOf(
    await tx.execute(sql`
      WITH opened AS (
        UPDATE capabilities
           SET x402_enabled = true,
               updated_at = now()
         WHERE slug IN (${slugList})
           AND x402_enabled = false
           AND is_active = true
           AND visible = true
           AND marketplace_eligible = true
           AND lifecycle_state IN (${lifecycleList})
           AND deactivation_reason IS NULL
           AND is_free_tier = false
           AND processes_personal_data = false
           AND gdpr_art_22_classification = 'data_lookup'
           AND COALESCE(avg_latency_ms, 0) <= ${X402_SYNC_LATENCY_CEILING_MS_0176}
        RETURNING slug
      ), events AS (
        INSERT INTO health_monitor_events
          (event_type, capability_slug, tier, action_taken, details, human_override)
        SELECT 'capability_promotion', slug, 1, 'x402_opened', ${details}::jsonb, true
          FROM opened
        RETURNING capability_slug
      )
      SELECT slug FROM opened
    `),
  );
  const openedSlugs = opened.map((r) => String(r.slug)).sort();

  await tx.execute(sql`
    INSERT INTO startup_migration_ledger (block, rows_affected)
    VALUES (${BLOCK}, ${openedSlugs.length})
    ON CONFLICT (block) DO NOTHING
  `);

  const skipped = X402_ENABLE_0176.map((e) => e.slug)
    .filter((s) => !openedSlugs.includes(s))
    .sort();
  return {
    block: BLOCK,
    outcome:
      `x402 opened for ${openedSlugs.length}: ${openedSlugs.join(", ") || "none"}` +
      (skipped.length > 0 ? `; left as they are (not in the servable shape): ${skipped.join(", ")}` : ""),
    rows_affected: openedSlugs.length,
    duration_ms: Date.now() - startedAt,
  };
}
