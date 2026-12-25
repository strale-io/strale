import { eq } from "drizzle-orm";
import { getDb } from "../db/index.js";
import { sourceHealth } from "../db/schema.js";
import { logHealthEvent } from "./health-monitor.js";
import { categorizeFailureReason, isRetryableFailure } from "./trust-helpers.js";
import { fireAndForget } from "./fire-and-forget.js";
import { log } from "./log.js";
import { isRefusalMessage } from "./capability-refusal.js";

// Circuit breaker states
type CircuitState = "closed" | "open" | "half_open";

// Thresholds
const CONSECUTIVE_FAILURE_THRESHOLD = 3;
/**
 * Failures a retry cannot fix open a closed breaker sooner, but never on one
 * call alone. A breaker on trial (half-open, or open past its retry time) is
 * different: any one failure reopens it.
 */
const NON_RETRYABLE_FAILURE_THRESHOLD = 2;
const INITIAL_BACKOFF_MINUTES = 5;
const MAX_BACKOFF_MINUTES = 30;

export interface CircuitBreakerCheck {
  allowed: boolean;
  state: CircuitState;
  reason?: string;
  next_retry_at?: string;
}

/**
 * Check if a capability is allowed to execute.
 * Returns { allowed: true } if circuit is closed or half_open and ready to test.
 * Returns { allowed: false } if circuit is open and not yet ready to retry.
 */
export async function checkCircuitBreaker(
  slug: string,
): Promise<CircuitBreakerCheck> {
  const db = getDb();

  // F-0-011: SELECT FOR UPDATE + conditional write in a single tx prevents
  // two concurrent callers from both transitioning open → half_open past
  // nextRetryAt. Only the state check and the write sit inside the lock.
  return db.transaction(async (tx) => {
    const [health] = await tx
      .select()
      .from(sourceHealth)
      .where(eq(sourceHealth.capabilitySlug, slug))
      .limit(1)
      .for("update");

    // No health record yet — capability is healthy (never failed)
    if (!health) {
      return { allowed: true, state: "closed" };
    }

    const state = health.state as CircuitState;

    if (state === "closed") {
      return { allowed: true, state: "closed" };
    }

    if (state === "open") {
      const now = new Date();

      // Check if it's time to transition to half_open
      if (retryTimePassed(health, now)) {
        // Transition to half_open — allow one test request
        await tx
          .update(sourceHealth)
          .set({ state: "half_open", updatedAt: now })
          .where(eq(sourceHealth.id, health.id));

        return { allowed: true, state: "half_open" };
      }

      // Still in backoff period
      return suspended(slug, health.nextRetryAt);
    }

    // half_open — allow the test request through
    return { allowed: true, state: "half_open" };
  });
}

/**
 * The same answer as `checkCircuitBreaker`, without writing: an open breaker
 * past its retry time is allowed through and stays open until the call's own
 * result closes or reopens it. For a rail that asks before it knows the call
 * is paid for, where an unverified request must not change the breaker.
 */
export async function peekCircuitBreaker(slug: string): Promise<CircuitBreakerCheck> {
  const [health] = await getDb().select().from(sourceHealth).where(eq(sourceHealth.capabilitySlug, slug)).limit(1);
  if (!health || health.state !== "open") {
    return { allowed: true, state: (health?.state ?? "closed") as CircuitState };
  }
  if (retryTimePassed(health, new Date())) return { allowed: true, state: "open" };
  return suspended(slug, health.nextRetryAt);
}

function retryTimePassed(health: { nextRetryAt: Date | null }, now: Date): boolean {
  return health.nextRetryAt !== null && now >= health.nextRetryAt;
}

function suspended(slug: string, nextRetryAt: Date | null): CircuitBreakerCheck {
  return {
    allowed: false,
    state: "open",
    reason: `Capability '${slug}' is temporarily suspended due to repeated failures.`,
    next_retry_at: nextRetryAt?.toISOString(),
  };
}

