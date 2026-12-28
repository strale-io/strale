Intent: when the screening vendor fails for a moment, pay only for the lookup that failed, not for every lookup in the call again.

**The problem.** Every rail (wallet, x402, bundle) reran the whole tool after a transient failure (`executeWithTransientRetry` in `apps/api/src/lib/retry.ts`). For a tool that makes several charged lookups, that bought the answers already in hand a second time: with one HTTP 503, officer-pep-screen used nine charged lookups for five officers, and sanctions-check three instead of two for a name that could be a person or a company.

**What changed.** A new helper in the same file, `lookUpAllWithRetry`, runs a tool's lookups in parallel and repeats only a failed one, with the same limit as before (one repeat, same wait, same list of transient failures). It returns every answer or throws; it never returns a partial list. The error it throws is remembered as "already retried inside", and `executeWithTransientRetry` then does not rerun the tool. All three rails go through that function, so none of them needed a change. The error itself is unchanged. Only officer-pep-screen and sanctions-check use the helper.

**What stayed the same.** Lookup parameters, matching, thresholds and output. Timeouts are still not retried. A lookup that fails after its repeat still fails the sale without a charge. pep-check and adverse-media-check already stay at one charged lookup and were not touched.

**Behaviour differences.** A call now fails, unbilled, when one of its lookups fails for a moment and another fails in any way that is not retried: a time-out, a 403, a 400 or an unreadable body. Before, a rerun of the whole tool could rescue it. This applies to officer-pep-screen and sanctions-check. `compose.ts` (invoice counterparty) and the web3 assurance evaluator call sanctions-check without a rail retry of their own, so they now get one repeat of a failed lookup where they had none.

**Why sanctions-check keeps two lookups.** The vendor has one endpoint that covers people and companies together, which would need one lookup instead of two for an unclear name. It is not used: its documentation does not promise the company-name handling (legal-form variants) that the company endpoint has, and losing a company hit is worse than one extra lookup.

**Assumptions.**
- Only HTTP 200 answers are charged, as the vendor's public error documentation says (read 2026-12-23). A connection that drops after the vendor answered may still be charged, so a dropped connection can cost one extra lookup.
- So one call makes at most five charged lookups in officer-pep-screen and two in sanctions-check.

**Tests.** `screening-retry-cost.test.ts` runs the real tools inside the rail retry; `screening-retry-cost.pglite.test.ts` sells them through the real wallet, x402 and bundle routes on the real schema. Fail-before, with the old source: `archive/receipts/2026-12-23-test-run-screening-retry-cost-fail-before.json`. Pass-after: `archive/receipts/2026-12-23-test-run-screening-retry-cost-pass-after.json`.

**Follow-ups.**
- The web3-assurance `reverse-call` cuts each check at 600 ms, before the new repeat can start, so it gains nothing from it. It is off unless `WEB3_ASSURANCE_ENABLED=true`.
- The officer-pep-screen price change (`claude/officer-pep-price`) relies on the five-lookup maximum, so it lands after this and after #1304.
