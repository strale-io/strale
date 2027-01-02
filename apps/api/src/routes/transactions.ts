import { recoveryDetails } from "../lib/errors.js";
import { Hono } from "hono";
import { eq, and, desc, isNull, sql } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { transactions, capabilities, transactionQuality, jobCallbacks, walletTransactions } from "../db/schema.js";
import { apiOrigin, listFilesWithUrls } from "../lib/jobs/files.js";
import { requirePrimaryKey, authMiddleware, optionalAuthMiddleware } from "../lib/middleware.js";
import { rateLimitByKey, rateLimitByIp } from "../lib/rate-limit.js";
import { apiError } from "../lib/errors.js";
import {
  computeIntegrityHashVersioned,
  chainVersionOf,
  GENESIS_HASH,
} from "../lib/integrity-hash.js";
import { walkChain, isRowRedacted, redactionReasonText } from "./verify.js";
import { generateAuditToken } from "../lib/audit-token.js";
import { sanitizeFailureReason, redactAuditTrail } from "../lib/sanitize.js";
import { isTransactionId } from "../lib/transaction-id.js";
import { storedBundleOutput, storedProvenance, withoutSettingNames } from "../lib/settings-error-text.js";
import type { AppEnv } from "../types.js";

export const transactionsRoute = new Hono<AppEnv>();

/** The id column is a uuid, so any other text would fail in the database as a 500. Same answer as /v1/audit/:id. */
const notATransactionId = () => apiError("invalid_request", "Transaction id must be a UUID.", {
  fix: "Use the transaction_id returned by POST /v1/do or listed by GET /v1/transactions.",
});

/**
 * What a failed call took from the wallet: its debits less its refunds, which
 * is 0 unless a refund is still on its way. price_cents holds the list price,
 * which beside "failed" reads as a charge. Null for any other status, and for
 * x402, which does not use the wallet.
 */
const CHARGED_CENTS = sql<number | null>`CASE WHEN ${transactions.status} = 'failed' AND ${transactions.paymentMethod} = 'wallet' THEN (
  SELECT GREATEST(COALESCE(-SUM(${walletTransactions.amountCents}), 0), 0)::int FROM ${walletTransactions}
   WHERE ${walletTransactions.referenceId} = ${transactions.id} AND ${walletTransactions.type} IN ('purchase', 'refund')
) END`;
const chargedField = (cents: number | null | undefined) => (cents == null ? {} : { charged_cents: cents });

// GET /v1/transactions — List transactions (auth required)
// Returns both capability and solution transactions.
transactionsRoute.get(
  "/",
  authMiddleware,
  rateLimitByKey(5, 1000),
  async (c) => {
    const user = c.get("user");
    const db = getDb();

    const rows = await db
      .select({
        id: transactions.id,
        status: transactions.status,
        capability_slug: capabilities.slug,
        solution_slug: transactions.solutionSlug,
        price_cents: transactions.priceCents,
        charged_cents: CHARGED_CENTS,
        latency_ms: transactions.latencyMs,
        created_at: transactions.createdAt,
        completed_at: transactions.completedAt,
      })
      .from(transactions)
      .leftJoin(capabilities, eq(transactions.capabilityId, capabilities.id))
      .where(and(eq(transactions.userId, user.id), isNull(transactions.deletedAt)))
      .orderBy(desc(transactions.createdAt))
      .limit(100);

    return c.json({
      transactions: rows.map(({ charged_cents, ...r }) => ({
        ...r,
        ...chargedField(charged_cents),
        type: r.solution_slug ? "solution" : "capability",
        capability_slug: r.capability_slug ?? r.solution_slug,
      })),
    });
  },
);

