/**
 * A solution (bundle) run whose process died mid-way (audit 2026-12-20, 1.6).
 *
 * Solutions take their money through the same wallet reservation as single
 * tools, so the reservation reconciler is what gives a stranded one back. This
 * pins that for a solution row specifically: after the deadline the money
 * returns, the run is marked failed, and the customer's spendable balance is
 * whole again.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { randomUUID } from "node:crypto";

import { useTestDatabase } from "../test-support/integration-db.js";
import { users, wallets, walletTransactions, walletReservations, transactions } from "../db/schema.js";
import { readWalletSnapshot } from "../lib/wallet-service.js";

const DATABASE_URL_TEST = useTestDatabase();
const describeMaybe = DATABASE_URL_TEST ? describe : describe.skip;

describeMaybe("reservation reconciler recovers an abandoned solution run", () => {
  let client: ReturnType<typeof postgres>;
  let db: ReturnType<typeof drizzle>;
  const userId = randomUUID();
  const walletId = randomUUID();

  beforeAll(async () => {
    client = postgres(DATABASE_URL_TEST!, { max: 4 });
    db = drizzle(client);
  });

  afterAll(async () => {
    await db.delete(walletReservations).where(eq(walletReservations.userId, userId));
    await db.delete(transactions).where(eq(transactions.userId, userId));
    await db.delete(walletTransactions).where(eq(walletTransactions.walletId, walletId));
    await db.delete(wallets).where(eq(wallets.id, walletId));
    await db.delete(users).where(eq(users.id, userId));
    await client.end();
  });

  it("gives the money back and fails the run once the deadline has passed", async () => {
    await db.insert(users).values({
      id: userId,
      email: `sol-recover-${userId}@example.test`,
      apiKeyHash: `h-${userId}`,
      keyPrefix: userId.slice(0, 8),
    });
    // 1000 funded, 300 already taken by the stranded solution run.
    await db.insert(wallets).values({ id: walletId, userId, balanceCents: 700 });
    const [txn] = await db
      .insert(transactions)
      .values({
        userId,
        solutionSlug: "recover-test-solution",
        status: "executing",
        input: {},
        priceCents: 300,
        transparencyMarker: "algorithmic",
      })
      .returning({ id: transactions.id });
    const [res] = await db
      .insert(walletReservations)
      .values({
        walletId,
        userId,
        mode: "debit",
        amountCents: 300,
        state: "executing",
        transactionId: txn.id,
        deadlineAt: new Date(Date.now() - 60_000),
      })
      .returning({ id: walletReservations.id });

    const { runReservationReconcilerOnce } = await import("./reservation-reconciler.js");
    const summary = await runReservationReconcilerOnce();
    expect(summary.failed).toBe(0);
    expect(summary.released).toBeGreaterThanOrEqual(1);

    const [after] = await db.select().from(walletReservations).where(eq(walletReservations.id, res.id));
    expect(after.state).not.toBe("executing");
    const [t] = await db.select().from(transactions).where(eq(transactions.id, txn.id));
    expect(t.status).toBe("failed");
    const snap = await readWalletSnapshot(db as never, userId);
    expect(snap).toEqual({ balanceCents: 1000, heldCents: 0, availableCents: 1000 });
  });
});
