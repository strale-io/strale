/**
 * A call ends once. jobs/reservation-reconciler.ts closes a call that has been
 * open for 15 minutes: the record says failed, the buyer has their money or free
 * call back, and the receipt and integrity hash are made from that. If the call
 * itself ends after all, its result is dropped. Writing it over the closed
 * record would leave a hash that no longer matches and an answer nobody paid for.
 *
 * So every UPDATE that ends a call is limited to `stillOpen`, and one that finds
 * no row tells the caller what the record says.
 */
import { and, eq, inArray } from "drizzle-orm";
import type { getDb } from "../../db/index.js";
import { transactions } from "../../db/schema.js";
import { apiError, type ApiError } from "../errors.js";
import { logWarn } from "../log.js";

export const stillOpen = (transactionId: string) =>
  and(eq(transactions.id, transactionId), inArray(transactions.status, ["executing", "deferred"]));

const CLOSED = "The call took too long and was closed, so its answer was not kept.";

/** Thrown where a result arrives for a call that is already closed, to undo what came with it. Never the tool's fault (execution-outcome.ts). */
export class CallAlreadyClosedError extends Error {
  constructor(transactionId: string) {
    super(CLOSED);
    this.name = "CallAlreadyClosedError";
    logWarn("late-call-result-dropped", "the call ended after it had been closed", { transaction_id: transactionId });
  }
}

/** The answer for a call whose end was already on record when it came to write one. */
export async function recordedEnd(db: Pick<ReturnType<typeof getDb>, "select">, transactionId: string): Promise<ApiError> {
  const [row] = await db.select({ status: transactions.status }).from(transactions).where(eq(transactions.id, transactionId)).limit(1);
  return row?.status === "completed"
    ? apiError("transaction_finalization_failed", "The call finished, but its answer could not be sent.", {
      transaction_id: transactionId, retryable: false, fix: `Read the answer with GET /v1/transactions/${transactionId}.`,
    })
    : apiError("transaction_finalization_failed", `${CLOSED} You were not charged.`, {
      transaction_id: transactionId, retryable: true, fix: "Send the call again with a new Idempotency-Key.",
    });
}