// GET /v1/transactions/:id — Transaction details
// - Authenticated: can look up any of their own transactions
// - Unauthenticated: can only look up free-tier transactions (is_free_tier=true)
//   Safe because: transaction_id is a UUID (unguessable), free-tier data is non-sensitive,
//   and this enables external audit trail verification without requiring signup.
//
// NOTE: The GET response is flat and does NOT mirror the two-tier result + meta shape
// used by POST /v1/solutions/:slug/execute. Unifying the two response shapes is a
// future decision, not part of this PR. For now, both capability and solution rows
// return the same flat shape with a `type` discriminator.
transactionsRoute.get(
  "/:id",
  optionalAuthMiddleware,
  rateLimitByKey(10, 1000),
  async (c) => {
    const id = c.req.param("id") as string;
    if (!isTransactionId(id)) return c.json(notATransactionId(), 400);
    const user = c.get("user") as { id: string } | undefined;
    const db = getDb();

    const selectFields = {
      id: transactions.id,
      status: transactions.status,
      capability_slug: capabilities.slug,
      solution_slug: transactions.solutionSlug,
      input: transactions.input,
      input_schema: capabilities.inputSchema,
      output: transactions.output,
      error: transactions.error,
      price_cents: transactions.priceCents,
      charged_cents: CHARGED_CENTS,
      latency_ms: transactions.latencyMs,
      provenance: transactions.provenance,
      audit_trail: transactions.auditTrail,
      transparency_marker: transactions.transparencyMarker,
      data_jurisdiction: transactions.dataJurisdiction,
      is_free_tier: transactions.isFreeTier,
      created_at: transactions.createdAt,
      completed_at: transactions.completedAt,
    };

    function formatRow(row: typeof selectFields extends infer T ? { [K in keyof T]: any } : never) {
      const isSolution = row.solution_slug != null;
      const call = { input: row.input, inputSchema: row.input_schema };
      // Only a failed run may say that it was not charged.
      const stored = row.error && row.status !== "failed" ? withoutSettingNames(row.error) : row.error;
      const error = stored ? sanitizeFailureReason(stored, call) : null;
      return {
        id: row.id,
        type: isSolution ? "solution" as const : "capability" as const,
        status: row.status,
        capability_slug: row.capability_slug ?? null,
        solution_slug: row.solution_slug ?? null,
        input: row.input,
        output: isSolution ? storedBundleOutput(row.output) : row.output,
        error,
        ...(error ? { details: recoveryDetails("execution_failed", "", { error }) } : {}),
        price_cents: row.price_cents,
        ...chargedField(row.charged_cents),
        latency_ms: row.latency_ms,
        provenance: storedProvenance(row.provenance),
        // The stored audit body is sanitised at the point it is BUILT
        // (`buildFailureAudit`), which is the authority. This second
        // application exists for the rows written before that was true: 51 of
        // them carry a raw `error_message`, and they cannot be rewritten
        // because `audit_trail` is inside the integrity-chain payload — any
        // edit would invalidate their hash.
        //
        // Not a second sanitiser: the same function, and it is idempotent, so
        // for every row written from now on this is a no-op.
        audit_trail: redactAuditTrail(row.audit_trail),
        transparency_marker: row.transparency_marker,
        data_jurisdiction: row.data_jurisdiction,
        is_free_tier: row.is_free_tier,
        created_at: row.created_at,
        completed_at: row.completed_at,
      };
    }

    function formatRedactedRow(row: typeof selectFields extends infer T ? { [K in keyof T]: any } : never) {
      const isSolution = row.solution_slug != null;
      return {
        id: row.id,
        type: isSolution ? "solution" as const : "capability" as const,
        status: row.status,
        capability_slug: row.capability_slug ?? null,
        solution_slug: row.solution_slug ?? null,
        price_cents: row.price_cents,
        latency_ms: row.latency_ms,
        transparency_marker: row.transparency_marker,
        data_jurisdiction: row.data_jurisdiction,
        is_free_tier: row.is_free_tier,
        created_at: row.created_at,
        completed_at: row.completed_at,
        // F-A-005: explicit body redaction marker. input, output, error,
        // provenance, audit_trail are not returned to unauthenticated callers.
        body_redacted: true as const,
        body_redacted_reason:
          "Free-tier public lookup. input, output, error, provenance, and audit_trail " +
          "are redacted for unauthenticated callers. Authenticate with an API key to " +
          "access the full body.",
      };
    }

    if (user) {
      // Authenticated: look up by ID + user ownership
      const [row] = await db
        .select(selectFields)
        .from(transactions)
        .leftJoin(capabilities, eq(transactions.capabilityId, capabilities.id))
        .where(and(eq(transactions.id, id), eq(transactions.userId, user.id), isNull(transactions.deletedAt)))
        .limit(1);

      if (!row) {
        return c.json(apiError("not_found", "Transaction not found."), 404);
      }

      // Portfolio 2.11: async-job extras. Files carry a URL minted on this
      // read and valid for an hour, so a poll is also how a link is renewed.
      // Both lookups are by primary/indexed key and return nothing for the
      // vast majority of transactions.
      const [files, [callback]] = await Promise.all([
        listFilesWithUrls(db, id, apiOrigin()),
        db
          .select({
            state: jobCallbacks.state,
            attempts: jobCallbacks.attempts,
            next_attempt_at: jobCallbacks.nextAttemptAt,
            last_status_code: jobCallbacks.lastStatusCode,
            delivered_at: jobCallbacks.deliveredAt,
          })
          .from(jobCallbacks)
          .where(eq(jobCallbacks.transactionId, id))
          .limit(1),
      ]);

      return c.json({
        ...formatRow(row),
        ...(files.length > 0 ? { files } : {}),
        ...(callback ? { callback } : {}),
      });
    }

    // F-A-005: Unauthenticated lookups return a redacted envelope — body fields
    // (input/output/error/provenance/audit_trail) are NOT returned. The sibling
    // GET /:id/verify is unaffected because its response is hash-only (no PII).
    const [row] = await db
      .select(selectFields)
      .from(transactions)
      .leftJoin(capabilities, eq(transactions.capabilityId, capabilities.id))
      .where(and(eq(transactions.id, id), eq(transactions.isFreeTier, true), isNull(transactions.deletedAt)))
      .limit(1);

    if (!row) {
      // Don't leak whether the transaction exists or just requires auth
      return c.json(
        apiError(
          "not_found",
          "Transaction not found. Paid transaction lookups require an API key.",
        ),
        404,
      );
    }

    return c.json(formatRedactedRow(row));
  },
);

