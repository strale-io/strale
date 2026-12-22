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
    - A name matches the title exactly. Failing that, it matches when only the spelling of the same legal form differs, after dropping one final legal-form word (narrowed by the second and third reviews; see below). It does not use `normalizeCompanyName`, which also drops Holdings, Group, Company, Co and The.
    - When the matching rows carry more than one distinct sosId (two registrations with the same name), the answer is found:false with those rows first in `alternatives`.
    - An id matches the `sosId`, ignoring punctuation and leading zeros.
    - The first row is never taken as a fallback.
  - Input types: `company_id`, `company_name` and `state` must be a string (or a number). An object or array is refused before a slot; before, it was sent as "[object Object]".
  - These documented fields are now read: `filingDate`/`normalizedFilingDate`, `physicalAddress*` (falling back to `mailingAddress*`), `agentName`, `url`, `normalizedStatus`, `inactiveDate`, `lastVerifiedAt`, `documents` and `officers`. `verificationId` goes into provenance.
  - An Incomplete search is polled with its retryId while the call's time budget lasts. Polls are 15 s apart, per Cobalt's guidance; the last poll comes sooner if that is what fits the budget. Polling never sends a second search and never takes a second slot.
  - Time budget (review finding 3):
    - The call uses all of its remaining budget, up to 55 s (90 s before the second review), instead of a fixed 30 s.
    - Before a slot is taken, it refuses, unbilled and as the caller's fault, when less than 40 s remain (25 s until the third review). Cobalt holds a search open for about 20 s before answering Incomplete; 40 s is that plus one 15 s poll interval, the poll's own request and margin. With less, the search could be billed and never collected.
    - The outer limits as found:
      - POST /v1/do sync runs the executor outside the wallet transaction under `executeWithHardTimeout(timeout_seconds)`. The default is 30 s and the maximum 60; `routes/do.ts` sets the cost deadline.
      - The 15 s `idle_in_transaction` wall in `execution-routing.ts` only covers the reservation transaction now.
      - The async path inherits the request's cost deadline and has a 300 s hard timeout.
      - x402 sets no call deadline; its payment authorization window is 300 s (maxTimeoutSeconds). So x402 gets 55 s here (see the second review fixes).
    - The tool stays sync. Routing it async (avg_latency_ms over 10 s) would take it off x402 (`capability-promotion.ts` `runsAsync`), and x402 has no async path. The manifest's avg_latency_ms of 3000 is only a create-time seed (`capability-field-authority.ts`); the routing value is the DB's, so I did not change it.
    - Result (after the second review): a search that finishes within about 55 s completes and bills on every rail. On /v1/do this tool's default `timeout_seconds` is 60, so MCP callers, which send none, get the full budget.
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
| Call budget under 40 s (POST /v1/do timeout_seconds; 1 s tolerance) | caller refusal, before the slot | no | none taken |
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

## Second review fixes (third commit on this branch)

The second independent review, of 683976c2, failed on B0 and asked for A, B and C. Evidence for all four, fail-before against d4fa2a93 (683976c2 rebased) and pass-after: `archive/receipts/2026-12-22-test-run-cobalt-second-review.json`.

- **B0, rebase.** The branch is rebased (not merged) onto main at c07c509c, which includes #1250 and the pause #1251. The pause's "Currently unavailable." description and its DEACTIVATED entry come from main and are untouched. #1250 also removed two body-reader entries, so the ratchet total is 210; the upstream-catch baseline needed no change, and its guard passes.
- **A, legal-form words.** At most ONE final legal-form word is dropped from each name (LLC, Inc, Incorporated, Corp, Corporation, Ltd, Limited, LLP, LLLP, PLLC). PA, PC, LP and PLC are never dropped, because they are also ordinary name words. They still match their dotted spellings, since dots are removed first.
  - Not found now: "Acme PC" against "ACME LLC", "Acme PA Inc" (state PA) against "ACME INC", "Acme LP LLC" against "ACME LLC", and "Acme Roofing LLC" against "ACME ROOFING, L.P.".
  - Still found: "Acme Roofing Inc" against "ACME ROOFING LLC", "L.L.C." spellings, and "Acme Roofing LP" against "ACME ROOFING, L.P.".
  - Nit taken: rows are matched on `title` only; `searchResultTitle` and `businessName` are display text for `alternatives`.
