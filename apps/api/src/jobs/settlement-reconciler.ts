import { releaseStaleX402Claims } from "../lib/x402-payment-claims.js";
import { markJobSuccess } from "../lib/job-heartbeats.js";
/**
 * x402 settlement reconciler (WP5).
 *
 * WP3's reconciler releases wallet reservations a crash abandoned. This one
 * cannot do the equivalent, because an x402 settlement is irreversible: there
 * is no "give it back". What it can do is make sure that money which moved is
 * always recorded, and that money which MIGHT have moved is always escalated
 * rather than quietly forgotten.
 *
 * Three populations, and the difference between them is the whole design:
 *
 *   settled, transaction row exists   → discharge the intent. Bookkeeping only.
 *   settled, no transaction row       → recreate the row. We know the money
 *                                       moved and we know what it was for; this
 *                                       is the case the orphan table was meant
 *                                       to catch and could not, because its
 *                                       catch block died with the process. The
 *                                       claim normally holds the answer from
 *                                       before the money moved, and then the
 *                                       row is the one the request would have
 *                                       written.
 *   settling, no settlement id        → WE DO NOT KNOW. The process died during
 *                                       the facilitator call. Alert. Never guess.
 *
 * That last one is the honest part. Assuming it settled invents revenue and
 * tells a customer they paid when they may not have; assuming it did not gives
 * away work that may have been paid for. Only an on-chain query resolves it,
 * and the platform has no such query today. So the job escalates and leaves the
 * row exactly as it found it — a stuck row an operator can see beats a wrong
 * number nobody can find.
 */

import { and, eq, isNull, sql } from "drizzle-orm";
import { deployCommitOrNull } from "../lib/receipt/deploy-identity.js";
import { settleExecutionReceipt } from "../lib/receipt/settle.js";

import { getDb } from "../db/index.js";
import { transactions } from "../db/schema.js";
import { log, logError } from "../lib/log.js";
import { alertOnce } from "../lib/alert-once.js";
import { pgErrorCode } from "../lib/db-error.js";
import {
  countEscalated,
  escalateIntent,
  findAbandonedIntents,
  markFailed,
  markRecordedBySettlement,
  markSettledFromChain,
  recordChainCheck,
} from "../lib/x402-settlement-intent.js";
import { checkAuthorizationOnChain } from "../lib/x402-chain-status.js";
import { eurCentsToUsdcAtomic } from "../lib/x402-gateway.js";
import { finalizeExpiredX402Claim } from "../lib/x402-payment-claims.js";
import { capabilities, x402OrphanSettlements } from "../db/schema.js";

/**
 * Distinct from the WP3 reconciler's lock. Two jobs sweeping different tables
 * must not serialise behind each other; sharing an id would make the slower one
 * silently starve the other on a busy replica.
 */
const ADVISORY_LOCK_ID = 20260822;

/** How long to suppress a repeat of the same alert. */
const ALERT_COOLDOWN_MS = 6 * 60 * 60 * 1000;

/** Bounded per tick — DEC-20260504-B. */
const BATCH_SIZE = 25;
/** Chain lookups per tick (each is up to ~4 RPC calls with 5s timeouts). The rest wait for the next tick. */
export const CHAIN_LOOKUPS_PER_TICK = 10;
/** After this many inconclusive chain checks (~5 min apart, so about an hour) hand the row to a person. */
export const MAX_CHAIN_CHECKS = 12;
const TICK_INTERVAL_MS = 60_000;
const STARTUP_DELAY_MS = 60_000;

export interface ReconcileSettlementsSummary {
  examined: number;
  staleClaimsReleased: number;
  /** Intents whose transaction row already existed; bookkeeping caught up. */
  discharged: number;
  /** Rows recreated for settlements that moved money and lost their record. */
  recovered: number;
  /** Interrupted mid-facilitator. Cannot be resolved from our side. */
  escalated: number;
  /** Chain said the authorization was spent: handled as settled (row recovered). */
  chainSettled: number;
  /** Chain said the authorization expired unspent: intent failed, claim closed, nothing charged. */
  chainFailed: number;
  /** Chain could not say yet; re-checked on a later tick. */
  chainPending: number;
  /** Not looked up this tick because the per-tick lookup cap was reached. */
  chainDeferred: number;
  failed: number;
}

