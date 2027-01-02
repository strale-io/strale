import { persistCallCost } from "../lib/persist-call-cost.js";
/**
 * POST /v1/solutions/:slug/execute — Execute a bundled solution.
 *
 * Two-phase transaction write matching /v1/do pattern:
 * 1. Insert transaction row at "executing" inside same DB transaction as wallet debit
 * 2. Update to "completed" or "failed" after executeSolution() returns
 *
 * Status vocabulary matches /v1/do: "completed" or "failed".
 * Partial successes (some steps failed, caller received value) map to "completed"
 * with per-step detail in audit_trail JSONB.
 *
 * Full failure refunds the wallet. Partial success does NOT refund.
 *
 * An API-key POST /v1/do that names a bundle runs through `runBundle` below too,
 * so both routes share one price, one set of limits and one Idempotency-Key.
 *
 * Part of DEC-20260405-A fix plan, phase 1.4.
 */

import { refusalDetails } from "../lib/capability-refusal.js";
import { runAsCaller } from "../lib/caller-scope.js";
import { clearCostDeadline } from "../lib/call-cost.js";
import { CALL_OPTION_KEYS, NOT_RUN, readCallOptions } from "../lib/do/call-options.js";
import { envelopeKeysIn } from "../lib/do/envelope-keys.js";
import { setCreditsHeaders } from "../lib/do/dispatch.js";
import { CallAlreadyClosedError, confirmedEnd, outcomeUnknown, recordedEnd, stillOpen } from "../lib/do/late-call.js";

