/**
 * A call ends once. jobs/reservation-reconciler.ts closes a call that has been
 * open for 15 minutes: the record says failed, the buyer has their money or free
 * call back, and the receipt and integrity hash are made from that. If the call
 * itself ends after all, its result is dropped. Writing it over the closed
 * record would leave a hash that no longer matches and an answer nobody paid for.
 *
 * So every UPDATE that ends a call is limited to `stillOpen`, and one that finds
 * no row tells the caller what the record says.
 *
 * An error from that UPDATE does not say that nothing was written. The database
 * may have committed it and the connection may have broken before we heard so.
 * So the writes that end a call go through `confirmedEnd`, which reads the record
 * before anyone is told what the call cost. The two that end an x402 call as
 * failed (dispatch.ts) do not need it: no payment was taken.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { getDb } from "../../db/index.js";
import { transactions } from "../../db/schema.js";
import { apiError, type ApiError } from "../errors.js";
import { logError, logWarn } from "../log.js";
import { answerIsNotKept } from "../not-kept-outputs.js";
import { ReservationNotOpenError } from "../wallet-reservations.js";

export const stillOpen = (transactionId: string) =>
  and(eq(transactions.id, transactionId), inArray(transactions.status, ["executing", "deferred"]));

const CLOSED = "The call took too long and was closed, so its answer was not kept.";

/** Thrown where a result arrives for a call that is already closed, to undo what came with it. Never the tool's fault (execution-outcome.ts). */
export class CallAlreadyClosedError extends Error {
  constructor(transactionId: string, had: "result" | "failure" = "result") {
    super(CLOSED);
    this.name = "CallAlreadyClosedError";
    if (had === "result") logWarn("late-call-result-dropped", "the call ended after it had been closed", { transaction_id: transactionId });
    else logWarn("late-call-failure-not-written", "the call had ended before its failure was written", { transaction_id: transactionId });
  }
}

type Db = ReturnType<typeof getDb>;

/**
 * Run the write that ends a call, and when it throws, look whether it was
 * recorded all the same. Returns null when it was: everything in that
 * transaction happened, only its result is lost. Throws the error when it was
 * not, or when the record cannot be read.
 *
 * `completedAt` must be the value the write gives the row: it tells this write
 * from another one that ended the call. FOR UPDATE waits for a commit that is
 * still under way.
 */
export async function confirmedEnd<T>(db: Db, transactionId: string, completedAt: Date, write: () => Promise<T>): Promise<T | null> {
  try {
    return await write();
  } catch (err) {
    if (err instanceof CallAlreadyClosedError || err instanceof ReservationNotOpenError) throw err; // ours, from before the commit
    const row = await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
      return (await tx.select({ completedAt: transactions.completedAt }).from(transactions)
        .where(eq(transactions.id, transactionId)).for("update"))[0];
    }).catch((readErr: unknown) => {
      logError("call-end-not-confirmed", readErr, { transaction_id: transactionId });
      return undefined;
    });
    if (row?.completedAt?.getTime() !== completedAt.getTime()) throw err;
    logWarn("call-end-recorded-despite-error", "the end of the call was recorded although its write reported an error", {
      transaction_id: transactionId, error: err instanceof Error ? err.name : typeof err,
    });
    return null;
  }
}

/**
 * For a call whose end could be neither written nor read. `internal_error` is
 * the code after which our clients keep the Idempotency-Key and say that the
 * call may have been charged (packages/mcp-server/src/charge-safety.ts).
 */
export function outcomeUnknown(transactionId: string): ApiError {
  const fix = `Check GET /v1/transactions/${transactionId} before you send the call again. A call that failed is not charged, and one that still says "executing" is closed after about 15 minutes and not charged either.`;
  return apiError("internal_error", "We could not confirm how this call ended, so we do not know yet whether you were charged.",
    { transaction_id: transactionId, retryable: false, fix, next_step: fix });
}

/** The answer for a call whose end was already on record when it came to write one. */
export async function recordedEnd(db: Pick<Db, "select">, transactionId: string, slug: string): Promise<ApiError> {
  const [row] = await db.select({ status: transactions.status, priceCents: transactions.priceCents, isFreeTier: transactions.isFreeTier })
    .from(transactions).where(eq(transactions.id, transactionId)).limit(1)
    .catch((err: unknown) => {
      logError("call-end-not-read", err, { transaction_id: transactionId });
      return [];
    });
  if (!row) return outcomeUnknown(transactionId);
  // next_step is always given: the default for this code is to retry, which would buy a finished call again.
  const ended = (message: string, details: { retryable: boolean; fix: string; next_step?: string }) =>
    apiError("transaction_finalization_failed", message, { transaction_id: transactionId, next_step: details.fix, ...details });
  if (row.status !== "completed") {
    return ended(`${CLOSED} You were not charged.`, { retryable: true, fix: "Send the call again with a new Idempotency-Key." });
  }
  const free = row.isFreeTier || row.priceCents === 0;
  if (answerIsNotKept(slug)) {
    // The record has no answer to read (not-kept-outputs.ts), so a new call is the only way to one.
    return free
      ? ended("The call finished, but its answer could not be sent and was not kept. You were not charged.",
        { retryable: false, fix: "Send a new call with a new Idempotency-Key." })
      : ended("The call finished, but its answer could not be sent and was not kept. You were charged for it.",
        {
          retryable: false, fix: "Send a new call with a new Idempotency-Key. It costs the normal price.",
          next_step: "Do not retry automatically: a new call is charged again. Send one only if you still want the answer.",
        });
  }
  return ended(`The call finished, but its answer could not be sent. You were ${free ? "not " : ""}charged for it.`,
    { retryable: false, fix: `Read the answer with GET /v1/transactions/${transactionId}. That costs nothing.` });
}