/**
 * Record a successful execution. Resets circuit to closed.
 */
export async function recordSuccess(slug: string): Promise<void> {
  const db = getDb();
  const now = new Date();

  // F-0-011: SELECT FOR UPDATE + conditional INSERT/UPDATE in a single tx.
  // Log emission lives outside the critical section — it's fire-and-forget
  // and would only block the lock for no benefit.
  const previousState = await db.transaction(async (tx) => {
    const [health] = await tx
      .select()
      .from(sourceHealth)
      .where(eq(sourceHealth.capabilitySlug, slug))
      .limit(1)
      .for("update");

    if (!health) {
      // First success — create record in closed state
      await tx.insert(sourceHealth).values({
        capabilitySlug: slug,
        state: "closed",
        consecutiveFailures: 0,
        totalSuccesses: 1,
        totalFailures: 0,
        lastSuccessAt: now,
        backoffMinutes: INITIAL_BACKOFF_MINUTES,
        updatedAt: now,
      });
      return null;
    }

    // Reset to closed on any success
    await tx
      .update(sourceHealth)
      .set({
        state: "closed",
        consecutiveFailures: 0,
        totalSuccesses: health.totalSuccesses + 1,
        lastSuccessAt: now,
        backoffMinutes: INITIAL_BACKOFF_MINUTES, // Reset backoff
        openedAt: null,
        nextRetryAt: null,
        updatedAt: now,
      })
      .where(eq(sourceHealth.id, health.id));

    return health.state;
  });

  // Log recovery if previously open or half_open (after tx commits)
  if (previousState === "open" || previousState === "half_open") {
    fireAndForget(
      () =>
        logHealthEvent({
          eventType: "circuit_breaker",
          capabilitySlug: slug,
          tier: 1,
          actionTaken: "Circuit breaker recovered",
          details: { previous_state: previousState },
        }),
      { label: "health-event-log", context: { slug, event: "recovered" } },
    );
  }
}

/**
 * Errors caused by user input, not by capability malfunction.
 * These should NOT count toward circuit breaker tripping — the capability
 * worked correctly, the user just asked for something that doesn't exist.
 */
const USER_INPUT_ERROR_PATTERNS = [
  "No DNS records found",        // dns-lookup: non-existent domain (correct result)
  "Domain may not exist",        // dns-lookup: variant
  "URL returned HTTP 4",         // url-to-markdown: 400/401/403/404 from target site
  "URL returned HTTP 5",         // url-to-markdown, cookie-scan: 5xx from target site (target's problem, not ours)
  "the domain's own nameservers gave no answer", // dns-lookup: the caller's domain, not our resolver (capabilities/lib/bounded-dns.ts)
  "URL did not answer",          // cookie-scan: the caller's target site timed out or dropped the connection
  "could not be loaded (HTTP",   // url-to-markdown browserless path: generic target-site HTTP failure
  "This site exists but blocks", // url-to-markdown: 403 bot protection
  "blocks automated access",     // url-to-markdown: known blocked sites
  "is required",                 // missing input field
  "not found",                   // package/entity not found in registry
  "This URL returns JSON",       // url-to-markdown: user passed an API endpoint
  "This URL points to a PDF",    // url-to-markdown: PDF file
  "This URL points to an image", // url-to-markdown: image file
  "Could not repair JSON",       // json-repair: unrecoverable input
  // lib/tos-blocklist.ts: the caller asked for a site whose ToS
  // forbids automated access. The executor worked correctly and declined, so
  // this must not trip the breaker — otherwise a burst of Trustpilot URLs
  // (28 arrived in 16 days) would take the capability down for everyone.
  // Kept in sync with TOS_REFUSAL_MARKER by tos-blocklist.test.ts.
  "Terms of Service prohibit automated access",
];