// GET /v1/transactions/:id/verify — Verify cryptographic integrity of a transaction record
// F-AUDIT-15 + MED-7: this endpoint adds an ownership check to the public
// /v1/verify/:id (auth'd users see only their own; unauth see only free-tier).
// Apart from that filter, it now uses the same walker, depth ceiling, and
// response shape as the public endpoint — pre-fix it had its own walker
// hardcoded to depth=10, no truncated flag, no redacted-aware handling, no
// methodology_url. Two endpoints with divergent answers for the same row.
const AUTH_VERIFY_MAX_DEPTH = 50;
const AUTH_VERIFY_DEFAULT_DEPTH = 20;

transactionsRoute.get(
  "/:id/verify",
  optionalAuthMiddleware,
  // The same walk as /v1/verify/:id, so the same count.
  rateLimitByIp(10, 60_000, "verify"),
  async (c) => {
    const id = c.req.param("id") as string;
    if (!isTransactionId(id)) return c.json(notATransactionId(), 400);
    const user = c.get("user") as { id: string } | undefined;
    const db = getDb();

    // MED-7: depth query param matches public endpoint.
    const depthParam = parseInt(c.req.query("depth") ?? String(AUTH_VERIFY_DEFAULT_DEPTH), 10);
    const maxDepth = Math.min(Math.max(Number.isFinite(depthParam) ? depthParam : AUTH_VERIFY_DEFAULT_DEPTH, 1), AUTH_VERIFY_MAX_DEPTH);

    // Look up transaction — ownership filter is the unique value of this
    // endpoint (auth'd: only your own; unauth: only free-tier). Note: we
    // do NOT exclude redacted rows here — verify needs to be able to walk
    // through (and report on) redacted predecessors per F-AUDIT-13/16.
    const condition = user
      ? and(eq(transactions.id, id), eq(transactions.userId, user.id))
      : and(eq(transactions.id, id), eq(transactions.isFreeTier, true));

    const [txn] = await db
      .select()
      .from(transactions)
      .where(condition)
      .limit(1);

    if (!txn) {
      return c.json(apiError("not_found", "Transaction not found."), 404);
    }

    // CCO P0 #5: rows in 'unhashed_legacy' state predate the cryptographic
    // chain (migration 0047 backfilled them). Same handling as public verify.
    if (txn.complianceHashState === "unhashed_legacy") {
      return c.json({
        transaction_id: txn.id,
        verified: null,
        hash_valid: null,
        legacy: true,
        legacy_reason:
          "Transaction predates Strale's cryptographic audit chain. " +
          "It has no integrity_hash by design — see /v1/audit/:id for the reconstructed compliance record (informational, not hash-protected).",
        transaction_metadata: {
          created_at: txn.createdAt instanceof Date ? txn.createdAt.toISOString() : txn.createdAt,
          status: txn.status,
        },
        methodology_url: "https://strale.io/security",
      });
    }

    if (!txn.integrityHash) {
      return c.json({
        transaction_id: id,
        verified: false,
        hash_valid: false,
        reason: "Transaction does not have an integrity hash (may be too old or in-progress).",
      });
    }

    // F-AUDIT-11: previousHash defaults to GENESIS_HASH, matching the worker
    // in jobs/integrity-hash-retry.ts and the public /v1/verify/:id endpoint.
    // Same rule-selection as /v1/verify: the row says which payload hashed it.
    const recomputed = computeIntegrityHashVersioned(
      { ...txn, receiptDigest: txn.receiptDigest ?? null },
      txn.previousHash ?? GENESIS_HASH,
      chainVersionOf(txn.integrityPayloadVersion),
    );
    const storedHash = txn.integrityHash;
    const hashValid = recomputed === storedHash;

    // MED-7: shared walker — eliminates depth + flag drift between the two
    // endpoints. Deletion-aware handling (redacted_links) and truncation
    // signalling are inherited.
    const chain = await walkChain(db, txn.previousHash, maxDepth);

    // Same rule as the public /v1/verify: the 90-day content redaction sets
    // redactedAt only, and those rows must read as redacted, not broken.
    const targetRedacted = isRowRedacted(txn);
    const targetVerifiedLink = !targetRedacted && hashValid;

    return c.json({
      transaction_id: txn.id,
      verified: (targetVerifiedLink || targetRedacted) && chain.brokenLinks === 0,
      hash_valid: targetRedacted ? null : hashValid,
      redacted: targetRedacted,
      // Same reason text and field as the public /v1/verify, so a customer
      // checking their own row is told which rule removed its content.
      ...(targetRedacted ? {
        redaction_reason: redactionReasonText(txn.deletionReason ?? null),
        deletion_reason: txn.deletionReason ?? null,
      } : {}),
      chain: {
        length: chain.length + 1,
        verified_links: chain.verifiedLinks + (targetVerifiedLink ? 1 : 0),
        broken_links: chain.brokenLinks + (!targetRedacted && !hashValid ? 1 : 0),
        redacted_links: chain.redactedLinks + (targetRedacted ? 1 : 0),
        reaches_genesis: chain.reachesGenesis,
        max_depth: maxDepth,
        truncated: chain.truncated,
        truncated_reason: chain.truncated ? `max_depth_reached (N=${maxDepth})` : null,
        ...(chain.firstBrokenLinkId ? { first_broken_link_id: chain.firstBrokenLinkId } : {}),
      },
      transaction_metadata: {
        created_at: txn.createdAt instanceof Date ? txn.createdAt.toISOString() : txn.createdAt,
        transparency_marker: txn.transparencyMarker,
        data_jurisdiction: txn.dataJurisdiction,
        status: txn.status,
      },
      methodology_url: "https://strale.io/security",
    });
  },
);

