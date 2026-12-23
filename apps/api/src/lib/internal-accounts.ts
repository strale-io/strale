/**
 * Canonical internal-account rule.
 *
 * Any traffic attributable to these accounts is Strale's own (founder, test
 * accounts, system) and must be excluded from real-traffic metrics —
 * completion rates, demand analysis, revenue. The quality floor
 * (DEC-20260812-A) reads completion rates, so pollution here directly
 * changes catalog decisions.
 *
 * Review H-3 (2026-08-12): this is a SUFFIX rule plus extras — matching
 * lib/daily-digest/fetch-platform.ts, which had the platform's real rule all
 * along — not a literal address list. A literal list silently counted
 * founder debugging accounts (which concentrate on broken capabilities) as
 * customers.
 *
 * Runtime consumers import from here; scripts/lib/internal-accounts.ts
 * re-exports for operator tooling. fetch-platform.ts's local copy is a P2
 * dedup item.
 */
import { sql, type SQL } from "drizzle-orm";

export const INTERNAL_EMAIL_SUFFIXES = [
  "@strale.io",
  "@strale.dev",
  "@strale.internal",
  "@example.com",
];

/**
 * The account the test runner books its own executions against.
 *
 * Exported so the writer — `test-runner.ts`, which creates the account and
 * books against it — shares a definition with the exclusion rule below rather
 * than repeating the address. That one coupling is load-bearing in a way that
 * is easy to miss: the scheduler's
 * executions land in `transactions` as ordinary `status='failed'` rows —
 * including the ALLOW_MATRIX refusals the dispatcher gate raises when it
 * correctly declines to spend vendor credits on a paid capability from a test
 * context. 91 such rows in the last 30 days.
 *
 * Those rows classify as `internal` — the "our bug until proven otherwise"
 * bucket — and would count against the completion rate the quality floor uses
 * to quarantine and propose deactivation (DEC-20260812-A). The only reason
 * they don't is that the floor filters this address out by suffix. Change the
 * address to something outside INTERNAL_EMAIL_SUFFIXES and the floor starts
 * quarantining paid capabilities for a cost-control policy working exactly as
 * intended — silently, since nothing else would look wrong.
 *
 * Wiring the writer is not the same as removing the literal everywhere. The
 * address is still hardcoded, unconnected to this constant, in
 * `routes/capabilities.ts` (:68, :181) and `lib/daily-digest/fetch-platform.ts`
 * (:22) as inline SQL, in `routes/admin.ts` (:298), and in
 * `scripts/since-last-ext.ts` / `scripts/window-inputs.ts`. None of those is a
 * scoring or quarantine consumer — the capabilities.ts pair filter
 * `status='completed'`, admin.ts dumps raw activity, the scripts are operator
 * tooling — so renaming the account would skew reporting rather than trip the
 * floor. Still worth a dedup pass; the point of naming them here is that this
 * constant does not yet make them safe.
 */
export const SYSTEM_ACCOUNT_EMAIL = "system@strale.internal";

/**
 * The account the one-week monitors trial runs on (lib/monitors/trial.ts):
 * Strale's own test account with a topped-up wallet. Matches the suffix rule
 * above, so everything the trial does is excluded from customer figures.
 */
export const MONITORS_TRIAL_ACCOUNT_EMAIL = "test2@strale.io";

export const EXTRA_EXCLUDED_EMAILS = [
  // Founder personal account (Railway CLI, ad-hoc testing).
  "petterlindstrom@hotmail.com",
];

/** SQL LIKE patterns for the suffix rule (postgres `LIKE ANY(...)`). */
export const INTERNAL_EMAIL_LIKE_PATTERNS = INTERNAL_EMAIL_SUFFIXES.map((s) => `%${s}`);

/**
 * Do not interpolate INTERNAL_EMAIL_LIKE_PATTERNS / EXTRA_EXCLUDED_EMAILS
 * into a drizzle-orm `sql` template as `... ANY(${array})`. drizzle's sql
 * tag does not serialize a JS array as a single Postgres array bind
 * parameter for ANY() — it expands to a row-value tuple `ANY(($1, $2))`,
 * which Postgres rejects with "op ANY/ALL (array) requires array on right
 * side". Confirmed root cause of a prior production outage (commit
 * 4bf58d0, crashed loadCatalog on every /v1/suggest request) and repeated
 * since (auto-register.ts, test-scheduler.ts). Use
 * internalAccountEmailExclusionSql() below instead, which builds a
 * parameterized OR-list via sql.join(...) once so nobody has to
 * re-remember this per call site.
 *
 * jobs/quality-floor.ts's `LIKE ANY(${array})` is safe ONLY because it
 * runs through the `postgres` package's own tag (import postgres from
 * "postgres"), not drizzle's — different serialization behind the
 * same-looking syntax. Do not copy that shape into a drizzle
 * db.execute(sql\`\`) call.
 */
export function internalAccountEmailExclusionSql(): SQL {
  // `lower(email)` because `isInternalAccountEmail()` lowercases and Postgres
  // LIKE/= on a `varchar` column does not. Without it the TypeScript predicate
  // and this SQL disagree on any mixed-case address: `SYSTEM@STRALE.INTERNAL`
  // is internal to one and a customer to the other. Found latent by review on
  // 2026-09-04 — every `users.email` in production is currently lower-case and
  // both auth write paths lower-case on insert, so the admitted set is
  // unchanged today. It matters because the first writer that does not is
  // silent: this predicate gates the quality floor, so a mixed-case internal
  // account would start counting against capability completion rates and
  // quarantining real inventory. Both patterns and extras are already
  // lower-case at source, so only the column side needs folding.
  const conditions: SQL[] = [
    ...INTERNAL_EMAIL_LIKE_PATTERNS.map((pattern) => sql`lower(email) LIKE ${pattern}`),
    ...EXTRA_EXCLUDED_EMAILS.map((email) => sql`lower(email) = ${email}`),
  ];
  return sql.join(conditions, sql` OR `);
}

export function isInternalAccountEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const e = email.toLowerCase();
  return (
    INTERNAL_EMAIL_SUFFIXES.some((s) => e.endsWith(s)) ||
    EXTRA_EXCLUDED_EMAILS.includes(e)
  );
}

/**
 * Back-compat literal list for tools that filter by exact address. Prefer
 * isInternalAccountEmail / the SQL patterns — this cannot express the suffix
 * rule and exists only for the operator scripts' equality filters.
 */
export const EXCLUDED_INTERNAL_EMAILS = [
  "petter@strale.io",
  "test@strale.io",
  MONITORS_TRIAL_ACCOUNT_EMAIL,
  SYSTEM_ACCOUNT_EMAIL,
  "test@example.com",
  ...EXTRA_EXCLUDED_EMAILS,
];
