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
import { answerIsNotKept } from "../not-kept-outputs.js";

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
export async function recordedEnd(db: Pick<ReturnType<typeof getDb>, "select">, transactionId: string, slug: string): Promise<ApiError> {
  const [row] = await db.select({ status: transactions.status, priceCents: transactions.priceCents, isFreeTier: transactions.isFreeTier })
    .from(transactions).where(eq(transactions.id, transactionId)).limit(1);
  // next_step is always given: the default for this code is to retry, which would buy a finished call again.
  const ended = (message: string, details: { retryable: boolean; fix: string; next_step?: string }) =>
    apiError("transaction_finalization_failed", message, { transaction_id: transactionId, next_step: details.fix, ...details });
  if (row?.status !== "completed") {
    return ended(`${CLOSED} You were not charged.`, { retryable: true, fix: "Send the call again with a new Idempotency-Key." });
  }
  if (answerIsNotKept(slug)) {
    // The record has no answer to read (not-kept-outputs.ts), so a new call is the only way to one.
    return row.isFreeTier || row.priceCents === 0
      ? ended("The call finished, but its answer could not be sent and was not kept. You were not charged.",
        { retryable: false, fix: "Send a new call with a new Idempotency-Key." })
      : ended("The call finished, but its answer could not be sent and was not kept. You were charged for it.",
        {
          retryable: false, fix: "Send a new call with a new Idempotency-Key. It costs the normal price.",
          next_step: "Do not retry automatically: a new call is charged again. Send one only if you still want the answer.",
        });
  }
  return ended("The call finished, but its answer could not be sent.",
    { retryable: false, fix: `Read the answer with GET /v1/transactions/${transactionId}.` });
}