/**
 * Refusals the PLATFORM issued, as distinct from bad caller input.
 *
 * The first three are the `guarded-executor.ts` error classes — the dispatcher gate
 * declining to spend vendor credits from a non-customer context, an
 * unclassified capability failing closed, and an exhausted test budget. Every
 * one of them means the gate worked. None is evidence the capability or its
 * upstream is unhealthy, so none may open the breaker.
 *
 * Until now nothing routed them here: `test-runner.ts` never called
 * `recordFailure`, which is what made them inert (and what the cost-control
 * accounting tests rely on). The DK hardening changes that — it deliberately
 * wires test failures with an `unknown`/`upstream_transient` verdict into the
 * breaker, and an ALLOW_MATRIX refusal classifies as `unknown`. Without this
 * guard, every paid capability's scheduled test would trip its own breaker and
 * suspend it for real customers: 91 such refusals across 8 capabilities in the
 * last 30 days.
 *
 * Kept separate from USER_INPUT_ERROR_PATTERNS on purpose. A refusal here is
 * not caller-attributable — nobody asked for it — so folding it into the
 * user-input list would misreport whose fault it was everywhere else that list
 * is read.
 */
const PLATFORM_REFUSAL_PATTERNS = [
  "refuses invocation from context kind", // CapabilityInvocationRefusedError
  "Non-customer invocations are refused", // CapabilityNotClassifiedError
  "test budget", // BudgetExhaustedError ("has exhausted its <window> test budget")
  // capabilities/lib/cpsc-register.ts: our own copy is not read yet just after a
  // deploy. Worded otherwise once a reading has failed, which does count.
  "is still being read; send the call again",
];

/** Exported so tests can assert the pattern list stays in sync with its producers. */
export function isPlatformRefusal(reason: string): boolean {
  return PLATFORM_REFUSAL_PATTERNS.some((p) => reason.includes(p));
}

/**
 * A 5xx from the caller's own target site, in the one shape web-provider
 * builds it ("The target site (host) returned a server error (HTTP 503)").
 * Matched by its subject, not by "returned a server error" alone: registries
 * word their own 5xx the same way (cvrapi.dk, Companies House), and a
 * registry outage is the tool's upstream failing, which the breaker must see
 * (promise-audit follow-up (56)).
 */
const TARGET_SITE_5XX_RE = /The target site(?: \(\S+\))? returned a server error/;

/** Exported so tests can assert the pattern list stays in sync with its producers. */
export function isUserInputError(reason: string): boolean {
  // Refusals come from the ONE authority (#436), not from a second copy of
  // its pattern list matched by a different rule. This list keeps only the
  // target-attributable strings that are genuinely this module's own concern
  // — a 404 on the caller's URL is not a "refusal", but it is still not the
  // capability's ill health — and those legitimately appear mid-message, so
  // they keep substring matching.
  return (
    isRefusalMessage(reason) ||
    USER_INPUT_ERROR_PATTERNS.some((p) => reason.includes(p)) ||
    TARGET_SITE_5XX_RE.test(reason)
  );
}

/**
 * Record a failed execution. May trip the circuit breaker open.
 * Non-retryable failures (permanent_move, endpoint_gone, auth_expired, etc.)
 * trip the breaker on the second consecutive failure, with max backoff; one call
 * alone never suspends a tool for everyone. Transient failures use the normal
 * 3-consecutive threshold with exponential backoff. A failure while the breaker
 * is being retried (half_open, or open past its retry time) reopens it at once.
 *
 * User-input errors (non-existent domains, 404s on target URLs, missing fields)
 * are silently ignored — the capability worked correctly, it's the input that's
 * invalid. See USER_INPUT_ERROR_PATTERNS.
 */
