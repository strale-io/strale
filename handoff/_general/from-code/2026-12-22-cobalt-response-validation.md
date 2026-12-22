Intent: repair how `us-company-data-cobalt` reads Cobalt's answers and bills them, under Petter's approval in Dot on 22 December at 16:43 CET ("Yes, pause Cobalt and fix it"). The sales pause itself is a separate PR on branch `claude/pause-cobalt`. This branch does not relist anything.

Branch: `claude/cobalt-response-validation`, cut from origin/main at 39dbb823. Pushed, no PR opened. All testing was offline: no call reached Cobalt or any paid API, and no secret or production database was read. The Cobalt documentation (the public Postman collection, the response guide and the sandbox page) was read without a key.

## What changed

- `apps/api/src/capabilities/us-company-data-cobalt.ts` was rewritten.
  - `classifyCobaltResponse` reads the body's `status` and `statusCode` as well as the HTTP code, the body's code first. Cobalt's help pages, as the review quoted them, say an Incomplete answer is HTTP 200 with statusCode 202 in the body, and "Retry Id invalid" is HTTP 200 with statusCode 400. The sandbox answers every scenario that way. The API gateway's own 403 and 429 refusals carry no body code, so their HTTP code is read.
  - The input is checked before a slot is taken:
    - `state` must be one of the 50 states, DC or PR.
    - A name needs at least 3 characters, Cobalt's own minimum.
    - An id needs at least 2 characters.
    - A South Carolina search by id is refused, because Cobalt does not offer it.
  - An id lookup now sends `sosId`, not `searchQuery`.
  - A match must be exact (as changed after the review):
    - A name matches the title exactly. Failing that, it matches after dropping legal-form words only (LLC, Inc, Corp, Ltd, LP, LLP, LLLP, PLLC, PC, PA, PLC and their dotted spellings). It does not use `normalizeCompanyName`, which also drops Holdings, Group, Company, Co and The.
    - When the matching rows carry more than one distinct sosId (two registrations with the same name), the answer is found:false with those rows first in `alternatives`.
    - An id matches the `sosId`, ignoring punctuation and leading zeros.
    - The first row is never taken as a fallback.
  - Input types: `company_id`, `company_name` and `state` must be a string (or a number). An object or array is refused before a slot; before, it was sent as "[object Object]".
  - These documented fields are now read: `filingDate`/`normalizedFilingDate`, `physicalAddress*` (falling back to `mailingAddress*`), `agentName`, `url`, `normalizedStatus`, `inactiveDate`, `lastVerifiedAt`, `documents` and `officers`. `verificationId` goes into provenance.
  - An Incomplete search is polled with its retryId while the call's time budget lasts. Polls are 15 s apart, per Cobalt's guidance; the last poll comes sooner if that is what fits the budget. Polling never sends a second search and never takes a second slot.
  - Time budget (review finding 3):
    - The call uses all of its remaining budget, up to 90 s, instead of a fixed 30 s.
    - Before a slot is taken, it refuses, unbilled and as the caller's fault, when less than 25 s remain. Cobalt holds a search open for about 20 s before answering Incomplete; 25 s is that plus network and margin. With less, the first request could time out after Cobalt billed it.
    - The outer limits as found:
      - POST /v1/do sync runs the executor outside the wallet transaction under `executeWithHardTimeout(timeout_seconds)`. The default is 30 s and the maximum 60; `routes/do.ts` sets the cost deadline.
      - The 15 s `idle_in_transaction` wall in `execution-routing.ts` only covers the reservation transaction now.
      - The async path inherits the request's cost deadline and has a 300 s hard timeout.
      - x402 sets no call deadline; its payment authorization window is 300 s (maxTimeoutSeconds). So x402 gets 90 s here.
    - The tool stays sync. Routing it async (avg_latency_ms over 10 s) would take it off x402 (`capability-promotion.ts` `runsAsync`), and x402 has no async path. The manifest's avg_latency_ms of 3000 is only a create-time seed (`capability-field-authority.ts`); the routing value is the DB's, so I did not change it.
    - Result: on x402, a normal 20–60 s search completes and bills. On /v1/do it completes when the caller sends timeout_seconds 60. With the 30 s default, a search that answers within about 20 s completes, but one that needs polls past 30 s throws unbilled with the slot kept. The error text and the manifest tell callers to send 60.
    - Raising /v1/do's default per capability would change the public API contract in `openapi.ts`. I left that for a decision.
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
| Complete with only non-exact rows (Holdings, Group, Company or The do not match away) | found:false with `alternatives` | yes | kept |
| Complete with two exact-name rows with different sosIds | found:false, both rows first in `alternatives` | yes | kept |
| Call budget under 25 s (POST /v1/do timeout_seconds) | caller refusal, before the slot | no | none taken |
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

## Review fixes (second commit on this branch)

The independent review of dfb03e72 failed on:
1. a "close" match that let Holdings, Group, Company or The match away (blocker);
2. silently picking the first of two same-name registrations;
3. the 30 s budget cap, and short caller budgets draining slots;
4. fixture HTTP codes, non-string input, and the receipt's commit.

All are fixed above. Fail-before (against dfb03e72) and pass-after evidence for findings 1–3 is in `archive/receipts/2026-12-22-test-run-cobalt-review-fixes.json`. The first receipt is left as written (receipts are write-once); its `produced_by.commit` is the base sha 39dbb823 rather than the fix commit.

## Not verified

- What production Cobalt actually sends. The help pages say HTTP 200 with the code in the body for Incomplete and Retry Id invalid; I could not re-find that sentence in my saved copies of the docs and took it from the review's citation. Real HTTP codes are handled too. No production answer was observed.
- Cobalt's billing when an Incomplete search later ends Failed. The slot is released then, following the "You have not been charged" text, but Cobalt bills an Incomplete whether or not it is collected. Check the Cobalt dashboard against the cap counter after the first real Incomplete.
- How `sosId` formats differ between states. The loose id match strips punctuation and leading zeros, which may be too loose or too strict for some states.
- A caller with a very short `timeout_seconds` gets a short first request. A timeout there keeps the slot, unbilled to the caller.
- The first request now waits up to 30 s, within the budget; Cobalt sends its 202 after about 20 s. Neither was measured in production.
- Whether 25 s is the right floor. It comes from Cobalt's documented ~20 s, not from measured latencies.
- A real /v1/do or x402 run end to end. The budget behaviour is tested at the executor with a scoped deadline and a fake clock; the route and x402 limits were read from code, not exercised.
- Relisting is still open. Reinstate only after this PR is reviewed and merged and the deploy is verified. A sandbox smoke test with `test=complete|incomplete|failed|retryIdInvalid|badRequest`, which Cobalt does not bill, is the cheapest live check before the first paid call.
