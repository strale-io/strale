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

## Review round two (PR #1255, PASS WITH NITS)

Commit 690d648b. Receipt: `archive/receipts/2026-12-22-test-run-cobalt-fourth-review-round-two.json`.

- **S1, corrected.** co, company, pty and pbc left `NAME_FORM_WORDS`. They are usually part of the name, with the real form after them. Found again, as on main: "Goldman Sachs & Co" → GOLDMAN SACHS & CO. LLC, "Bain & Company" → BAIN & COMPANY, INC., "Acme Pty" → ACME PTY LTD, "Acme PBC" → ACME PBC INC, and five more, each a test. LP, PC, PA and PLC keep the protection; "Acme PA" against ACME PA INC replaced "Acme Co" in the S1 set. "Acme Co" with ACME CO and ACME CO LLC both in results is still found:false, through the rival rule, and so is "Bain & Company" with BAIN & COMPANY and BAIN & COMPANY, INC.
- **N1, narrowed.** When the request names a legal form, only rows of that family or with no form are rivals. "Acme Inc" beside ACME LLC is found again, as on main. Beside ACME CORP it is not, and "Apple Inc" with APPLE INC., APPLE LLC and APPLE CORPORATION is found:false. A request with no form keeps the root-only rule. Three fixtures from earlier rounds (`foundWithSameRootAlternative`, `foundWithSameRootResult`, `variantWithSameRootResult`) now answer found:true for their own form; same-form and no-form fixtures took their place in the ambiguity tests, and the old ones are asserted found:false for "Acme Roofing", the request with no form. The earlier note above that "Acme Inc" beside ACME LLC is found:false is superseded. The manifest limitation was reworded.
- **N2, bounded.** `X402_VERIFY_TIMEOUT_MS` (10 s) in `apps/api/src/lib/do/timeout.ts`. `verifyX402PaymentOnly` takes an optional `{ timeoutMs }` and races the facilitator (its client takes no AbortSignal). A timeout returns `{ valid: false }`, so POST /v1/do answers 402 payment_failed and nothing is run or settled. Only /v1/do passes the bound; the x402 gateway's two calls are unchanged.

Fail-before: 18 cobalt tests against b71fbdf7's executor, and 3 N2 tests against b71fbdf7's gateway, timeout and route files. Pass-after: 53 files, 3928 tests, 0 failed.

Not verified, in addition to the list above: the `/x402/:slug` gateway still verifies without a bound. Its 55 s cobalt budget is set after verification too, so the same unbounded-verify wall time applies there.

## Review round three (PASS WITH NITS on f3a1f26f)

Commits 325e65db, the merge 250ec6f6 of origin/main after #1254 landed, and cf906d62. Fail-before: 9 cobalt tests against f3a1f26f's matcher, 2 F5 tests, and #1254's budget test against this branch. Pass-after: 56 files, 3986 tests, 0 failed. Receipt: `archive/receipts/2026-12-22-test-run-cobalt-fourth-review-round-three.json`.

- **F2, F3, F4: one spelling rule.** `nameWords` replaces `formWords`. It now decides the exact match, the legal-form match and the rival check alike, so the three can no longer drift apart. Dots are removed and runs of single letters joined (J.P., J. P. and J P are JP), "&" is read as "and", Company as Co, and a leading The is dropped.
  - Now found (on f3a1f26f these were billed misses at €2.50): "Ford Motor Co" → FORD MOTOR COMPANY, "Bain and Company" → BAIN & COMPANY, INC., "Procter & Gamble Co" → THE PROCTER & GAMBLE COMPANY, "Goldman Sachs and Co" → GOLDMAN SACHS & CO. LLC.
  - Now found:false: "Acme Co" with ACME CO LLC and ACME COMPANY LLC (and with ACME CO plus ACME COMPANY LLC), and "J.P. Morgan Inc" with J P MORGAN INC and JP MORGAN CORP.
  - The `name_match` label is unchanged: `exact` only when the pick is the same text, case and punctuation aside (`looseName`); every other accepted spelling is `legal_form_variant`. No earlier test changed its answer or its label.
  - The manifest limitation says so, and no longer lists Company and The among the words that are part of the name.
