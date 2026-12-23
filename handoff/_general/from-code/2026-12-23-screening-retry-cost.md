Intent: when the screening vendor fails for a moment, pay only for the lookup that failed, not for every lookup in the call again.

**The problem.** Every rail (wallet, x402, bundle) reran the whole tool after a transient failure (`executeWithTransientRetry` in `apps/api/src/lib/retry.ts`). For a tool that makes several charged lookups, that bought the answers already in hand a second time: with one HTTP 503, officer-pep-screen used nine charged lookups for five officers, and sanctions-check three instead of two for a name that could be a person or a company.

**What changed.** A new helper in the same file, `lookUpAllWithRetry`, runs a tool's lookups in parallel and repeats only a failed one, with the same limit as before (one repeat, same wait, same list of transient failures). It returns every answer or throws; it never returns a partial list. The error it throws is remembered as "already retried inside", and `executeWithTransientRetry` then does not rerun the tool. All three rails go through that function, so none of them needed a change. The error itself is unchanged. Only officer-pep-screen and sanctions-check use the helper.

**What stayed the same.** Lookup parameters, matching, thresholds and output. Timeouts are still not retried. A lookup that fails after its repeat still fails the sale without a charge. pep-check and adverse-media-check already stay at one charged lookup and were not touched.

**Two small differences.** If one officer's lookup fails for a moment and another's times out, the call now fails; before, a rerun could rescue it. `compose.ts` (invoice counterparty) and the web3 assurance evaluator call sanctions-check without a rail retry of their own, so they now get one repeat of a failed lookup where they had none.

**Why sanctions-check keeps two lookups.** The vendor has one endpoint that covers people and companies together, which would halve the cost of an unclear name. It is not used: its documentation does not promise the company-name handling (legal-form variants) that the company endpoint has, and losing a company hit is worse than ten cents.

**Assumptions.**
- €0.10 per lookup is the vendor's public first-tier price after 100 included lookups a month, read 2026-12-23 on dilisense.com. Which plan applies to us was not checked.
- Only HTTP 200 answers are charged, as the vendor's error documentation says. A connection that drops after the vendor answered may still be charged, so a dropped connection can cost one extra lookup.
- At that price officer-pep-screen costs at most €0.50 per sale (five lookups) and sanctions-check €0.20 (two).

**Tests.** `screening-retry-cost.test.ts` runs the real tools inside the rail retry; `screening-retry-cost.pglite.test.ts` sells them through the real wallet, x402 and bundle routes on the real schema. Fail-before, with the old source: `archive/receipts/2026-12-23-test-run-screening-retry-cost-fail-before.json`. Pass-after: `archive/receipts/2026-12-23-test-run-screening-retry-cost-pass-after.json`.

**Next.** The officer-pep-screen price change (`claude/officer-pep-price`) relies on the five-lookup maximum, so it lands after this and after #1304.