import { Hono, type Context } from "hono";
import { deployCommitOrNull } from "../lib/receipt/deploy-identity.js";
import { settleExecutionReceipt } from "../lib/receipt/settle.js";
import { and, eq, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import {
  computeIdempotencyFingerprint,
  isReplayable,
} from "../lib/idempotency-fingerprint.js";
import { inputForFingerprint, inputForPersistence } from "../lib/never-persist-inputs.js";
import { outputForPersistence } from "../lib/not-kept-outputs.js";
import { extractClientMeta } from "../lib/attribution.js";
import { solutions, solutionSteps, walletTransactions, transactions, batchOrders } from "../db/schema.js";
import { pgErrorCode } from "../lib/db-error.js";
import { authMiddleware } from "../lib/middleware.js";
import { rateLimitByKey } from "../lib/rate-limit.js";
import { apiError } from "../lib/errors.js";
import { keyCapError } from "../lib/api-keys.js";
import { spendCapWouldExceed } from "./do.js";
import { validateDispatchInput } from "../lib/input-validation.js";
import { validateX402Input } from "../lib/x402-input-validation.js";
import { stepsThatRan, executeSolution } from "../lib/solution-executor.js";
import { bundleAnswer, replayedBundle } from "../lib/solution-replay.js";
import { replayBody } from "../lib/do/idempotency.js";
import { anyStepRetryable, stepFailureEntries } from "../lib/solution-step-failure.js";
import {
  assessOutput,
  outcomeOfBundleRun,
} from "../lib/execution-outcome.js";
import { sanitizeFailureReason, redactAuditTrail } from "../lib/sanitize.js";
import { NESTS_TOO_DEEP, nestsTooDeep, toStorableJson } from "../lib/storable-json.js";
import { logError, logWarn } from "../lib/log.js";
import * as walletService from "../lib/wallet-service.js";
import * as reservations from "../lib/wallet-reservations.js";
import { getProcessingJurisdictions } from "../lib/provenance-builder.js";
import type { AppEnv } from "../types.js";
import { clientIpOrNull } from "../lib/client-ip.js";
import { accountCapError, limitRefusal } from "../lib/account-spend-limit.js";

export const solutionExecuteRoute = new Hono<AppEnv>();

solutionExecuteRoute.post(
  "/:slug/execute",
  authMiddleware,
  rateLimitByKey(10, 1000),
  (c) => runBundle(c, c.req.param("slug")!),
);

/**
 * Run one bundle for the signed-in account, or quote it for `dry_run`. The body
 * is POST /v1/do's or the solutions route's: both carry `inputs`,
 * `max_price_cents` and `dry_run`. `viaDo` changes only the shape of the answer.
 *
 * The body keeps the indentation it had as an inline handler, so that the
 * branches open against it still merge.
 */
export async function runBundle(c: Context<AppEnv>, slug: string, viaDo = false) {
    const user = c.get("user");
    const db = getDb();

    c.get("log").info(
      { label: "solutions-execute-start", solution_slug: slug },
      "solutions-execute-start",
    );

    // ── 1. Parse request body ─────────────────────────────────────────
    const body = await c.req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return c.json(apiError("invalid_request", "Request body is required.", { fix: "Send a JSON object in the request body with Content-Type: application/json." }), 400);
    }

    const inputs = body.inputs;
    if (nestsTooDeep(inputs)) return c.json(apiError("invalid_request", NESTS_TOO_DEEP.message, { fix: NESTS_TOO_DEEP.fix }), 400);

    // WP6: bound to the bundle and its inputs, exactly as on the capability
    // rail, so one helper defines what "the same request" means everywhere.
    const idempotencyKey = c.req.header("Idempotency-Key") || null;
    // transactions.idempotency_key is varchar(255); a longer key would reach the
    // INSERT as Postgres 22001 and surface as a 500. Same 400 as /v1/do.
    if (idempotencyKey && idempotencyKey.length > 255) {
      return c.json(
        apiError("invalid_request", "Idempotency-Key must be 255 characters or fewer.", {
          fix: "Shorten the Idempotency-Key header to 255 characters or fewer.",
        }),
        400,
      );
    }
    const idempotencyFingerprint = computeIdempotencyFingerprint({
      rail: "solution",
      capabilitySlug: slug,
      inputs: inputForFingerprint(slug, inputs as Record<string, unknown> | null),
    });
    if (!inputs || typeof inputs !== "object" || Array.isArray(inputs)) {
      return c.json(
        apiError("invalid_request", "'inputs' is required and must be an object.", { fix: "Send 'inputs' as a JSON object containing the solution parameters." }),
        400,
      );
    }

    // Optional on this route, but a value that is sent must mean something.
    // Google round-2 report 07: 0, a negative, NaN or a string silently became
    // "no budget", so a caller who asked for a ceiling ran uncapped. Same 400
    // as /v1/do.
    const rawMaxPrice = body.max_price_cents;
    if (
      rawMaxPrice !== undefined &&
      rawMaxPrice !== null &&
      (typeof rawMaxPrice !== "number" || !Number.isFinite(rawMaxPrice) || rawMaxPrice <= 0)
    ) {
      return c.json(
        apiError("invalid_request", "'max_price_cents' must be a positive integer when sent.", {
          fix: "Send 'max_price_cents' as a positive integer number of cents, or leave it out.",
        }),
        400,
      );
    }
    // Never rounded: 149.6 must not become a ceiling of 150.
    const maxPriceCents: number | undefined =
      typeof rawMaxPrice === "number" ? rawMaxPrice : undefined;

    // A ceiling on age or time is a condition of the purchase. A bundle has no
    // figure to hold against it, so say so instead of running and charging.
    const read = readCallOptions(body, {
      options: ["require_fresh", "max_latency_ms", "max_total_price_cents"],
      what: "a bundled check",
      fix: (option) => option === "max_total_price_cents"
        ? "Set the most this check may cost with 'max_price_cents'."
        : `Leave out '${option}' to run '${slug}'.`,
    });
    if (read.refusal) return c.json(read.refusal, 400);

    // ── 2. Look up solution ───────────────────────────────────────────
    const [sol] = await db
      .select({
        id: solutions.id,
        slug: solutions.slug,
        name: solutions.name,
        priceCents: solutions.priceCents,
        isActive: solutions.isActive,
        transparencyTag: solutions.transparencyTag,
        inputSchema: solutions.inputSchema,
      })
      .from(solutions)
      .where(eq(solutions.slug, slug))
      .limit(1);

    if (!sol || !sol.isActive) {
      return c.json(
        apiError("not_found", `Solution '${slug}' not found.`),
        404,
      );
    }

    // ── 2b. Input validation (before any reservation or charge) ────────
    // Google round-2 report 07: the x402 solution route refuses inputs that
    // do not match the bundle's schema with a 400 and no charge; this rail ran
    // them into executeSolution, billed, and surfaced whichever step failed.
    // Same two validators, in the same order, as that route.
    const solSchema = (sol.inputSchema ?? null) as Record<string, unknown> | null;
    const dispatchFailure = validateDispatchInput(sol.slug, "wallet", solSchema, inputs);
    if (dispatchFailure) {
      return c.json(dispatchFailure, dispatchFailure.error_code === "capability_unavailable" ? 503 : 400);
    }
    const inputCheck = validateX402Input(inputs as Record<string, unknown>, solSchema);
    if (!inputCheck.ok) {
      return c.json(
        apiError("invalid_request", inputCheck.error ?? "Inputs do not match the solution input schema.", {
          fix: "Send 'inputs' matching the solution's input_schema (see GET /v1/solutions/" + sol.slug + ").",
          ...(Array.isArray(solSchema?.required) ? { required_fields: solSchema.required } : {}),
          ...(solSchema?.anyOf ? { any_of: solSchema.anyOf } : {}),
          ...(solSchema?.oneOf ? { one_of: solSchema.oneOf } : {}),
          input_schema: solSchema,
          charged: false,
        }),
        400,
      );
    }
    // Inside 'inputs' nothing reads them, so a dry run there would be a run.
    const misplaced = envelopeKeysIn(inputs as Record<string, unknown>, new Set(CALL_OPTION_KEYS), solSchema?.properties as Record<string, unknown> | undefined);
    if (misplaced.length > 0) {
      const names = misplaced.map((k) => `'${k}'`).join(", ");
      return c.json(apiError("invalid_request", `Nothing reads ${names} inside 'inputs'. ${NOT_RUN}`, {
        fix: `Move ${names} out of 'inputs', to the top level of the request body.${misplaced.includes("dryRun") ? " The option is named 'dry_run'." : ""}`,
        confused_keys: misplaced,
        charged: false,
      }), 400);
    }

    // ── 3. Price check (before wallet debit) ──────────────────────────
    if (maxPriceCents !== undefined && sol.priceCents > maxPriceCents) {
      return c.json(
        apiError("budget_exceeded", `Solution '${slug}' costs €${(sol.priceCents / 100).toFixed(2)} which exceeds your max_price_cents of ${maxPriceCents}.`, {
          solution_slug: slug,
          actual_price_cents: sol.priceCents,
          max_price_cents: maxPriceCents,
        }),
        402,
      );
    }

    // ── 3b. Quote only ────────────────────────────────────────────────
    if (read.options.dryRun) return quoteBundle(c, db, user, sol);

    // A bundle runs until its steps are done, on either route. POST /v1/do has
    // already set its single-tool deadline, which would cut the later steps off.
    clearCostDeadline();

    // ── 4. Wallet debit + transaction insert (single DB transaction) ──
    const startTime = Date.now();
    let transactionId: string;
    let balanceAfter: number;
    let walletBalanceBefore: number;
    /** WP3: the open reservation this run must capture or release. */
    let reservationId: string;

    try {
      const txResult = await db.transaction(async (tx) => {
        // Lock wallet row first. The key check below runs UNDER this lock, as on
        // /v1/do: two concurrent requests with one key serialize here, so the
        // second sees the first's row instead of racing it to the unique index.
        const wallet = await walletService.lockWalletForUser(tx, user.id);

        // Idempotency (WP6, recovery gap 1.6). The key is unique per account
        // across EVERY row (capability or solution, any status, deleted or
        // not), so the lookup is too; a narrower one let the INSERT hit the
        // unique index and come back as a 500.
        //   same bundle, same inputs, finished  -> the original result, no new charge
        //   same bundle, same inputs, a failure -> the original failure; the
        //       attempt was refunded, and a retry that wants to run again needs a
        //       NEW key (this is what /v1/do does)
        //   same bundle, same inputs, running   -> 409 request_in_progress
        //   anything else using the key         -> 409 idempotency_key_reused
        if (idempotencyKey) {
          const [prior] = await tx
            .select()
            .from(transactions)
            .where(and(eq(transactions.userId, user.id), eq(transactions.idempotencyKey, idempotencyKey)))
            .limit(1);

          if (prior) {
            if (
              prior.solutionSlug !== sol.slug ||
              prior.deletedAt != null ||
              !isReplayable(prior.idempotencyFingerprint, idempotencyFingerprint)
            ) {
              return { ok: false as const, keyConflictWith: prior.id };
            }
            if (prior.status === "executing") {
              return { ok: false as const, inProgress: prior.id };
            }
            return { ok: false as const, replayOf: prior };
          }

          // A key already spent on a batch is not a retry of this call.
          const [batch] = await tx
            .select({ id: batchOrders.id })
            .from(batchOrders)
            .where(and(eq(batchOrders.userId, user.id), eq(batchOrders.idempotencyKey, idempotencyKey)))
            .limit(1);
          if (batch) return { ok: false as const, batchConflict: batch.id };
        }

        const keyError = await keyCapError(tx, user.id, c.get("apiKeyId"), sol.priceCents);
        if (keyError) return { ok: false as const, policyError: keyError };

        if (!wallet || wallet.balanceCents < sol.priceCents) {
          return {
            ok: false as const,
            balance: wallet?.balanceCents ?? 0,
          };
        }

        // The account's hourly cap (DEC-21) applies to every key, the primary
        // one included, as on every other rail. Until 2026-12-20 only
        // additional keys were checked here, so a looping primary key could
        // buy bundles past the cap. A cap of 0 means no paid spend at all.
        if (user.maxSpendPerHourCents != null) {
          const cap = await spendCapWouldExceed(tx, user.id, sol.priceCents, user.maxSpendPerHourCents);
          if (cap) return { ok: false as const, policyError: accountCapError(cap.spent, sol.priceCents, user.maxSpendPerHourCents) };
        }

        // Insert transaction row at "executing" — two-phase write per /v1/do pattern
        const [txnRecord] = await tx
          .insert(transactions)
          .values({
            // Captured at INSERT because neither is recoverable later:
            // the rail is not a property of the row, and the deploy commit
            // drifts the moment anything redeploys (block 0110).
            receiptRail: "v1_do",
            receiptDeployCommit: deployCommitOrNull(),
            userId: user.id,
            capabilityId: null,
            solutionSlug: sol.slug,
            status: "executing",
            idempotencyKey,
            idempotencyFingerprint,
            clientMeta: extractClientMeta(c.req, {
              src: c.req.query("src"),
              ip: (clientIpOrNull(c) ?? undefined),
            }) ?? null,
            input: inputForPersistence(sol.slug, inputs as Record<string, unknown>),
            priceCents: sol.priceCents,
            transparencyMarker: sol.transparencyTag ?? "mixed",
            // F-AUDIT-01 / CCO #3: previously hardcoded "EU" while running in
            // US East. Solutions always include orchestration through Strale's
            // own processing region, plus US for any LLM step (Anthropic).
            // transparencyTag "mixed" or "ai_generated" → adds US automatically.
            dataJurisdiction:
              getProcessingJurisdictions("stable_api", sol.transparencyTag ?? "mixed").join(",") ||
              "unknown",
            // CCO P0 #6: solutions can take >10s (the GRACE_MS the retry
            // worker uses), so a 'pending' insert would race the worker.
            // Insert as 'deferred'; phase-2 UPDATEs flip to 'pending'
            // atomically with the final auditTrail/output writes.
            complianceHashState: "deferred",
            paymentMethod: "wallet",
          })
          .returning({ id: transactions.id });

        // WP3: reserve rather than plainly debit. Solutions have the same
        // crash window /v1/do had, and a wider one — execution is multi-step
        // and takes seconds to minutes — on the platform's most expensive
        // SKUs. The four refund call sites below all live in this process; a
        // SIGKILL anywhere in that window strands the charge unless something
        // durable records that the debit was provisional.
        //
        // Ordered after the transaction insert so the reservation can carry
        // its reference. Both writes are in this transaction, so the sequence
        // between them is not observable.
        const reservation = await reservations.reserve(tx, {
          wallet,
          userId: user.id,
          amountCents: sol.priceCents,
          transactionId: txnRecord.id,
          apiKeyId: c.get("apiKeyId"),
          description: `Solution: ${sol.slug}`,
        });

        return {
          ok: true as const,
          transactionId: txnRecord.id,
          balanceAfter: reservation.balanceAfter,
          walletBalanceBefore: reservation.balanceAfter + sol.priceCents,
          reservationId: reservation.id,
        };
      });

      // WP6: three distinct not-ok shapes now share this branch, and they mean
      // very different things to the caller. Discriminate before assuming the
      // wallet one, or a replay would be reported as insufficient funds.
      if (!txResult.ok && "policyError" in txResult) {
        return limitRefusal(c, txResult.policyError!);
      }

      if (!txResult.ok && "keyConflictWith" in txResult) {
        return c.json(
          apiError(
            "idempotency_key_reused",
            "This Idempotency-Key was already used for a different request. " +
              "A key identifies one specific request; reusing it for different " +
              "inputs or a different solution is not a retry. Use a new key.",
            { conflicting_transaction_id: txResult.keyConflictWith },
          ),
          409,
        );
      }

      if (!txResult.ok && "inProgress" in txResult) {
        return c.json(apiError("request_in_progress", "The original request is still running.", {
          retryable: true,
          retry_after_seconds: 2,
          transaction_id: txResult.inProgress,
          fix: "The original request is still running; retry with the same Idempotency-Key after 2 seconds.",
        }), 409);
      }

      if (!txResult.ok && "batchConflict" in txResult) {
        return c.json(apiError("idempotency_key_reused",
          "This Idempotency-Key was already used for a batch. Use a new key for this call.",
          { conflicting_batch_id: txResult.batchConflict }), 409);
      }

      if (!txResult.ok && "replayOf" in txResult) {
        // The whole point: the bundle is NOT executed again and NOT charged
        // again. Pre-WP6 a retry of a €2.50 solution simply ran and billed a
        // second time.
        const gates = await db
          .select({ capabilitySlug: solutionSteps.capabilitySlug, gateCondition: solutionSteps.gateCondition })
          .from(solutionSteps)
          .where(eq(solutionSteps.solutionId, sol.id))
          .orderBy(solutionSteps.stepOrder);
        const prior = txResult.replayOf!;
        // A STORED audit body — same reason as the do.ts replay path.
        const replay = replayedBundle(prior, redactAuditTrail(prior.auditTrail), sol.slug, gates);
        return viaDo ? replayAsDo(c, db, user.id, prior, replay) : c.json(replay);
      }

      if (!txResult.ok) {
        return c.json(
          apiError("insufficient_balance", `Your wallet has €${(txResult.balance / 100).toFixed(2)} but this solution costs €${(sol.priceCents / 100).toFixed(2)}.`, {
            wallet_balance_cents: txResult.balance,
            required_cents: sol.priceCents,
            topup_url: "/v1/wallet/topup",
          }),
          402,
        );
      }

      transactionId = txResult.transactionId;
      balanceAfter = txResult.balanceAfter;
      walletBalanceBefore = txResult.walletBalanceBefore;
      reservationId = txResult.reservationId;
    } catch (err) {
      // A same-key request that got past the check anyway lost to the unique
      // index. That is a duplicate, not a server fault: say so, never a 500.
      if (idempotencyKey && pgErrorCode(err) === "23505") {
        return c.json(apiError("request_in_progress",
          "Another request with this Idempotency-Key is being processed.", {
            retryable: true,
            retry_after_seconds: 2,
            fix: "Retry with the same Idempotency-Key after 2 seconds to receive the original result.",
          }), 409);
      }
      c.get("log").error(
        { label: "solutions-tx-insert-failed", solution_slug: slug, err: err instanceof Error ? { message: err.message, stack: err.stack } : err },
        "solutions-tx-insert-failed",
      );
      return c.json(
        apiError("execution_failed", "Failed to process payment."),
        500,
      );
    }

    // Conditional, so a run that the reconciler has refunded is not refunded again.
    const release = async (tx: walletService.WalletTx, reason: string) => {
      const released = await reservations.release(tx, { reservationId, reason: `${sol.slug} (${reason})` });
      if (!released) {
        logWarn("solutions-release-missed", "reservation was already terminal at release time",
          { solution_slug: sol.slug, reservation_id: reservationId });
      }
    };
    /**
     * End this run as failed and give its price back, in one transaction.
     * Returns null when that is on record: only then may an answer say that
     * nothing was charged. Otherwise the answer to give.
     */
    const endAsFailed = async (reason: string, error: string, latencyMs: number) => {
      const completedAt = new Date();
      try {
        const ended = await confirmedEnd(db, transactionId, completedAt, () => db.transaction(async (tx) => {
          await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
          const rows = await tx.update(transactions)
            .set({
              status: "failed",
              error: sanitizeFailureReason(error),
              latencyMs,
              completedAt,
              auditTrail: buildInlineAudit(slug, [], 0, 0, latencyMs, true, c),
              // CCO P0 #6: flip 'deferred' → 'pending' atomically with the
              // final write so the retry worker hashes the final state.
              complianceHashState: "pending",
            })
            .where(stillOpen(transactionId))
            .returning({ id: transactions.id });
          if (rows.length) await release(tx, reason);
          return rows.length > 0;
        })) ?? true;
        return ended ? null : c.json(await recordedEnd(db, transactionId, slug), 500);
      } catch (err) {
        logError("solutions-tx-not-ended", err, { transaction_id: transactionId, solution_slug: slug });
        return c.json(outcomeUnknown(transactionId), 500);
      }
    };

    // ── 5. Execute solution steps ─────────────────────────────────────
    let execResult;
    try {
      execResult = await runAsCaller(`acct:${user!.id}`, () => executeSolution(sol.id, inputs as Record<string, unknown>, {
        userId: user?.id ?? null,
      }));
    } catch (err) {
      const latencyMs = Date.now() - startTime;
      const errorMessage = err instanceof Error ? err.message : String(err);
      c.get("log").error(
        { label: "solutions-execute-error", solution_slug: slug, err: err instanceof Error ? { message: err.message, stack: err.stack } : err },
        "solutions-execute-error",
      );

      const notEnded = await endAsFailed("execution error", errorMessage, latencyMs);
      if (notEnded) return notEnded;
      // executeSolution THREW. Steps may well have run before it did, and
      // we have no result map to tell which - so the honest answer is
      // `stepsUnknown`, which marks every declared step `unresolved`.
      // Passing an empty ranStepSlugs would mark them all `skipped`, and
      // `skipped` is a positive claim that a step never executed.
      await settleExecutionReceipt(db, {
        transactionId, rail: "v1_do", solutionSlug: slug, stepsUnknown: true,
      });

      return c.json(
        apiError("execution_failed", "Solution execution failed. You were not charged.", {
          transaction_id: transactionId,
          solution_slug: slug,
          error: sanitizeFailureReason(errorMessage),
          ...refusalDetails(err),
          wallet_balance_cents: walletBalanceBefore,
        }),
        500,
      );
    }

    if (!execResult) {
      const latencyMs = Date.now() - startTime;

      const notEnded = await endAsFailed("no steps configured", "Solution has no steps configured", latencyMs);
      if (notEnded) return notEnded;
      // A solution with no declared steps has no recipe to bind. settle
      // records `unresolvable_manifest` rather than hashing an empty list.
      await settleExecutionReceipt(db, {
        transactionId, rail: "v1_do", solutionSlug: slug, ranStepSlugs: [],
      });

      return c.json(
        apiError("execution_failed", "Solution has no steps configured. You were not charged.", {
          transaction_id: transactionId,
          solution_slug: slug,
          wallet_balance_cents: walletBalanceBefore,
        }),
        503,
      );
    }

    // ── 6. Determine status (matches /v1/do vocabulary) ───────────────
    const latencyMs = Date.now() - startTime;
    const totalSteps = execResult.step_count;
    const errorCount = execResult.errors.length;
    // Money-integrity 2026-08-12: success = a step that actually produced
    // output. The previous `step_count - errors.length` counted SKIPPED and
    // UNAVAILABLE steps as successes, so a solution whose step 1 failed
    // (starving every downstream step) billed full price for zero executed
    // checks. Same predicate the x402 rail settles on (DEC-14).
    // WP4: the same aggregate the x402 rail now reads. The rule this encodes is
    // unchanged from what this rail already did — a tripped gate is not a
    // failure (the gate answered truthfully) but it is a refund, because the
    // bundle could not perform the work it was sold for. What changed is that
    // the rule now lives in one place, so the other rail cannot disagree.
    const outcome = outcomeOfBundleRun(sol.slug, execResult);
    const gated = execResult.gated;
    const stepsSucceeded = outcome.steps_succeeded;
    const allFailed = stepsSucceeded === 0;
    // WP8 remediation: the withheld rule moved into aggregateSolutionOutcome, so
    // `billable` already accounts for it and BOTH rails inherit it. Keeping a
    // second copy here was what let the x402 rail settle a withheld run.
    const refundRequired = !outcome.billable;

    // /v1/do vocabulary: "completed" or "failed". Partial success maps to
    // "completed" with per-step detail in audit_trail. A gated run completed —
    // it answered — so status is not simply `transactionStatusFor(outcome)`.
    const txStatus = allFailed ? "failed" : "completed";
    const chargedPrice = refundRequired ? 0 : sol.priceCents;

    const finalBalance = refundRequired ? walletBalanceBefore : balanceAfter;

    // Build per-step audit breakdown with per-step latency. Every step now
    // appears (the executor records skipped/unavailable markers instead of
    // silently omitting them), with an honest four-state status — an audit
    // trail that says "14 steps" must list 14 steps.
    const stepAuditEntries = Object.entries(execResult.steps).map(([capSlug, output], index) => {
      const obj = (output && typeof output === "object" ? output : {}) as Record<string, unknown>;
      // WP4: the audit label reads the same assessment billing reads. Leaving
      // this on the old predicate would print "completed" for an
      // `{error, status}` step that billing had just counted as a failure —
      // the same divergence this package closes, one layer down.
      const status = assessOutput(capSlug, output).semantically_usable
        ? "completed"
        : obj.skipped === true
          ? "skipped"
          : obj.unavailable === true
            ? "unavailable"
            : "failed";
      const timing = execResult.stepTimings.find((t) => t.capabilitySlug === capSlug);
      return {
        index,
        capabilitySlug: capSlug,
        status,
        latencyMs: timing?.latencyMs ?? 0,
        // error is populated only for real executor failures; the reason slot
        // covers skipped/unavailable. A completed soft verdict (valid:false)
        // carries neither (review H-1/L-1).
        error: status === "failed"
          ? sanitizeFailureReason(execResult.errors.find((e) => e.startsWith(`${capSlug}:`))?.split(": ").slice(1).join(": ") ?? (typeof obj.error === "string" ? obj.error : null))
          : status === "skipped" || status === "unavailable"
            ? (typeof obj.reason === "string" ? obj.reason : null)
            : null,
      };
    });

    // TODO: extract to buildFullSolutionAudit() once the shape stabilizes
    // across multiple solution executions in production. See DEC-20260405-B.
    // `errors` also names a step that never ran because an earlier one left out
    // part of what it needs. The trail lists it as skipped, so it is not counted as failed.
    const stepsFailed = errorCount - stepAuditEntries.filter((s) =>
      s.status === "skipped" && execResult.errors.some((e) => e.startsWith(`${s.capabilitySlug}:`))).length;
    // result.status uses the richer vocabulary for the caller:
    // "completed" (all ok), "partial" (some failed, or were not run because an
    // earlier step left out part of what they need), "failed" (all failed).
    // Stored too: the row says "completed" for a partial run, and a retry that
    // collects the answer must be able to say which it was.
    const responseStatus = allFailed ? "failed" : (errorCount > 0 ? "partial" : "completed");
    const auditTrail: Record<string, unknown> = buildInlineAudit(slug, stepAuditEntries, stepsSucceeded, stepsFailed, latencyMs, refundRequired, c);

    // Stored with the run: a repeated key must say what the response below
    // says, and the results alone do not tell it.
    const answer = bundleAnswer(
      responseStatus,
      outcome.error_message,
      execResult.failures,
      gated,
    );
    // A step's details can hold text that jsonb refuses.
    auditTrail.answer = toStorableJson(answer).value;

    // ── 7. Update transaction row (phase 2 of two-phase write) ────────
    // The status and the money settle in one transaction: a finished run keeps
    // or returns its price with its record, or neither. If that fails, the run
    // is ended as failed and the price goes back.
    try {
      const completedAt = new Date();
      await confirmedEnd(db, transactionId, completedAt, () => db.transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL lock_timeout = '5s'`);
        const recorded = await tx.update(transactions)
          .set({
            status: txStatus,
            output: outputForPersistence(slug, execResult.steps),
            provenance: execResult.provenance,
            latencyMs,
            completedAt,
            priceCents: chargedPrice,
            auditTrail,
            // CCO P0 #6: flip 'deferred' → 'pending' atomically with the
            // final auditTrail/output write. The retry worker will hash the
            // final state on its next tick (≥10s later) — no race possible.
            complianceHashState: "pending",
          })
          .where(stillOpen(transactionId))
          .returning({ id: transactions.id });
        if (!recorded.length) throw new CallAlreadyClosedError(transactionId);

        // WP3: settle the reservation in the SAME transaction as the terminal
        // status write. A crash between the two would leave a finished run
        // holding an open reservation for the reconciler to refund — paying
        // back work the customer received.
        if (refundRequired) {
          await release(tx, gated
            ? `gate tripped: ${gated.capabilitySlug}.${gated.field}`
            : allFailed ? "all steps failed" : outcome.error_message ?? "not billable");
        } else {
          const captured = await reservations.capture(tx, {
            reservationId,
            reason: `solution ${txStatus}`,
          });
          if (!captured) throw new reservations.ReservationNotOpenError(reservationId, "capture");
        }
      }));
    } catch (e) {
      c.get("log").error(
        {
          label: "solutions-tx-update-failed",
          transaction_id: transactionId,
          solution_slug: slug,
          all_failed: allFailed,
          gated: gated !== undefined,
          err: e instanceof Error ? { message: e.message, stack: e.stack } : e,
        },
        "solutions-tx-update-failed",
      );

      const notEnded = await endAsFailed("phase2 update failed", "The result could not be recorded.", latencyMs);
      if (notEnded) return notEnded;

      return c.json(
        apiError("transaction_finalization_failed", "Solution executed but the transaction record could not be finalized. You were not charged.", {
          transaction_id: transactionId,
          solution_slug: slug,
          wallet_balance_cents: walletBalanceBefore,
        }),
        500,
      );
    }

    persistCallCost(transactionId);

    c.get("log").info(
      {
        label: "solutions-execute-done",
        solution_slug: slug,
        status: txStatus,
        latency_ms: latencyMs,
        steps_succeeded: stepsSucceeded,
        steps_failed: stepsFailed,
        transaction_id: transactionId,
      },
      "solutions-execute-done",
    );

    // The two-phase write has committed. execResult.steps is keyed by the
    // capability slug of every step that produced output, which is exactly the
    // fact settle cannot recover for itself.
    await settleExecutionReceipt(db, {
      transactionId,
      rail: "v1_do",
      solutionSlug: sol.slug,
      ranStepSlugs: stepsThatRan(execResult.steps ?? {}),
    });

    // ── 8. Build response ─────────────────────────────────────────────
    // Promise-audit T1 follow-up 42. Retryable only when the run was refunded
    // AND a retry could change at least one failed step. Before, an all-failed
    // bundle said "retry" even when every step was a site refusal, and the
    // refund wording followed allFailed while the refund followed billable,
    // so a withheld run with some output was refunded yet told a rerun
    // "charges the solution price again".
    const bundleRetryable = refundRequired && outcome.retryable && anyStepRetryable(execResult.failures);
    const withheldStep = Object.values(execResult.steps ?? {}).some(
      (s) => (s as { platform_withheld?: unknown } | null)?.platform_withheld === true,
    );

    const response = {
      result: {
        transaction_id: transactionId,
        solution_slug: sol.slug,
        status: responseStatus,
        provenance: execResult.provenance,
        steps: execResult.steps,
        errors: execResult.errors.length > 0 ? execResult.errors : undefined,
        // Also without a failed step: a run can be refunded because its steps
        // were skipped, and the caller should still be told.
        ...(execResult.errors.length || (refundRequired && !gated) ? { details: {
          // A gated run says the same under `gated` below.
          ...(refundRequired && !gated ? { charged: false, reason: outcome.error_message } : {}),
          retryable: bundleRetryable,
          next_step: !refundRequired
            ? "Inspect the failed steps before retrying; a rerun charges the solution price again."
            : bundleRetryable
              ? "This run was refunded; retry with exponential backoff after checking the failed steps."
              : gated
                ? "This run was refunded; the gate stops a retry with the same input at the same step. Check the gate's reason under 'gated' first."
                : withheldStep
                  ? "This run was refunded; Strale withheld a step of this bundle. Whether a retry can succeed depends on that step's reason, so follow each step's advice under 'errors' first."
                  : execResult.errors.length === 0
                    ? "This run was refunded; a retry with the same input gets the same answer. Check which inputs you gave: a step without its input is skipped."
                    : "This run was refunded; a retry with the same input will not change the failed steps. Follow each step's advice under 'errors' first.",
          errors: stepFailureEntries(execResult.failures),
        } } : {}),
        step_count: totalSteps,
        latency_ms: latencyMs,
        price_cents: chargedPrice,
        wallet_balance_cents: finalBalance,
        // Present only when a precondition stopped the run. Says which step
        // stopped it, what it saw, and — because the caller's next question is
        // always "was I charged?" — that they were not.
        ...(gated ? { gated: answer.gated } : {}),
      },
      meta: {
        solution_used: sol.slug,
        price_cents: chargedPrice,
        latency_ms: latencyMs,
        wallet_balance_cents: finalBalance,
        audit: auditTrail,
      },
    };
    return viaDo ? answerAsDo(c, response) : c.json(response);
}

// ─── The same run, answered in the shape of POST /v1/do ───────────────────────

interface BundleResponse {
  result: {
    transaction_id: string;
    solution_slug: string;
    status: string;
    errors?: string[];
    details?: Record<string, unknown>;
    latency_ms: number;
    price_cents: number;
    wallet_balance_cents: number;
    [field: string]: unknown;
  };
  meta: { audit: Record<string, unknown> };
}

/** `result.provenance` of a bundle: each step's own sources are in its output. */
function bundleProvenance(slug: string, completedAt: Date | null) {
  return { source: `strale-bundle:${slug}`, fetched_at: (completedAt ?? new Date()).toISOString() };
}

/**
 * The fields a /v1/do caller reads, with everything specific to a bundle under
 * `output`: a caller that reads only `output` still sees which steps failed.
 * A run where no step answered is an error there, as a failed tool is.
 */
function answerAsDo(c: Context<AppEnv>, { result, meta }: BundleResponse) {
  const { transaction_id, latency_ms, price_cents, wallet_balance_cents, ...output } = result;
  setCreditsHeaders(c, wallet_balance_cents, price_cents);
  if (output.status === "failed") {
    return c.json(
      apiError("execution_failed", "No step of the bundled check returned a result. You were not charged.", {
        transaction_id,
        solution_slug: output.solution_slug,
        error: output.errors?.join("; ") ?? output.details?.reason ?? null,
        charged: false,
        ...output.details,
        // `next_step` points here when the bundle's first check failed.
        ...(output.gated ? { gated: output.gated } : {}),
        wallet_balance_cents,
      }),
      500,
    );
  }
  return c.json({
    result: {
      transaction_id,
      status: "completed",
      capability_used: output.solution_slug,
      solution_slug: output.solution_slug,
      price_cents,
      latency_ms,
      wallet_balance_cents,
      output,
      provenance: bundleProvenance(output.solution_slug, null),
    },
    meta: { audit: meta.audit },
  });
}

/**
 * The recorded answer, in the shape POST /v1/do gives every replay: the fields
 * under `result`, as in the first answer, and again at the top level. As in
 * `answerAsDo`, everything the solutions route says is under `output`: also why
 * a run was stopped or failed, and that it was not charged.
 */
async function replayAsDo(
  c: Context<AppEnv>,
  db: ReturnType<typeof getDb>,
  userId: string,
  prior: typeof transactions.$inferSelect,
  { result, meta }: ReturnType<typeof replayedBundle>,
) {
  const { transaction_id, latency_ms, price_cents, ...output } = result;
  const snap = await walletService.readWalletSnapshot(db, userId);
  return c.json(replayBody({
    transaction_id,
    status: prior.status,
    capability_used: output.solution_slug,
    solution_slug: output.solution_slug,
    price_cents,
    latency_ms,
    wallet_balance_cents: snap?.balanceCents ?? 0,
    output,
    provenance: bundleProvenance(output.solution_slug, prior.completedAt),
    meta,
  }));
}

/** What the run would cost and whether the account can pay for it. Writes nothing. */
async function quoteBundle(
  c: Context<AppEnv>,
  db: ReturnType<typeof getDb>,
  user: AppEnv["Variables"]["user"],
  sol: { slug: string; priceCents: number },
) {
  if (user.maxSpendPerHourCents != null) {
    const cap = await spendCapWouldExceed(db, user.id, sol.priceCents, user.maxSpendPerHourCents);
    if (cap) {
      return limitRefusal(c, accountCapError(cap.spent, sol.priceCents, user.maxSpendPerHourCents));
    }
  }
  const snap = await walletService.readWalletSnapshot(db, user.id);
  const available = snap?.availableCents ?? 0;
  return c.json({
    dry_run: true,
    would_execute: sol.slug,
    price_cents: sol.priceCents,
    wallet_balance_cents: snap?.balanceCents ?? 0,
    available_cents: available,
    held_cents: snap?.heldCents ?? 0,
    wallet_sufficient: available >= sol.priceCents,
  });
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function buildInlineAudit(
  solutionSlug: string,
  steps: Array<{ index: number; capabilitySlug: string; status: string; latencyMs: number; error: string | null }>,
  stepsSucceeded: number,
  stepsFailed: number,
  totalLatencyMs: number,
  refunded: boolean,
  c: any,
): Record<string, unknown> {
  // TODO: extract to buildFullSolutionAudit() once the shape stabilizes
  // across multiple solution executions in production. See DEC-20260405-B.
  return {
    requestContext: {
      userAgent: c.req.header("user-agent") ?? null,
      referer: c.req.header("referer") ?? c.req.header("referrer") ?? null,
      origin: c.req.header("origin") ?? null,
      timestamp: new Date().toISOString(),
    },
    solutionSlug,
    steps,
    stepsSucceeded,
    stepsFailed,
    totalLatencyMs,
    refunded,
  };
}