// DELETE /v1/transactions/:id — Soft-delete with in-place PII redaction.
// GDPR Art. 17 right-to-erasure. Caller must own the transaction.
// legal_hold = true → 423 Locked. Deletion is represented by the
// deleted_at / redacted_at / deletion_reason columns on the row itself
// (no separate audit-event row — see SA.2a.3a Sub-report C).
//
// Per-row content-hash verifiability is sacrificed on redaction; chain-link
// continuity is preserved via the original `integrityHash` and `previousHash`.
transactionsRoute.delete(
  "/:id",
  authMiddleware,
  requirePrimaryKey,
  rateLimitByKey(5, 1000),
  async (c) => {
    const id = c.req.param("id") as string;
    if (!isTransactionId(id)) return c.json(notATransactionId(), 400);
    const user = c.get("user");
    const db = getDb();

    return await db.transaction(async (tx) => {
      const [row] = await tx
        .select({
          id: transactions.id,
          legalHold: transactions.legalHold,
        })
        .from(transactions)
        .where(and(
          eq(transactions.id, id),
          eq(transactions.userId, user.id),
          isNull(transactions.deletedAt),
        ))
        .limit(1);

      if (!row) {
        return c.json(apiError("not_found", "Transaction not found."), 404);
      }

      if (row.legalHold) {
        return c.json(
          apiError(
            "locked",
            "This transaction is under legal hold and cannot be deleted. Contact compliance@strale.io.",
          ),
          423,
        );
      }

      const now = new Date();

      await tx
        .update(transactions)
        .set({
          deletedAt: now,
          redactedAt: now,
          deletionReason: "user_request",
          input: {},
          output: null,
          error: null,
          auditTrail: null,
          provenance: null,
          idempotencyKey: null,
        })
        .where(eq(transactions.id, id));

      await tx
        .update(transactionQuality)
        .set({ deletedAt: now })
        .where(eq(transactionQuality.transactionId, id));

      return c.json({
        id,
        deleted_at: now.toISOString(),
        redacted_at: now.toISOString(),
        deletion_reason: "user_request",
      });
    });
  },
);

