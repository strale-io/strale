/**
 * A row emptied by the 90-day content redaction must read as redacted on
 * every surface a customer or auditor uses, not as tampered with and not as
 * if its emptied content were what was sent.
 *
 * The 90-day sweep (data-retention.ts purgeCustomerContent) sets redacted_at
 * and leaves deleted_at null, so the row stays readable. Two surfaces got that
 * wrong:
 *   - GET /v1/transactions/:id/verify classified the row on deletedAt alone,
 *     re-hashed the emptied content and answered verified:false.
 *   - GET /v1/audit/:id served the record with no sign that its input had been
 *     removed.
 *
 * This drives both real routes against a real database, with the row redacted
 * by the same SQL fragment the sweep uses.
 */

import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { hashApiKey, getKeyPrefix } from "../lib/auth.js";
import { capabilities, transactions, users, wallets } from "../db/schema.js";
import { computeIntegrityHash, GENESIS_HASH } from "../lib/integrity-hash.js";
import { CUSTOMER_CONTENT_CLEAR_SQL, CUSTOMER_CONTENT_COLUMNS } from "../lib/customer-content.js";

if (process.env.DATABASE_URL_TEST) {
  process.env.FRONTEND_URL ??= "https://strale.io";
  process.env.AUDIT_HMAC_SECRET ??= "verify-redacted-secret-at-least-32-chars-0";
  process.env.ADMIN_SECRET ??= "verify-redacted-admin-secret-at-least-32-c";
  process.env.STRIPE_SECRET_KEY ??= "sk_test_verify_redacted_placeholder";
  process.env.STRIPE_WEBHOOK_SECRET ??= "whsec_verify_redacted_placeholder";
}

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("90-day-redacted rows on the verify and audit surfaces", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  let app: Awaited<typeof import("../app.js")>["app"];
  let generateAuditToken: (id: string) => { token: string; expiresAt: number };
  const seeded: { userId: string; walletId: string; capId: string }[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
    ({ app } = await import("../app.js"));
    ({ generateAuditToken } = await import("../lib/audit-token.js"));
  }, 120_000);

  afterAll(async () => {
    await client.end();
  });

  afterEach(async () => {
    for (const { userId, walletId, capId } of seeded) {
      await db.delete(transactions).where(eq(transactions.userId, userId));
      await db.delete(wallets).where(eq(wallets.id, walletId));
      await db.delete(users).where(eq(users.id, userId));
      await db.delete(capabilities).where(eq(capabilities.id, capId));
    }
    seeded.length = 0;
  });

  /**
   * A customer, a capability and one completed, hashed transaction 100 days
   * old. With `redact`, the row is then emptied exactly as the 90-day sweep
   * empties it.
   */
  async function seed(redact: boolean): Promise<{ apiKey: string; txnId: string }> {
    const userId = randomUUID();
    const walletId = randomUUID();
    const capId = randomUUID();
    const apiKey = `sk_live_${randomUUID().replace(/-/g, "")}`;
    seeded.push({ userId, walletId, capId });

    await db.insert(users).values({
      id: userId,
      email: `verify-redacted-${userId}@example.test`,
      apiKeyHash: hashApiKey(apiKey),
      keyPrefix: getKeyPrefix(apiKey),
    });
    await db.insert(wallets).values({ id: walletId, userId, balanceCents: 0 });

    const slug = `verify-redacted-${randomUUID().slice(0, 8)}`;
    await db.insert(capabilities).values({
      id: capId,
      slug,
      name: `Verify redacted probe ${slug}`,
      description: "Seeded by the verify-redacted test.",
      category: "developer-tools",
      inputSchema: { type: "object", properties: { company: { type: "string" } } },
      outputSchema: { type: "object", properties: { ok: { type: "boolean" } } },
      priceCents: 5,
      isActive: true,
      transparencyTag: "algorithmic",
      avgLatencyMs: 50,
      lifecycleState: "active",
      visible: true,
    });

    const txnId = randomUUID();
    const createdAt = new Date(Date.now() - 100 * 24 * 60 * 60 * 1000);
    const completedAt = new Date(createdAt.getTime() + 1000);
    const row = {
      id: txnId,
      userId,
      status: "completed",
      input: { company: "Example AB" },
      output: { ok: true },
      error: null,
      priceCents: 5,
      latencyMs: 1000,
      provenance: { source: "example", fetched_at: createdAt.toISOString() },
      auditTrail: null,
      transparencyMarker: "algorithmic",
      dataJurisdiction: "EU",
      createdAt,
      completedAt,
    };
    await db.insert(transactions).values({
      ...row,
      capabilityId: capId,
      previousHash: GENESIS_HASH,
      integrityHash: computeIntegrityHash(row, GENESIS_HASH),
      complianceHashState: "complete",
    });

    if (redact) {
      // The same fragment and columns as purgeCustomerContent.
      await db.execute(sql`
        UPDATE transactions
        SET ${CUSTOMER_CONTENT_CLEAR_SQL},
            redacted_at = NOW(),
            deletion_reason = 'content_retention_purge'
        WHERE id = ${txnId}
      `);
    }
    return { apiKey, txnId };
  }

  async function signedInVerify(apiKey: string, txnId: string) {
    const res = await app.request(`http://localhost/v1/transactions/${txnId}/verify`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(res.status).toBe(200);
    return (await res.json()) as any;
  }

  async function audit(txnId: string) {
    const { token, expiresAt } = generateAuditToken(txnId);
    const res = await app.request(
      `http://localhost/v1/audit/${txnId}?token=${token}&expires_at=${expiresAt}`,
    );
    expect(res.status).toBe(200);
    return (await res.json()) as any;
  }

  it("the fixture is real: the redacted row has redacted_at set, deleted_at null and emptied input", async () => {
    const { txnId } = await seed(true);
    const [row] = await db
      .select({
        deletedAt: transactions.deletedAt,
        redactedAt: transactions.redactedAt,
        input: transactions.input,
      })
      .from(transactions)
      .where(eq(transactions.id, txnId));
    expect(row.deletedAt).toBeNull();
    expect(row.redactedAt).not.toBeNull();
    expect(row.input).not.toEqual({ company: "Example AB" });
  });

  it("signed-in verify reports a redacted-only row as redacted, not broken", async () => {
    const { apiKey, txnId } = await seed(true);
    const body = await signedInVerify(apiKey, txnId);

    expect(body.verified).toBe(true);
    expect(body.redacted).toBe(true);
    expect(body.hash_valid).toBeNull();
    expect(body.chain.broken_links).toBe(0);
    expect(body.chain.redacted_links).toBe(1);
    expect(body.deletion_reason).toBe("content_retention_purge");
    expect(body.redaction_reason).toContain("90-day");
  });

  it("signed-in verify still verifies an untouched row", async () => {
    const { apiKey, txnId } = await seed(false);
    const body = await signedInVerify(apiKey, txnId);

    expect(body.verified).toBe(true);
    expect(body.redacted).toBe(false);
    expect(body.hash_valid).toBe(true);
    expect(body.deletion_reason).toBeUndefined();
  });

  it("a customer's own delete clears every column that can hold their content", async () => {
    const { apiKey, txnId } = await seed(false);
    await db
      .update(transactions)
      .set({
        error: "Example AB was not found",
        auditTrail: { company: "Example AB" },
        idempotencyKey: `order-${txnId}`,
        idempotencyFingerprint: "a".repeat(64),
      })
      .where(eq(transactions.id, txnId));
    const read = async () =>
      (await db.execute(sql`SELECT * FROM transactions WHERE id = ${txnId}`))[0] as Record<string, unknown>;
    const before = await read();
    for (const { column } of CUSTOMER_CONTENT_COLUMNS) expect(before[column], column).not.toBeNull();

    const res = await app.request(`http://localhost/v1/transactions/${txnId}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    expect(res.status).toBe(200);

    const after = await read();
    for (const { column, clearsTo } of CUSTOMER_CONTENT_COLUMNS) {
      expect(after[column], column).toEqual(clearsTo === "empty_json" ? {} : null);
    }
    expect(after.integrity_hash).toBe(before.integrity_hash);
    expect(after.price_cents).toBe(before.price_cents);
  });

  it("the audit record says its content was removed under the 90-day rule", async () => {
    const { txnId } = await seed(true);
    const body = await audit(txnId);

    expect(body.content_redacted).toBe(true);
    expect(body.deletion_reason).toBe("content_retention_purge");
    expect(typeof body.content_redacted_at).toBe("string");
    expect(body.content_redaction_notice).toContain("90-day");
    // The notice sits beside the record, not inside it.
    expect(body.audit.content_redacted).toBeUndefined();
  });

  it("an untouched audit record carries no redaction notice", async () => {
    const { txnId } = await seed(false);
    const body = await audit(txnId);

    expect(body.content_redacted).toBeUndefined();
    expect(body.content_redaction_notice).toBeUndefined();
  });
});
