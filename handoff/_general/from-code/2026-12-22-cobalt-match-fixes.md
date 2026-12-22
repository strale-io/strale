Intent: fix what the fourth independent review of `us-company-data-cobalt` left open (S1, N1, N2, N3), so the relist PR starts clean. Nothing is relisted.

Branch: `claude/cobalt-match-fixes`, cut from origin/main at 11a0b93a (#1253 merged). Testing was offline only. No call reached Cobalt or any paid API. No secret and no production database was read.

## Still paused, on purpose

These are untouched:
- `DEACTIVATED` in `apps/api/src/capabilities/auto-register.ts`;
- the manifest description "Currently unavailable";
- `held` in vendors.yaml;
- platform-facts.

## What changed

**S1, match (should-fix).** File: `apps/api/src/capabilities/us-company-data-cobalt.ts`.
- New `NAME_FORM_WORDS`: lp, pc, pa, plc, co, company, lc, l3c, pbc, chtd, chartered, sc, na and pty. These are form words that are never dropped.
- A request whose last word is one of them has family null and names that form. It now matches only a row with no further form word. "Acme LP" no longer matches "ACME LP LLC", and the same holds for "Smith PC" against "SMITH PC PLLC", "Acme PLC" against "ACME PLC INC" and "Acme Co" against "ACME CO LLC".
- Still matched: the dotted spelling of the same name ("Acme LP" matches "ACME, L.P.").
- A request with no form word still matches any single form of its root. The families are unchanged.

**N1, rivals.** `withoutCloseAlternative` became `withoutCloseRival`. It now looks for a same-root registration with a different sosId (or none) in `results` as well as in `alternativeResults`/`possibleAlternatives`.
- This applies to exact picks and to legal_form_variant picks.
- Rows of the picked registration (the row itself, or the same sosId) are not rivals.
- The asymmetry noted in the previous handoff is gone. "Acme Inc" with ACME INC and ACME LLC both in `results` is now found:false, with both listed.
- The manifest limitation was narrowed to say so, and to describe S1.

**N2, x402 on /v1/do.**
- `ExecuteFreeTierOptions` takes an optional `timeoutMs`. `executeFreeTier` calls `setCostDeadline(timeoutMs)` right before `executeWithRetry`, which is after the claim and the transaction row.
- `routes/do.ts` passes `timeoutSeconds * 1000` on the x402-paid branch only.
- The free-tier branch is unchanged. No free-tier tool needs a minimum budget.

**N3, test only.** The new `apps/api/src/routes/x402-gateway-v2.call-deadline.test.ts` drives the real `/x402/:slug` route. Payment, claim, settlement, database and executor are mocked.
- First attempt: a 429 after 2 s. The retry must see the same deadline, start + 55 s, with 53 s left.
- Control: a slug with no budget gets no deadline.
- The source-order test in the cobalt test file stays.

## Evidence

Receipt: `archive/receipts/2026-12-22-test-run-cobalt-fourth-review.json`.

Fail-before:
- S1/N1, against main's executor: 8 tests fail (4 S1, 2 N1, 2 table rows). The controls pass.
- N2, against main's `do.ts` and `dispatch.ts`: both tests fail (35000 seen, 40000 expected; 55000 seen, 60000 expected).
- N3: main's gateway is already correct, so the test was checked against two mutations, and fails on both. Mutation (a) moved the deadline into the retry closure; mutation (b) removed it.

Pass-after: 31 files and 3151 tests, 0 failed. The files are the cobalt and a2 tests, upstream-failure-replay*, offline-contract, the manifest suites, do.core, do.spend-cap, do.async, all x402-gateway-v2.* tests, retry, vendor-monthly-cap, x402-eligibility.guard, lib/do/batch and upgrade, and others.

Checks:
- `tsc --noEmit` passed.
- `check-manifest-guaranteed-consistency.mjs --strict`, the migration ledger, no-bare-catch and upstream-catches passed.
- claims, env, models, migrations, vendors, vendor-terms, docs, context, protocols and coverage-matrix checks passed.

## Deploy mechanism

- The code changes take effect with the API deploy. There is no migration block.
- The limitation text reaches the DB at boot through `applyManifestText` (`apps/api/src/index.ts:377`). Check it after deploy by reading the limitation row.

## Not verified

- `validate-capability.ts` and `checkReadiness`: both need the database. The tool is paused.
- Whether NAME_FORM_WORDS is the right list. "sc", "na" and "pty" were added on judgement. Each word only narrows matching, so a few genuine matches may become charged no-matches.
- That the reset is right for every x402 caller of /v1/do. Total wall time can now exceed `timeout_seconds` by the verification time. The wallet path behaves the same.

Next: the relist PR, after this merges and the deploy is verified. The sandbox smoke test from the previous handoff is still the cheapest live check.
