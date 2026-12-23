import { sql } from "drizzle-orm";
import type { MigrationExecutor, BlockResult } from "../types.js";

/**
 * Block 0183: narrow the email-audit bundle's copy (2026-12-23).
 *
 * It promised "the complete deliverability audit" and "every factor that
 * determines inbox placement". The bundle reads DNS records and the SSL
 * certificate, and its one blocklist lookup asks only SpamCop, about the
 * domain's own address and not its mail servers'. db/solution-catalogue.ts
 * holds the same new text, but reaches production only through a manual script.
 *
 * Each column is written only while it holds the exact text it replaces, read
 * from GET /v1/solutions/email-audit on 2026-12-23. One row; updated_at is not
 * written (copy only, as in block 0154).
 */
export const EMAIL_AUDIT_SLUG = "email-audit";

export const EMAIL_AUDIT_DESCRIPTION = {
  from: "Will emails to this domain actually arrive? SPF, DKIM, DMARC, MX records, SSL, and blacklist status — the complete deliverability audit.",
  to: "Will emails to this domain actually arrive? SPF, DKIM, DMARC, MX records, SSL, and whether one public blocklist (SpamCop) lists the website's address.",
};

export const EMAIL_AUDIT_LONG_DESCRIPTION = {
  from: "Checks every factor that determines inbox placement: SPF record configuration, DKIM signing, DMARC policy, MX record health, SSL certificate status, and blacklist presence. Use when evaluating email infrastructure for lead qualification, vendor assessment, or monitoring your own domain's deliverability.",
  to: "Checks SPF record configuration, DKIM signing, DMARC policy, MX records, SSL certificate status, and whether one public blocklist (SpamCop) lists the website's IPv4 address. The mail servers' addresses are not checked against a blocklist. Use when evaluating email infrastructure for lead qualification, vendor assessment, or monitoring your own domain's deliverability.",
};

export async function runMigration0183_narrowEmailAuditCopy(
  tx: MigrationExecutor,
): Promise<BlockResult> {
  const startedAt = Date.now();
  const rowCount = (res: unknown) => (res as { count?: number }).count ?? 0;

  const description = rowCount(
    await tx.execute(sql`
      UPDATE solutions
         SET description = ${EMAIL_AUDIT_DESCRIPTION.to}
       WHERE slug = ${EMAIL_AUDIT_SLUG}
         AND description = ${EMAIL_AUDIT_DESCRIPTION.from}
    `),
  );
  const longDescription = rowCount(
    await tx.execute(sql`
      UPDATE solutions
         SET long_description = ${EMAIL_AUDIT_LONG_DESCRIPTION.to}
       WHERE slug = ${EMAIL_AUDIT_SLUG}
         AND long_description = ${EMAIL_AUDIT_LONG_DESCRIPTION.from}
    `),
  );

  const total = description + longDescription;
  return {
    block: "0183_narrowEmailAuditCopy",
    outcome:
      total === 0
        ? "no change (email-audit copy already narrowed, or edited since)"
        : `email-audit copy narrowed (description ${description}, long_description ${longDescription})`,
    rows_affected: total,
    duration_ms: Date.now() - startedAt,
  };
}