export async function recordFailure(slug: string, failureReason?: string): Promise<void> {
  // Skip circuit breaker for user-input errors — the capability is healthy
  if (failureReason && isUserInputError(failureReason)) {
    return;
  }

  // The platform declined to run it. The gate working is not the capability
  // failing — see PLATFORM_REFUSAL_PATTERNS.
  if (failureReason && isPlatformRefusal(failureReason)) {
    return;
  }

  const db = getDb();
  const category = categorizeFailureReason(failureReason ?? null);

  // Skip circuit breaker for manifest_drift (PR #109 sentinel emissions per
  // DEC-20260513-B + DEC-20260513-C). The capability is still serving valid
  // data; only the manifest's output_field_reliability declaration is wrong
  // or incomplete. The failure is recorded in test_results with the
  // structured `guaranteed_field_missing:*` reason for triage visibility,
  // but the customer-facing breaker stays closed. Real upstream failures
  // (HTTP 5xx, exception, timeout) continue to trip via the unchanged
  // consecutive-failure thresholds below.
  if (category === "manifest_drift") {
    return;
  }

  const retryable = isRetryableFailure(category);
  const now = new Date();

  // F-0-011: SELECT FOR UPDATE + conditional write inside a single tx.
  // Returns a discriminated action so the post-tx log emission knows which
  // health-event payload to emit without re-reading the row.
  const result = await db.transaction(async (tx) => {
    const [health] = await tx
      .select()
      .from(sourceHealth)
      .where(eq(sourceHealth.capabilitySlug, slug))
      .limit(1)
      .for("update");

    if (!health) {
      // First failure: counted, and the breaker stays closed.
      await tx.insert(sourceHealth).values({
        capabilitySlug: slug,
        state: "closed",
        consecutiveFailures: 1,
        totalFailures: 1,
        totalSuccesses: 0,
        lastFailureAt: now,
        backoffMinutes: INITIAL_BACKOFF_MINUTES,
        updatedAt: now,
      });
      return { action: "first-closed" as const };
    }

    const newConsecutive = health.consecutiveFailures + 1;
    const newTotalFailures = health.totalFailures + 1;

    const onTrial = health.state === "half_open" || (health.state === "open" && retryTimePassed(health, now));
    const shouldTrip = onTrial
      || newConsecutive >= (retryable ? CONSECUTIVE_FAILURE_THRESHOLD : NON_RETRYABLE_FAILURE_THRESHOLD);

    if (shouldTrip) {
      const backoff = !retryable
        ? MAX_BACKOFF_MINUTES
        : onTrial
          ? Math.min(health.backoffMinutes * 2, MAX_BACKOFF_MINUTES)
          : INITIAL_BACKOFF_MINUTES;

      const nextRetry = new Date(now.getTime() + backoff * 60_000);

      await tx
        .update(sourceHealth)
        .set({
          state: "open",
          consecutiveFailures: newConsecutive,
          totalFailures: newTotalFailures,
          lastFailureAt: now,
          openedAt: now,
          nextRetryAt: nextRetry,
          backoffMinutes: backoff,
          updatedAt: now,
        })
        .where(eq(sourceHealth.id, health.id));

      return { action: "tripped" as const, newConsecutive, backoff };
    }

    // Increment failure count but stay closed (below threshold)
    await tx
      .update(sourceHealth)
      .set({
        consecutiveFailures: newConsecutive,
        totalFailures: newTotalFailures,
        lastFailureAt: now,
        updatedAt: now,
      })
      .where(eq(sourceHealth.id, health.id));

    return { action: "incremented" as const };
  });

  // Emit logs after the tx commits
  if (result.action === "tripped") {
    const tripReason = !retryable
      ? `repeated non-retryable ${category} failures`
      : `${result.newConsecutive} consecutive failures`;

    fireAndForget(
      () =>
        logHealthEvent({
          eventType: "circuit_breaker",
          capabilitySlug: slug,
          tier: 1,
          actionTaken: `Circuit breaker tripped: ${tripReason}`,
          details: { state: "open", category, consecutive_failures: result.newConsecutive, backoff_minutes: result.backoff },
        }),
      { label: "health-event-log", context: { slug, event: "tripped", category } },
    );
  }
}

