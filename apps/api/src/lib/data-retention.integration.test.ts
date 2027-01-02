/**
 * The 3-year transactions sweep against a real Postgres (lib/data-retention.ts).
 *
 * Audit item #11, approved by Petter on 2026-12-21: when an audit record's
 * retention ends, the row stops saying whose it was. user_id, client_ip_hash
 * and client_meta are cleared with the content; a row on legal hold keeps
 * everything, and a younger row whose content was redacted at 90 days keeps
 * its account link, so the customer still sees their own history.
 *
 * What a mocked db cannot show: the redaction triggers (blocks 0103/0138) and
 * the receipt invariants (block 0108) let the update through.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { inArray, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { transactions, users } from "../db/schema.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("3-year transactions sweep against a real database", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  const userId = randomUUID();
  const txIds: string[] = [];

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 2 });
    db = drizzle(client);
    await db.insert(users).values({ id: userId, email: `ret-${userId}@example.test`, apiKeyHash: `hash-${userId}`, keyPrefix: "sk_test_ret" });
  }, 120_000);

  afterAll(async () => {
    if (txIds.length) await db.delete(transactions).where(inArray(transactions.id, txIds));
    await db.delete(users).where(eq(users.id, userId));
    await client.end();
  });

  async function seedTx(daysAgo: number, legalHold = false) {
    const at = new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000);
    const [row] = await db.insert(transactions).values({
      userId,
      capabilityId: null,
      status: "completed",
      input: { q: "customer text" },
      output: { a: "answer" },
      priceCents: 5,
      paymentMethod: "wallet",
      clientIpHash: "abcd1234abcd1234",
      clientMeta: { ua: "test-agent" },
      idempotencyKey: `order-${at.getTime()}`,
      idempotencyFingerprint: "f".repeat(64),
      legalHold,
      createdAt: at,
      completedAt: at,
    }).returning({ id: transactions.id });
    txIds.push(row!.id);
    return row!.id;
  }

  async function read(id: string) {
    const [row] = await db
      .select({
        userId: transactions.userId,
        clientIpHash: transactions.clientIpHash,
        clientMeta: transactions.clientMeta,
        input: transactions.input,
        idempotencyFingerprint: transactions.idempotencyFingerprint,
        deletedAt: transactions.deletedAt,
        redactedAt: transactions.redactedAt,
        deletionReason: transactions.deletionReason,
        priceCents: transactions.priceCents,
      })
      .from(transactions)
      .where(eq(transactions.id, id));
    return row!;
  }

  it("clears the account link past retention, keeps it on legal hold and for younger rows", async () => {
    const old = await seedTx(4 * 365);
    const oldAlreadyContentRedacted = await seedTx(4 * 365 + 1);
    const held = await seedTx(4 * 365, true);
    const young = await seedTx(100);

    // In production a row's content goes at 90 days, years before its 3-year
    // end: mark one that way, as the 90-day sweep leaves it.
    await db.update(transactions)
      .set({ input: {}, output: null, redactedAt: new Date(), deletionReason: "content_retention_purge" })
      .where(eq(transactions.id, oldAlreadyContentRedacted));

    const { cleanupOldTestData } = await import("./data-retention.js");
    await cleanupOldTestData();

    for (const id of [old, oldAlreadyContentRedacted]) {
      const row = await read(id);
      expect(row).toMatchObject({ userId: null, clientIpHash: null, clientMeta: null, input: {}, idempotencyFingerprint: null, deletionReason: "retention_purge", priceCents: 5 });
      expect(row.deletedAt).not.toBeNull();
      expect(row.redactedAt).not.toBeNull();
    }

    expect(await read(held)).toMatchObject({ userId, clientIpHash: "abcd1234abcd1234", idempotencyFingerprint: "f".repeat(64), deletedAt: null, redactedAt: null });

    const y = await read(young);
    expect(y).toMatchObject({ userId, clientIpHash: "abcd1234abcd1234", deletedAt: null, deletionReason: "content_retention_purge" });
    expect(y.redactedAt).not.toBeNull();
    // The 90-day sweep: an unsalted hash of a short input is that input to whoever guesses it.
    expect(y).toMatchObject({ input: {}, idempotencyFingerprint: null });
  }, 120_000);
});
