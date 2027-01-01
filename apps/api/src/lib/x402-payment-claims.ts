import { and, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { transactions } from "../db/schema.js";
import { deployCommitOrNull } from "./receipt/deploy-identity.js";
import { openIntent } from "./x402-settlement-intent.js";
import { logError } from "./log.js";
import { outputForPersistence } from "./not-kept-outputs.js";
import type { WalletTx } from "./wallet-service.js";

const MAX_EXECUTIONS = 2;

async function attemptsForHash(tx: WalletTx, paymentHash: string): Promise<number> {
  const [row] = await tx.execute(sql`
    SELECT COALESCE(SUM((x402_execution_attempts->>'count')::integer), 0)::integer AS attempts
    FROM transactions WHERE x402_execution_attempts IS NOT NULL
      AND x402_execution_attempts->>'paymentHash' = ${paymentHash}
  `) as unknown as Array<{ attempts: number }>;
  return Number(row?.attempts ?? 0);
}

/** The unique hash slot serializes admission, including the durable retry budget. */
export async function claimX402Payment(paymentHash: string, capabilityId: string | null, solutionSlug: string | null, receiptRail: "x402" | "v1_do" = "x402"): Promise<string | null> {
  return getDb().transaction(async tx => {
    const [row] = await tx.insert(transactions).values({
      userId: null, capabilityId, solutionSlug, status: "executing", input: {}, priceCents: 0,
      paymentMethod: "x402", x402PaymentHash: paymentHash, isFreeTier: false,
      receiptRail, receiptDeployCommit: deployCommitOrNull(), complianceHashState: "deferred",
      x402ExecutionAttempts: { paymentHash, count: 0 },
    }).onConflictDoNothing().returning({ id: transactions.id });
    if (!row) return null;
    if (await attemptsForHash(tx, paymentHash) >= MAX_EXECUTIONS) {
      await tx.delete(transactions).where(eq(transactions.id, row.id));
      return null;
    }
    return row.id;
  });
}

async function lockClaim(tx: WalletTx, transactionId: string, paymentHash: string) {
  const [row] = await tx.select().from(transactions).where(and(
    eq(transactions.id, transactionId), eq(transactions.x402PaymentHash, paymentHash),
    eq(transactions.status, "executing"), isNull(transactions.x402SettlementId),
  )).for("update");
  if (!row) throw new Error("Payment claim is no longer owned by this request");
  return row;
}

/** Count each executor invocation, including a transient retry, before any vendor work. */
export async function beginX402Execution(transactionId: string, paymentHash: string): Promise<void> {
  await getDb().transaction(async tx => {
    const row = await lockClaim(tx, transactionId, paymentHash);
    if (await attemptsForHash(tx, paymentHash) >= MAX_EXECUTIONS) {
      throw new Error("Payment execution limit reached");
    }
    await tx.update(transactions).set({ x402ExecutionAttempts: {
      paymentHash, count: (row.x402ExecutionAttempts?.count ?? 0) + 1,
    } }).where(eq(transactions.id, transactionId));
  });
}

/**
 * What a payment is about to buy: the record as the request will write it, short
 * of saying that the call ended and was paid for. `output` is the whole answer;
 * only what may be kept of it is held (not-kept-outputs.ts).
 */
export type X402Answer = Omit<Partial<typeof transactions.$inferInsert>,
  "id" | "status" | "error" | "priceCents" | "completedAt" | "complianceHashState" | "x402SettlementId" | "x402PaymentHash"> & { output: unknown };

/** Undoes `X402Answer` on a claim nobody paid for: no answer, and no payer to count. */
const NO_ANSWER = { output: null, provenance: null, auditTrail: null, x402PayerHash: null };

/**
 * A janitor and an intent writer lock the claim first; a swept owner cannot settle.
 *
 * The answer goes on the claim before the money moves. From here the request and
 * jobs/settlement-reconciler.ts can both be the one that records the payment,
 * and whichever it is can record what was bought.
 */
export async function openClaimedX402Intent(transactionId: string, params: Parameters<typeof openIntent>[1], answer?: X402Answer) {
  return getDb().transaction(async tx => {
    await lockClaim(tx, transactionId, params.paymentHash);
    const intent = await openIntent(tx, params);
    if (answer) {
      // In a savepoint: an answer that cannot be held is no reason to refuse the
      // payment. The request still records it itself, as it normally does.
      const kept = { ...answer, output: outputForPersistence(params.slug, answer.output) };
      await tx.transaction(held => held.update(transactions).set(kept).where(eq(transactions.id, transactionId)))
        .catch(err => logError("x402-answer-not-held", err, { transaction_id: transactionId }));
    }
    return intent;
  });
}

/** The reconciler got to this payment first and recorded it with its answer, so a request that comes later has nothing left to write. */
export async function recordedForSettlement(transactionId: string, settlementId: string): Promise<boolean> {
  const rows = await getDb().select({ id: transactions.id }).from(transactions).where(and(
    eq(transactions.id, transactionId), eq(transactions.status, "completed"), eq(transactions.x402SettlementId, settlementId),
  )).limit(1);
  return rows.length > 0;
}

export async function releaseX402Claim(transactionId: string, paymentHash: string, executionStarted: boolean): Promise<void> {
  const db = getDb();
  const owned = and(eq(transactions.id, transactionId), eq(transactions.x402PaymentHash, paymentHash),
    eq(transactions.status, "executing"), isNull(transactions.x402SettlementId));
  if (!executionStarted) {
    await db.delete(transactions).where(owned);
    return;
  }
  await db.update(transactions).set({
    ...NO_ANSWER, x402PaymentHash: null, status: "failed", complianceHashState: "pending",
    error: "Request ended before payment settlement", completedAt: new Date(),
  }).where(owned);
}

/** Called by the existing minute sweeper. Lock first, then check intents in a fresh snapshot. */
export async function releaseStaleX402Claims(tx: WalletTx, limit: number): Promise<number> {
  const rows = await tx.execute(sql`
    SELECT id, x402_payment_hash, x402_execution_attempts FROM transactions t
    WHERE payment_method = 'x402' AND status = 'executing'
      AND x402_payment_hash IS NOT NULL AND x402_settlement_id IS NULL
      AND created_at < now() - interval '10 minutes'
      AND NOT EXISTS (SELECT 1 FROM x402_settlement_intents i WHERE i.payment_hash = t.x402_payment_hash)
    ORDER BY created_at LIMIT ${limit} FOR UPDATE SKIP LOCKED
  `) as unknown as Array<{ id: string; x402_payment_hash: string; x402_execution_attempts: { count: number } | null }>;
  let released = 0;
  for (const row of rows) {
    // Separate statement after acquiring the row lock: an intent writer may
    // have committed while the first statement was acquiring its snapshot.
    const intents = await tx.execute(sql`SELECT id FROM x402_settlement_intents WHERE payment_hash = ${row.x402_payment_hash} LIMIT 1`);
    if (intents.length) continue;
    if ((row.x402_execution_attempts?.count ?? 0) === 0) {
      await tx.delete(transactions).where(eq(transactions.id, row.id));
    } else {
      await tx.update(transactions).set({ x402PaymentHash: null, status: "failed",
        error: "Execution abandoned before settlement intent", completedAt: new Date(), complianceHashState: "pending",
      }).where(eq(transactions.id, row.id));
    }
    released++;
  }
  return released;
}

export async function findCachedX402Response(
  paymentHash: string,
): Promise<Pick<typeof transactions.$inferSelect, "id" | "status" | "output" | "latencyMs" | "priceCents" | "provenance" | "auditTrail" | "capabilityId" | "solutionSlug"> & { settlementId: string | null } | null> {
  const db = getDb();
  const rows = await db
    .select({
      id: transactions.id,
      priceCents: transactions.priceCents,
      provenance: transactions.provenance,
      auditTrail: transactions.auditTrail,
      status: transactions.status,
      output: transactions.output,
      latencyMs: transactions.latencyMs,
      settlementId: transactions.x402SettlementId,
      capabilityId: transactions.capabilityId,
      solutionSlug: transactions.solutionSlug,
    })
    .from(transactions)
    .where(eq(transactions.x402PaymentHash, paymentHash))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * A payment is bound to the work it was first claimed for. Two capabilities at
 * the same price verify the same signed authorization, so a replay must match
 * the stored row's capability and solution before its output is served.
 */
export function x402PaymentBoundElsewhere(
  row: { capabilityId?: string | null; solutionSlug?: string | null },
  work: { capabilityId: string | null; solutionSlug: string | null },
): boolean {
  return (row.capabilityId ?? null) !== work.capabilityId || (row.solutionSlug ?? null) !== work.solutionSlug;
}

/**
 * The reconciler learned from the chain that this payment's authorization
 * expired unspent, so nothing was charged. Finalize the pre-execution claim
 * the way `releaseX402Claim(executionStarted=true)` does: failed, hash slot
 * freed, still auditable. Returns how many claim rows were closed (0 or 1).
 */
export async function finalizeExpiredX402Claim(tx: WalletTx, paymentHash: string): Promise<number> {
  const rows = await tx.update(transactions).set({
    ...NO_ANSWER, x402PaymentHash: null, status: "failed", complianceHashState: "pending",
    error: "Payment authorization expired unspent (verified on-chain); nothing was charged",
    completedAt: new Date(),
  }).where(and(eq(transactions.x402PaymentHash, paymentHash),
    eq(transactions.status, "executing"), isNull(transactions.x402SettlementId)))
    .returning({ id: transactions.id });
  return rows.length;
}