/**
 * Record a successful test execution as evidence of capability health.
 * Only called for known_answer tests, which prove end-to-end functionality
 * (`shouldRecordTestEvidence` in test-runner.ts) — NOT for edge cases or
 * dry-run schema checks.
 *
 * Transitions: open (past retry) → closed, open (in backoff) → half_open,
 * half_open → closed, closed → no-op. A closed breaker keeps its failure
 * count: a passing scheduled test never clears customers' consecutive failures.
 */
export async function recordTestEvidence(slug: string): Promise<void> {
  const db = getDb();
  const now = new Date();

  // F-0-011: SELECT FOR UPDATE + conditional write inside a single tx.
  // Log emission lives outside the critical section.
  const result = await db.transaction(async (tx) => {
    const [health] = await tx
      .select()
      .from(sourceHealth)
      .where(eq(sourceHealth.capabilitySlug, slug))
      .limit(1)
      .for("update");

    if (!health) return { action: "none" as const }; // No breaker record — nothing to recover
    const state = health.state as CircuitState;
    if (state === "closed") return { action: "none" as const }; // Already healthy

    if (state === "half_open" || (state === "open" && health.nextRetryAt && now >= health.nextRetryAt)) {
      // Retry window passed or already half_open — close immediately
      await tx
        .update(sourceHealth)
        .set({
          state: "closed",
          consecutiveFailures: 0,
          lastSuccessAt: now,
          backoffMinutes: INITIAL_BACKOFF_MINUTES,
          openedAt: null,
          nextRetryAt: null,
          updatedAt: now,
        })
        .where(eq(sourceHealth.id, health.id));

      return { action: "recovered" as const, previousState: state };
    }

    // Open but still in backoff — move to half_open so next call goes through
    if (state === "open") {
      await tx
        .update(sourceHealth)
        .set({ state: "half_open", updatedAt: now })
        .where(eq(sourceHealth.id, health.id));

      return { action: "half-opened" as const };
    }

    return { action: "none" as const };
  });

  // Emit logs after the tx commits
  if (result.action === "recovered") {
    log.info(
      { label: "circuit-breaker-recovered-via-test", capability_slug: slug, previous_state: result.previousState },
      "circuit-breaker-recovered-via-test",
    );
    fireAndForget(
      () =>
        logHealthEvent({
          eventType: "circuit_breaker",
          capabilitySlug: slug,
          tier: 1,
          actionTaken: "Circuit breaker recovered via test evidence",
          details: { previous_state: result.previousState, recovery_source: "test_evidence" },
        }),
      { label: "health-event-log", context: { slug, event: "recovered-test-evidence" } },
    );
  } else if (result.action === "half-opened") {
    log.info(
      { label: "circuit-breaker-half-open-via-test", capability_slug: slug },
      "circuit-breaker-half-open-via-test",
    );
  }
}

/**
 * Get health status for all capabilities (for monitoring endpoint).
 */
export async function getAllHealth(): Promise<
  Array<{
    capability_slug: string;
    state: string;
    consecutive_failures: number;
    total_failures: number;
    total_successes: number;
    last_failure_at: string | null;
    last_success_at: string | null;
    next_retry_at: string | null;
  }>
> {
  const db = getDb();

  const rows = await db.select().from(sourceHealth);

  return rows.map((r) => ({
    capability_slug: r.capabilitySlug,
    state: r.state,
    consecutive_failures: r.consecutiveFailures,
    total_failures: r.totalFailures,
    total_successes: r.totalSuccesses,
    last_failure_at: r.lastFailureAt?.toISOString() ?? null,
    last_success_at: r.lastSuccessAt?.toISOString() ?? null,
    next_retry_at: r.nextRetryAt?.toISOString() ?? null,
  }));
}
