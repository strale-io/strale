Intent: repair how `us-company-data-cobalt` reads Cobalt's answers and bills them, under Petter's approval in Dot on 22 December at 16:43 CET ("Yes, pause Cobalt and fix it"). The sales pause itself is a separate PR on branch `claude/pause-cobalt`. This branch does not relist anything.

Branch: `claude/cobalt-response-validation`, cut from origin/main at 39dbb823. Pushed, no PR opened. All testing was offline: no call reached Cobalt or any paid API, and no secret or production database was read. The Cobalt documentation (the public Postman collection, the response guide and the sandbox page) was read without a key.

## What changed

- `apps/api/src/capabilities/us-company-data-cobalt.ts` was rewritten.
  - `classifyCobaltResponse` reads the body's `status` and `statusCode` as well as the HTTP code. Cobalt's sandbox always answers HTTP 200 and puts the real code in the body, and the docs do not say whether production does the same.
  - The input is checked before a slot is taken:
    - `state` must be one of the 50 states, DC or PR.
    - A name needs at least 3 characters, Cobalt's own minimum.
    - An id needs at least 2 characters.
    - A South Carolina search by id is refused, because Cobalt does not offer it.
  - An id lookup now sends `sosId`, not `searchQuery`.
  - A match must be exact:
    - A name matches the title exactly, or after dropping legal-form words, and only when exactly one row matches that way.
    - An id matches the `sosId`, ignoring punctuation and leading zeros.
    - The first row is never taken as a fallback.
  - These documented fields are now read: `filingDate`/`normalizedFilingDate`, `physicalAddress*` (falling back to `mailingAddress*`), `agentName`, `url`, `normalizedStatus`, `inactiveDate`, `lastVerifiedAt`, `documents` and `officers`. `verificationId` goes into provenance.
  - An Incomplete search is polled with its retryId while the call's time budget lasts. Polling never sends a second search and never takes a second slot.
  - After a request that may have reached Cobalt, every throw is `retryable: false`, so `lib/retry.ts` cannot spend a second slot on one call.
- `apps/api/src/capabilities/__fixtures__/cobalt-responses.ts` (new) holds one offline fixture for each documented shape, plus the sandbox's HTTP-200 variants.
- `apps/api/src/capabilities/us-company-data-cobalt.test.ts` has a table test that checks, for every fixture:
  - whether the call answers found or not found, or throws;
  - whether the caller is billed;
  - whether the monthly-cap slot is kept or released;
  - the fault and whether the rail may retry.

  It also covers polling, and checks under `executeWithTransientRetry` that one call takes one slot.
- `capability-answers-a2.test.ts`: its Cobalt block now uses the documented shapes.
- The ratchet baselines went down:
  - the body reader: the cobalt entry was removed and the total went from 214 to 212;
  - the upstream catch guard: the cobalt entry was removed.
- `manifests/us-company-data-cobalt.yaml` (`description` not touched):
  - Added to the output schema and reliability: `normalized_status`, `inactive_date`, `last_verified_at` and `alternatives`.
  - New limitation: an exact match is required, and a no-match answer is charged.
  - "State is required" now names DC, PR and the South Carolina rule.
  - "Live state portal lookups" now says that waits happen within the timeout and that stored data makes the call fail.

## What each Cobalt answer does now

The caller is billed only for a live answer: either found, or not found.

| Cobalt answer | Result | Caller billed | Monthly slot |
|---|---|---|---|
| Complete with an exact match | found:true | yes | kept |
| Complete with only non-exact or ambiguous rows | found:false with `alternatives` | yes | kept |
| "No result found with exact name…" with `alternativeResults` (empty or not) | found:false with `alternatives` | yes | kept |
| Incomplete / 202 with a retryId, still running when the budget ends | throw | no | kept (Cobalt bills it) |
| Incomplete, then completes on a poll | as Complete | yes | one slot |
| Failed / 500, including maintenance and a Failed body carrying stored "other businesses" | throw | no | released |
| Live search failed, recent stored results | throw | no | kept (Cobalt charges it) |
| Maintenance with recent stored results; "No business found in database" | throw | no | released |
| 400, short query | caller refusal | no | released |
| 400, other | throw | no | released |
| Retry Id invalid | throw | no | released if first request, kept if a poll |
| 404, state not available | throw | no | released |
| 429 usage cap or trial limit | throw, not retried | no | released |
| 429 "Too Many Requests" throttle | throw, retried once | no | released |
| 401 / 403 | throw | no | released |
| Gateway 5xx with no Cobalt body, timeout, network error after sending | throw, not retried | no | kept |
| Connection never made (ECONNREFUSED/ENOTFOUND/EAI_AGAIN) | throw, retried | no | released |
| Malformed JSON, empty `results` with no message, any other unrecognised 2xx | throw | no | kept |

Two deliberate departures from the brief:

1. An unrecognised 2xx or malformed body **keeps** the slot instead of releasing it. Cobalt may have billed it, and releasing would let the hard monthly cap be overspent.
2. A stored-data answer is thrown rather than marked as stored, so the manifest limitation ("fail (not charged) rather than answer from a cache") stays true.

## Evidence

- Fail-before and pass-after receipt: `archive/receipts/2026-12-22-test-run-cobalt-response-validation.json`.
  - Against the origin/main executor, the no-match, Incomplete and sandbox-Incomplete fixtures and the alternatives test all fail. The old code answered found:true on the no-match body, and gave a billed answer on the 202.
  - The same tests pass against this branch, and so does the full file.
- These test files were run explicitly and pass:
  - us-company-data-cobalt, capability-answers-a2, upstream-failure-replay, upstream-failure-replay-unrecorded, offline-contract;
  - body-reader-ratchet, startup-migrations, startup-migration-0170, platform-facts, free-upstreams, paid-vendor-suite-cost, paid-call-guard;
  - actionable-errors-round2 and the manifest-wide suites: manifest-completeness, capability-manifest, capability-output-contracts, data-access-manifests and limitations-sync, among others.
- These checks pass: `npm run claims:check`, `env:check`, `models:check`, `migrations:check`, `receipts:check`, `vendor-terms:check`, `vendors:check`, `docs:check`, `check-upstream-catches.mjs`, `check-no-bare-catch.mjs`, and `npx tsc --noEmit -p .` in `apps/api`.

## Not verified

- Whether production Cobalt sends real HTTP codes (202/404/429/500) or HTTP 200 with the code in the body. Both are handled, but no production answer was observed.
- Cobalt's billing when an Incomplete search later ends Failed. The slot is released then, following the "You have not been charged" text, but Cobalt bills an Incomplete whether or not it is collected. Check the Cobalt dashboard against the cap counter after the first real Incomplete.
- How `sosId` formats differ between states. The loose id match strips punctuation and leading zeros, which may be too loose or too strict for some states.
- A caller with a very short `timeout_seconds` gets a short first request. A timeout there keeps the slot, unbilled to the caller.
- The exact production effect of the 25-second first-request wait was not measured. Cobalt sends its 202 after about 20 seconds.
- Relisting is still open. Reinstate only after this PR is reviewed and merged and the deploy is verified. A sandbox smoke test with `test=complete|incomplete|failed|retryIdInvalid|badRequest`, which Cobalt does not bill, is the cheapest live check before the first paid call.