- **F5.** `verifyX402PaymentOnly` returns `timedOut: true` when the bound fires. POST /v1/do then answers 402 payment_failed with `retryable: true`, since nothing was consumed; other verify failures keep `retryable: false`.
- **F1.** #1254 merged first. Its `do.x402-budget.test.ts` now expects verify to be called with `("signed-payment", price, undefined, undefined, { timeoutMs: 10_000 })`. The merge was clean; #1254's budget change and this branch's deadline reset sit side by side in `do.ts`.

Next: the relist PR, after this merges and the deploy is verified. The sandbox smoke test from the previous handoff is still the cheapest live check.

## Review round four (FAIL on 9038f2c6)

Fail-before: 28 of 238 tests in the cobalt test file and the new regression file fail against 9038f2c6's matcher; `actionable-errors.test.ts` fails against 9038f2c6's `do.ts`. Pass-after: see the round-four receipt `archive/receipts/2026-12-22-test-run-cobalt-fourth-review-round-four.json`.

- **HIGH, no rival lost.** A row is a rival when any of three readings finds it so: the plain word split (`tokens`, f3a1f26f's `formWords`), `nameWords` (9038f2c6's), and the new `rivalForm`, which drops every "and" and "&", reads every Company as Co, drops a leading The and removes the spaces in the root. Each reading takes the request's form from the request read the same way, so every rival either earlier rule found is still found, by construction. SMITH JONES LLC beside SMITH & JONES LLC, AT T INC beside AT&T INC and the rest of the review's list are ambiguous again.
- **MEDIUM, no match lost.** A row with the same `looseName` as the request is in the exact set again, beside the `nameWords` match, and the legal-form branch accepts the same root read either way (`nameWords` or `tokens`). So "Amazon com Inc", "Example.io LLC", "J.P.Morgan Inc", "Johnson Johnson", "Smith Jones LLC", "Smith & Jones" and "AT&T Inc" find their rows as they did on f3a1f26f.
- **LOW-MEDIUM.** Co is read as Company only as the name's last word before any legal form. "Orange Co Roofing", "CO Roofing Inc" and "Co Op Services" no longer match the Company spellings.
- **LOW.** The apostrophe of a final 's is removed before splitting ("Joe's A C Repair" is "joes ac repair", never "joe sac repair"). "Dr. Pepper Co" / D R PEPPER CO and "Vitamin C D Inc" / VITAMIN CD INC still match; they are the same shape as J.P. / JP, so they are known limitations, named in the manifest.
- **LOW.** A company_name with no letter or digit ("...", "---", "&&&") is refused before any slot or Cobalt call, unbilled.
- **CI.** The verify-timeout `payment_failed` envelope in `do.ts` named its advice through a `details` shorthand, which the source walk in `actionable-errors.test.ts` cannot read. `details:` is now inline.
- **Harness.** `apps/api/src/capabilities/us-company-data-cobalt.match-regression.test.ts` compares the matcher with a frozen copy of it at f3a1f26f (`__fixtures__/cobalt-match-f3a1f26f.ts`) over 139 name/result sets (`__fixtures__/cobalt-name-cases.ts`, seeded from the reviewer's `run.ts`) and 60,000 seeded generated triples. Lost rivals: 0. Names found on f3a1f26f and now not found: 19, each ambiguous (none a plain miss), each listed in `NOW_AMBIGUOUS` with its reason.

Labels unchanged. A row matches by name when it is the same text apart from case and punctuation (`looseName`) or the same words (`nameWords`). It is labelled `exact` only in the first case; every other accepted spelling is `legal_form_variant`. Next: unchanged, the relist PR after this merges and the deploy is verified.

Round-four nit (PASS WITH NITS on a8b56a20): the possessive rule in `nameWords` now also takes ‘ (U+2018), ` (U+0060), ʼ (U+02BC) and ´ (U+00B4) before the s. Before the fix, "Joe‘s A C Repair" and "Joe`s A C Repair" found JOE SAC REPAIR LLC. Receipt: `archive/receipts/2026-12-22-test-run-cobalt-fourth-review-round-four-nit.json`.