// POST /v1/transactions/:id/audit-token — Re-issue a shareable audit URL.
// F-A-006: audit tokens expire (default 90d). Owners refresh via this
// endpoint. Auth required, ownership enforced, deleted rows return 404
// (SA.2a.2a A-filter pattern). Free-tier rows (userId NULL) fall through
// ownership check naturally and return 404.
transactionsRoute.post(
  "/:id/audit-token",
  authMiddleware,
  requirePrimaryKey,
  rateLimitByKey(5, 1000),
  async (c) => {
    const id = c.req.param("id") as string;
    if (!isTransactionId(id)) return c.json(notATransactionId(), 400);
    const user = c.get("user");
    const db = getDb();

    const body = (await c.req.json().catch(() => ({}))) as {
      expires_in_days?: unknown;
    };

    // Validate expires_in_days: integer, 1-365, default 90.
    let expiresInDays = 90;
    if (body.expires_in_days !== undefined) {
      if (
        typeof body.expires_in_days !== "number" ||
        !Number.isInteger(body.expires_in_days) ||
        body.expires_in_days < 1 ||
        body.expires_in_days > 365
      ) {
        return c.json(
          apiError(
            "invalid_request",
            "expires_in_days must be an integer between 1 and 365.", { fix: "Send 'expires_in_days' as an integer between 1 and 365." },
          ),
          400,
        );
      }
      expiresInDays = body.expires_in_days;
    }

    const [row] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(
        eq(transactions.id, id),
        eq(transactions.userId, user.id),
        isNull(transactions.deletedAt),
      ))
      .limit(1);

    if (!row) {
      // No-existence-leak: same 404 whether the row doesn't exist, belongs
      // to someone else, or was soft-deleted.
      return c.json(apiError("not_found", "Transaction not found."), 404);
    }

    const { token, expiresAt } = generateAuditToken(id, expiresInDays * 24 * 60 * 60);

    return c.json({
      transaction_id: id,
      token,
      expires_at: expiresAt,
      expires_at_iso: new Date(expiresAt * 1000).toISOString(),
      audit_url: `https://strale.io/audit/${id}?token=${token}&expires_at=${expiresAt}`,
    });
  },
);