- **B, MCP callers get 60 s.** `packages/mcp-server/src/tools.ts` posts /v1/do without `timeout_seconds`, and so does every MCP entry point: hosted `/mcp` and the connector run the same package's tools, which POST to `/v1/do` over HTTP. The fix is server-side, with no package publish.
  - The new `apps/api/src/lib/do/timeout.ts` gives a tool its own default when the caller sends none: us-company-data-cobalt gets 60, every other tool keeps 30, and the result is clamped to 5–60.
  - `routes/do.ts` applies it from `capability_slug` at parse time, and again once a task-routed call has resolved its capability.
  - An explicit value always wins.
  - The `openapi.ts` description and `docs/api-quickstart.md` now say the default is 30 unless a tool needs longer. That narrows the docs rather than making a new claim.
  - Not changed: `POST /v1/do/batch` keeps its 30 s per-item default. A Cobalt item there gets 30 s; the 25 s floor still keeps it from losing a slot to a too-short first request.
  - Tests in `apps/api/src/routes/do.core.test.ts`:
    - "per-tool default": 60 for Cobalt by slug and when task-routed;
    - 30 for other tools;
    - explicit 20, 300 (clamped to 60) and 45 respected.
- **C, x402 budget.** The Cobalt budget is capped at 55 s, below the 60 s at which common clients give up. The x402 gateway settles after the executor returns even when the client has left, so a 90 s budget widened that window.
  - Skipping settlement when `c.req.raw.signal.aborted` was NOT done. It changes the payment-claim and replay handling (`beginX402Execution`, `releaseClaim` and the payment-hash replay) for every x402 tool. Whether the Node adapter aborts that signal on disconnect is also unverified. It needs its own change with route tests.
- **Nit, fetch that never left.** On the first request, a TypeError with no `cause` releases the slot and is not retryable. undici puts every network failure on `cause`, so a TypeError without one is fetch refusing to build the request, as with a bad header value.
- The error text and the manifest limitation no longer tell callers to send 60. They say this tool waits up to 55 s, that its default is 60, and that a smaller value shortens the wait.

## Third review fixes (fourth commit on this branch)

The third independent review, of ef584d7e, failed on one blocker and asked for five more fixes. Evidence, fail-before against the ef584d7e source and pass-after: `archive/receipts/2026-12-22-test-run-cobalt-third-review.json`.

- **1, BLOCKER: the apps/web build.** `apps/web/src/content/docs-facts.ts` read `DEFAULT_TIMEOUT_SECONDS` and `MAX_TIMEOUT_SECONDS` out of `routes/do.ts` at build time. They moved to `lib/do/timeout.ts` as `DO_DEFAULT_TIMEOUT_SECONDS` and `DO_MAX_TIMEOUT_SECONDS`, so the import threw.
  - It now reads them from `lib/do/timeout.ts`, together with the new `COBALT_DEFAULT_TIMEOUT_SECONDS` (60) and `COBALT_MIN_TIMEOUT_SECONDS` (40).
  - The docs page's `timeout_seconds` row now reads: "Default 30, unless a tool needs longer (`us-company-data-cobalt` defaults to 60 and refuses, unbilled, a budget under 40); maximum 60. A value you send always wins over the default."
  - The CI web job's steps pass in this worktree: `npm ci`, `npm test`, `npm run check`, `npm run build:preview-data` and `npm run test:built`. The Playwright browser steps were not run.
  - A search found no other reader of these names. `code-facts.ts` reads `MAX_PRICE_CAP_CENTS` from `do.ts`, which is still there.
- **2, legal forms.** A legal form is now matched within its family: {Inc, Incorporated, Corp, Corporation}, {LLC, L.L.C.}, {Ltd, Limited}, {LLP}, {LLLP} and {PLLC}.
  - A name sent without a form matches any single form. A different family is a different company, so the call answers found false with the row in `alternatives`. Examples: "Acme LLP" against "ACME LLC", "Acme Inc" against "ACME LLC", and "Acme Roofing Inc." against "ACME ROOFING LLC". The last one was still found after the second review; that is superseded.
  - A request with a form does not match a row with none.
  - A pick, exact or close, is ambiguous (found false, both listed) when a row in Cobalt's `alternativeResults` or `possibleAlternatives` has the same root name and a different sosId, or none.
  - The new output field `name_match` is `exact` or `legal_form_variant`, and null for a company_id lookup. The manifest declares it in `output_schema` and in `output_field_reliability` (common), and the limitation was rewritten.
