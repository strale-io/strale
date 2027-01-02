import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0231: bundles that run whois-lookup say which endings it does not
 * cover (DEC-20270102-H, 2027-01-02, "Stop them and ask").
 *
 * whois-lookup refuses .uk, .no, .fr, .br and .biz since the same release. The
 * step then has no answer, the bundle's other steps still run, and the bundle
 * costs the same, so its text has to say so. db/solution-catalogue.ts and
 * db/kyb-solution-builders.ts carry the same words, but reach production only
 * through seed-solutions.ts, a manual script. The two tools' own texts need no
 * block: the boot text sync publishes them from their manifests.
 *
 * Each change is one phrase in one column, matched on the phrase itself, so the
 * rest of a live text, and a text that no longer has the phrase, is left as it
 * is. No new phrase contains the old one, so a second run writes 0 rows.
 *
 * Narrowing only (DEC-20260822-A part 2). solutions.updated_at is not written
 * (a copy-only change, as in blocks 0123, 0154 and 0188). At most the eight
 * bundles named and the KYB Complete and Invoice Verify bundle of each country;
 * no bulk operation (DEC-20260504-B). Only strings are bound (DEC-20260504-A).
 */
export interface EndingCopyChange {
  /** One slug, or a prefix ending in %. */
  slug: string;
  column: "description" | "long_description";
  from: string;
  to: string;
}

const COMMON_TLDS = {
  column: "long_description",
  from: "for domains under common TLDs)",
  to: "for domains under common TLDs, not .uk, .no, .fr, .br or .biz)",
} as const;
const COUNTRY_CHECKS = {
  column: "long_description",
  from: "domain reputation, WHOIS, ",
  to: "domain reputation, WHOIS (not for .uk, .no, .fr, .br or .biz domains), ",
} as const;

export const ENDING_COPY_CHANGES_0231: readonly EndingCopyChange[] = [
  { slug: "domain-intel", ...COMMON_TLDS },
  { slug: "vendor-risk-assess", ...COMMON_TLDS },
  { slug: "lead-enrich", ...COMMON_TLDS },
  { slug: "company-intelligence-sdr", ...COMMON_TLDS },
  { slug: "domain-trust", ...COMMON_TLDS },
  {
    slug: "defi-risk-check",
    column: "long_description",
    from: "looks up WHOIS records. ",
    to: "looks up WHOIS records (not for .uk, .no, .fr, .br or .biz domains). ",
  },
  {
    slug: "crypto-counterparty-kyb",
    column: "long_description",
    from: "looks up WHOIS records, ",
    to: "looks up WHOIS records (not for .uk, .no, .fr, .br or .biz domains), ",
  },
  {
    slug: "web3-dapp-trust",
    column: "description",
    from: "WHOIS data, ",
    to: "WHOIS data (not for .uk, .no, .fr, .br or .biz domains), ",
  },
  { slug: "kyb-complete-%", ...COUNTRY_CHECKS },
  { slug: "invoice-verify-%", ...COUNTRY_CHECKS },
];

export async function runMigration0231_narrowWhoisEndingsCopy(tx: MigrationExecutor): Promise<BlockResult> {
  const startedAt = Date.now();
  let changed = 0;
  for (const { slug, column, from, to } of ENDING_COPY_CHANGES_0231) {
    const result = await tx.execute(column === "description"
      ? sql`
          UPDATE solutions SET description = replace(description, ${from}, ${to})
           WHERE slug LIKE ${slug} AND strpos(description, ${from}) > 0`
      : sql`
          UPDATE solutions SET long_description = replace(long_description, ${from}, ${to})
           WHERE slug LIKE ${slug} AND strpos(long_description, ${from}) > 0`);
    changed += (result as { count?: number }).count ?? 0;
  }
  return {
    block: "0231_narrowWhoisEndingsCopy",
    outcome: changed === 0
      ? "no change (already applied, absent, or the text has changed)"
      : `${changed} bundle text(s) name the endings whois-lookup does not cover`,
    rows_affected: changed,
    duration_ms: Date.now() - startedAt,
  };
}