/**
 * The least USDC (atomic units) that counts as "paid us" for an intent. The
 * priceUsd column holds four decimals, so it can sit a hair above the exact
 * amount the payer signed; allow that rounding (100 atomic = $0.0001).
 */
export function minPaidAtomic(intent: { priceCents: number; priceUsd: string | null }): bigint {
  const exactRaw = BigInt(eurCentsToUsdcAtomic(intent.priceCents));
  // Never below one atomic unit: a zero or negative floor would accept any transfer.
  const exact = exactRaw > 0n ? exactRaw : 1n;
  if (intent.priceUsd == null || !(Number(intent.priceUsd) > 0)) return exact;
  const fromUsd = BigInt(Math.floor(Number(intent.priceUsd) * 1_000_000)) - 100n;
  const low = fromUsd < exact ? fromUsd : exact;
  return low > 0n ? low : 1n;
}

export async function reconcileSettlementsOnce(): Promise<ReconcileSettlementsSummary> {
  const db = getDb();
  const summary: ReconcileSettlementsSummary = {
    examined: 0,
    staleClaimsReleased: 0,
    discharged: 0,
    recovered: 0,
    escalated: 0,
    chainSettled: 0,
    chainFailed: 0,
    chainPending: 0,
    chainDeferred: 0,
    failed: 0,
  };
  let chainLookups = 0;

  // Cross-replica: one sweeper at a time, so the batch bound means what it says
  // rather than being multiplied by the replica count. Transaction-scoped like
  // the WP3 reconciler's, so it releases even if this process dies holding it.
  const abandoned = await db.transaction(async (tx) => {
    const [lock] = (await tx.execute(
      sql`SELECT pg_try_advisory_xact_lock(${ADVISORY_LOCK_ID}) AS acquired`,
    )) as unknown as Array<{ acquired?: boolean }>;
    if (!lock?.acquired) return null;
    summary.staleClaimsReleased = await releaseStaleX402Claims(tx, BATCH_SIZE);
    return findAbandonedIntents(tx, BATCH_SIZE);
  });

  // Another replica is on this tick. Not an error.
  if (abandoned === null) return summary;

  {
    summary.examined = abandoned.length;

    for (const found of abandoned) {
      let intent = found;
      try {
        if (intent.state === "settling" && !intent.settlementId) {
          const ref =
            intent.payerAddress && intent.authorizationNonce && intent.authorizationValidBefore
              ? {
                  payerAddress: intent.payerAddress,
                  nonce: intent.authorizationNonce,
                  validBefore: intent.authorizationValidBefore,
                  openedAt: intent.createdAt,
                  minAtomic: minPaidAtomic(intent),
                }
              : null;
          if (ref) {
            if (chainLookups >= CHAIN_LOOKUPS_PER_TICK) {
              // Untouched on purpose: still stale, picked up next tick.
              summary.chainDeferred += 1;
              continue;
            }
            chainLookups += 1;
            const verdict = await checkAuthorizationOnChain(ref);
            if (verdict.kind === "spent") {
              // Money moved. Treat exactly like a facilitator answer we lost:
              // fall through to the settled-without-row recovery below.
              const ok = await markSettledFromChain(db, {
                intentId: intent.id,
                settlementId: verdict.settlementId,
              });
              if (!ok) {
                // Could not move the row (a duplicate settlement id, a row that
                // moved on, a swallowed error). Count the lookup and escalate at
                // the limit so the row cannot stay the oldest and eat the chain
                // lookups of every later tick.
                summary.failed += 1;
                const n = await recordChainCheck(db, intent.id);
                if (n !== null && n >= MAX_CHAIN_CHECKS) {
                  await escalateIntent(
                    db,
                    intent.id,
                    `chain says settled but the intent could not be updated after ${n} attempts`,
                  );
                  summary.escalated += 1;
                }
                continue;
              }
              intent = { ...intent, state: "settled", settlementId: verdict.settlementId };
              summary.chainSettled += 1;
            } else if (verdict.kind === "expired_unspent") {
              const failedNow = await markFailed(db, {
                intentId: intent.id,
                reason: "authorization expired unspent (verified on-chain)",
              });
              // Only release the claim if THIS call moved the intent. If a live
              // request already moved it on, its claim is not ours to close.
              if (failedNow) {
                await finalizeExpiredX402Claim(db, intent.paymentHash);
                summary.chainFailed += 1;
              }
              continue;
            } else if (verdict.kind === "spent_elsewhere") {
              // The payer's authorization was spent, but not to us. No money
              // reached us, so this is never recorded as paid and the claim is
              // not freed (the output was delivered). A person looks.
              await escalateIntent(db, intent.id, `${verdict.reason} (tx ${verdict.settlementId})`);
              summary.escalated += 1;
              continue;
            } else {
              // pending / unknown / spent_unlocated: never guess about money.
              const n = await recordChainCheck(db, intent.id);
              if (n !== null && n >= MAX_CHAIN_CHECKS) {
                await escalateIntent(
                  db,
                  intent.id,
                  `chain check inconclusive after ${n} attempts (${verdict.kind})`,
                );
                summary.escalated += 1;
              } else {
                summary.chainPending += 1;
              }
              continue;
            }
          }
        }
        if (intent.state === "settling" || !intent.settlementId) {
          // The unresolvable class: the process died during the facilitator
          // call, so only the chain knows whether USDC moved. We still refuse
          // to guess — nothing about the money is inferred — but the row MUST
          // leave the sweep.
          //
          // Review finding: the first version escalated and deliberately left
          // the row untouched. The sweep is ORDER BY updated_at ASC LIMIT n, so
          // an untouched row stays permanently among the oldest; once n of them
          // accumulate they own the whole batch forever and the next real crash
          // is never examined. The recovery job would have silently stopped
          // recovering. Handing the row to a human is a state change, not a
          // guess about the money.
          await escalateIntent(db, intent.id);
          summary.escalated += 1;
          continue;
        }

        // From here the money definitely moved — we hold a settlement id.
        const existing = await db
          .select({ id: transactions.id, status: transactions.status })
          .from(transactions)
          .where(eq(transactions.x402SettlementId, intent.settlementId))
          .limit(1);

        if (existing.length > 0) {
          // The request may have left an orphan row before it turned out that
          // its record was written. Left open, it asks an operator to refund a
          // call that was delivered. A row without an answer stays open: that
          // payment is owed back. Before the mark, because a marked intent is
          // not looked at again.
          if (existing[0].status === "completed") {
            await db
              .update(x402OrphanSettlements)
              .set({ reconciledAt: new Date(), reconciliationStatus: "already_recorded" })
              .where(and(eq(x402OrphanSettlements.settlementId, intent.settlementId), isNull(x402OrphanSettlements.reconciledAt)));
          }
          await markRecordedBySettlement(db, {
            settlementId: intent.settlementId,
            transactionId: existing[0].id,
          });
          summary.discharged += 1;
          continue;
        }

        // Settled, and no row. This is the case the orphan table was written
        // for and structurally could not catch.
        //
        // Attribute it properly. The intent stores the slug precisely so
        // recovery is possible, and the first version discarded it — leaving
        // the row unattributable to any capability except through free text.
        const [cap] = intent.solutionSlug
          ? []
          : await db
              .select({
                id: capabilities.id,
                transparencyTag: capabilities.transparencyTag,
              })
              .from(capabilities)
              .where(eq(capabilities.slug, intent.slug))
              .limit(1);

        const recoveryValues = {
            // A lost row cannot supply the deploy commit that ran it; capture
            // the recovery deploy's identity for the receipt (block 0110).
            receiptDeployCommit: deployCommitOrNull(),
            userId: null,
            capabilityId: cap?.id ?? null,
            solutionSlug: intent.solutionSlug,
            // 'failed', not 'completed'. transactions.status is about what the
            // CUSTOMER got, and they got nothing — the output was lost with the
            // process. Marking it completed would both overstate delivery and
            // poison the gateway's replay cache, which serves a completed row's
            // output back: a retry inside the authorization window would have
            // received an empty body dressed as a successful cached result.
            // The money that moved is recorded by priceCents + the settlement
            // id, not by the status.
            status: "failed",
            input: { recovered_by: "settlement-reconciler" },
            output: null,
            priceCents: intent.priceCents,
            paymentMethod: "x402",
            x402SettlementId: intent.settlementId,
            x402PaymentHash: intent.paymentHash,
            // Never inherit the column default here. It is 'ai_generated',
            // which on a recovered row would be a fabricated EU AI Act Art. 50
            // marker on a call we cannot describe.
            transparencyMarker: cap?.transparencyTag ?? "unknown",
            error:
              "Recovered by the WP5 settlement reconciler: the settlement " +
              "succeeded on-chain but the process died before its transaction " +
              "row was written. The customer paid and did not receive output, " +
              "which cannot be reconstructed.",
            completedAt: new Date(),
          complianceHashState: "pending",
        };
        // H4 claims occupy the unique hash slot before execution. Finalize that
        // row on recovery; INSERT alone would collide forever with the claim.
        const [claim] = await db.select({
          id: transactions.id, output: transactions.output, auditTrail: transactions.auditTrail,
        }).from(transactions)
          .where(and(eq(transactions.x402PaymentHash, intent.paymentHash),
            eq(transactions.status, "executing"), isNull(transactions.x402SettlementId))).limit(1);
        // Put there by openClaimedX402Intent before the money moved. The request
        // may be dead or only held up; either way this is what the buyer paid
        // for, and a repeat of the payment gets it.
        const answered = claim?.output != null;
        /** All of it, or the part from one step of a bundle (lib/not-kept-outputs.ts). */
        const answerLeftOut = answered && JSON.stringify(claim.output).includes('"answer_not_kept":true');
        const audit = claim?.auditTrail as Record<string, unknown> | null | undefined;
        const answeredValues = {
          status: "completed",
          error: null,
          priceCents: intent.priceCents,
          isFreeTier: false,
          paymentMethod: "x402",
          x402SettlementId: intent.settlementId,
          ...(audit && "settlement_id" in audit ? { auditTrail: { ...audit, settlement_id: intent.settlementId } } : {}),
          completedAt: new Date(),
          complianceHashState: "pending",
        };
        const [recreated] = claim
          ? await db.update(transactions).set(answered ? answeredValues : recoveryValues).where(and(
              eq(transactions.id, claim.id), eq(transactions.status, "executing"),
              isNull(transactions.x402SettlementId),
            )).returning({ id: transactions.id })
          : await db.insert(transactions).values({ ...recoveryValues, receiptRail: "x402" }).returning({ id: transactions.id });
        if (!recreated) throw new Error("Settlement recovery lost the claim race; retry next tick");

        await markRecordedBySettlement(db, {
          settlementId: intent.settlementId,
          transactionId: recreated.id,
        });
        // Without its answer the recovered row is a real, paid execution that we
        // cannot describe: the output was lost with the process. It still gets a receipt, and
        // the receipt says exactly that - `stepsUnknown` marks every declared
        // step `unresolved` rather than `skipped`, because `skipped` would be
        // a positive claim that the step never ran, and it very probably did.
        await settleExecutionReceipt(db, {
          transactionId: recreated.id,
          ...(!claim ? { rail: "x402" as const } : {}),
          solutionSlug: intent.solutionSlug,
          stepsUnknown: Boolean(intent.solutionSlug) && !answered,
        });
        // The orphan table is the OTHER channel for this same event, and it
        // says "awaiting reconciliation" with a procedure ("recreate the row
        // OR refund the payer") that an operator following it now would apply
        // to a settlement already reconciled — double-recording or wrongly
        // refunding. Close it here so the two channels cannot disagree.
        await db
          .update(x402OrphanSettlements)
          .set({ reconciledAt: new Date(), reconciliationStatus: "auto_recovered" })
          .where(eq(x402OrphanSettlements.settlementId, intent.settlementId));
        summary.recovered += 1;

        // Without the answer the customer paid and did not receive output: a
        // refund conversation, not a silent fix. With it, whether the customer
        // has seen it is not known, but the same payment sent again returns it,
        // unless it is one that may not be kept.
        await alertOnce(
          `x402-settlement-recovered-${intent.id}`,
          ALERT_COOLDOWN_MS,
          answered
            ? {
                subject: "x402 settlement recovered with its answer",
                body:
                  `Settlement ${intent.settlementId} (slug=${intent.slug}, ${intent.priceCents} ` +
                  `cents) moved USDC and its request did not record it within five minutes. ` +
                  (answerLeftOut
                    ? `The row now says what was bought, but not the answer itself, because posts are ` +
                      `not kept (lib/not-kept-outputs.ts). It cannot be sent again, so a customer who ` +
                      `did not receive it may be owed a refund.`
                    : `The row now holds the answer that was paid for, and sending the same payment again ` +
                      `returns it. No refund is due unless the customer says the answer never arrived.`),
                severity: "warning",
              }
            : {
                subject:
                  "x402 settlement recovered — customer paid but received no output",
                body:
                  `Settlement ${intent.settlementId} (slug=${intent.slug}, ${intent.priceCents} ` +
                  `cents) moved USDC and lost its transaction row to a crash. A row has been ` +
                  `recreated for audit completeness, but the customer did not receive their ` +
                  `result and may be owed a refund.`,
                severity: "warning",
              },
        );
      } catch (err) {
        // The unique index on transactions.x402_settlement_id IS the claim.
        // The advisory lock only spans the batch SELECT, so two staggered
        // replicas can both reach the insert; the loser gets 23505 here, which
        // means "already recovered", not "failed". Treated as a discharge so a
        // benign race is not reported as an error every tick. Since
        // drizzle-orm 0.44+ this arrives wrapped in `DrizzleQueryError`
        // (no `code` of its own) — go through db-error.ts's
        // `pgErrorCode` rather than reading `err.code` directly so this
        // branch still fires post-upgrade.
        const pgCode = pgErrorCode(err);
        if (pgCode === "23505") {
          summary.discharged += 1;
          continue;
        }
        summary.failed += 1;
        logError("settlement-reconcile-item-failed", err, {
          intent_id: intent.id,
        });
      }
    }
  }

  // One alert about the whole escalated backlog, not one per row.
  //
  // Review finding: the first version paged per intent id on a 6h cooldown, so
  // a handful of permanently-stuck rows meant a standing stream of CRITICAL
  // pages every six hours — the alert-fatigue mode that ends with the channel
  // muted, which is precisely the channel that would tell an operator the
  // recovery job had stopped recovering.
  const escalatedBacklog = await countEscalated(db);
  if (escalatedBacklog > 0) {
    await alertOnce("x402-settlement-escalated-backlog", ALERT_COOLDOWN_MS, {
      subject: `${escalatedBacklog} x402 settlement(s) need a manual on-chain check`,
      body:
        `${escalatedBacklog} settlement intent(s) are in state 'escalated'. Each was ` +
        `interrupted during the facilitator call and the automatic on-chain check either ` +
        `could not run (no authorization data) or stayed inconclusive, so we cannot tell ` +
        `whether the USDC moved. Query:

` +
        `  SELECT id, slug, payment_hash, price_cents, escalated_at, failure_reason
` +
        `  FROM x402_settlement_intents WHERE state = 'escalated' ORDER BY escalated_at;

` +
        `For each, check the chain against our receiving address for that payment hash. ` +
        `If it settled, the customer paid and has no record. If it did not, no action is ` +
        `needed — mark the row resolved either way so this count returns to zero.`,
      severity: "critical",
    });
  }

  // Logged every tick, including the quiet ones. A summary that only appears
  // when something happened is indistinguishable from a job that stopped
  // running — the failure mode DEC-20260504-B was written about.
  log.info(
    { label: "settlement-reconcile", ...summary, escalated_backlog: escalatedBacklog },
    "settlement-reconcile",
  );
  if (summary.failed === 0) markJobSuccess("settlement-reconciler");
  return summary;
}

let tickRunning = false;

/** One scheduled tick; skipped when the previous one is still working so slow chain lookups cannot pile up. */
async function scheduledTick(): Promise<void> {
  if (tickRunning) return;
  tickRunning = true;
  try {
    await reconcileSettlementsOnce();
  } catch (err) {
    logError("settlement-reconcile-tick-failed", err);
  } finally {
    tickRunning = false;
  }
}

export function startSettlementReconciler(): void {
  setTimeout(() => {
    void scheduledTick();
    setInterval(() => {
      void scheduledTick();
    }, TICK_INTERVAL_MS).unref?.();
  }, STARTUP_DELAY_MS).unref?.();
}