- **3, minimum budget 40 s.** `cobaltTiming.minBudgetMs` is now 40 s, defined as `COBALT_MIN_TIMEOUT_SECONDS` in `lib/do/timeout.ts`. It covers Cobalt's ~20 s first hold, one 15 s poll interval, 3 s for that poll's request and 2 s of margin; the comment at `cobaltTiming` spells out the sum.
  - The refusal text, the manifest limitation, `openapi.ts`, `docs/api-quickstart.md` and the apps/web docs state the minimum.
  - `POST /v1/do/batch` keeps its 30 s per-item default. A Cobalt item there is now refused unless the batch sends `timeout_seconds` of 40 or more; the refusal is unbilled, before the slot. The fix text says so.
- **4, one deadline per x402 call.** The x402 gateway now calls `setCostDeadline(x402CallBudgetMs(cap.slug))` once, before `executeWithTransientRetry`. Only `us-company-data-cobalt` is listed, at 55 s.
  - A retry gets only what the first attempt left. A 429 after 20 s leaves 35 s, under the floor, so the retry is refused unbilled with its slot given back. A 429 after 2 s leaves the retry 53 s.
  - Other x402 tools still get no deadline. Solution steps set none either; no solution uses this tool, per the repository's manifests (the solutions table was not read).
- **5, the floor has a 1 s tolerance.** `timeout_seconds` equal to the minimum is no longer refused because a few ms passed between the route and the executor.
  - The message now says how long the call had left ("…and this call had N seconds left"), which is accurate for batch items and for retries where the caller sent no timeout.
  - The fix names the 40–60 range and the batch's per-item rule.
- **6, openapi wording.** The budget now applies to "synchronous paid calls". The description says how it works on each rail:
  - on a wallet call, expiry is the 503 `timeout_exceeded` with no charge;
  - on an x402-paid call through `/v1/do`, it bounds the tool's own waits (Anthropic SDK calls, the Cobalt lookup) but is not enforced as a 503. The x402 path in `executeFreeTier` has no `executeWithHardTimeout`.
  - It names Cobalt's 40 s minimum. The quickstart says the same.

## Not verified

- What production Cobalt actually sends. The help pages say HTTP 200 with the code in the body for Incomplete and Retry Id invalid; I could not re-find that sentence in my saved copies of the docs and took it from the review's citation. Real HTTP codes are handled too. No production answer was observed.
- Cobalt's billing when an Incomplete search later ends Failed. The slot is released then, following the "You have not been charged" text, but Cobalt bills an Incomplete whether or not it is collected. Check the Cobalt dashboard against the cap counter after the first real Incomplete.
- How `sosId` formats differ between states. The loose id match strips punctuation and leading zeros, which may be too loose or too strict for some states.
- A caller with a very short `timeout_seconds` gets a short first request. A timeout there keeps the slot, unbilled to the caller.
- The first request now waits up to 30 s, within the budget; Cobalt sends its 202 after about 20 s. Neither was measured in production.
- Whether 40 s is the right floor (25 s until the third review). It comes from Cobalt's documented ~20 s hold and 15–30 s poll spacing, not from measured latencies.
- The ambiguity rule for Cobalt's alternatives compares root names only, as the third review asked. Rows in `results` are compared by legal-form family instead. So "Acme Inc", with ACME INC and ACME LLC both in `results`, finds ACME INC; with ACME LLC only in `alternativeResults`, it answers found false. This asymmetry is deliberate but untested against real Cobalt answers.
- A request that names a form does not match a row with no form ("Acme LLC" against "ACME"). That is safe, but it may turn some genuine matches into charged no-matches.
- A real /v1/do or x402 run end to end. The per-tool default is tested through the real `/v1/do` route with mocked matching and executor (`do.core.test.ts`). The executor's budget is tested with a scoped deadline and a fake clock. The x402 limits were read from code, not exercised.
- Whether 55 s actually beats the timeouts of the agents that call x402. 60 s is a common default, not a measured one, and settlement adds a few seconds after the executor returns.
- Relisting is still open. Reinstate only after this PR is reviewed and merged and the deploy is verified. A sandbox smoke test with `test=complete|incomplete|failed|retryIdInvalid|badRequest`, which Cobalt does not bill, is the cheapest live check before the first paid call.
