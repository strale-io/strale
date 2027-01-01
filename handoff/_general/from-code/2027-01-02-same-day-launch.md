Intent: put new tools on sale the same day (DEC-20270102-B), without letting any tool that was taken off on purpose come back.

# Same-day launch of new tools

Branch `claude/same-day-launch`, from `origin/main` at beba5f12. Status: decision recorded, code not written yet.

## Petter's words (2027-01-02, about 00:03 Stockholm time)

"yes", to "Should I switch to same-day launches and put the new notice text on the Privacy page?" The rule as shown:

- "A new tool goes on sale the same day, after passing every test three times in a row and one real customer call."
- "We keep testing it, and it's hidden automatically if it fails twice in a row."
- Also told: the 15 waiting tools could go on sale as they pass, once this is built and reviewed; customers don't pay for failed calls, but could pay for a wrong answer our tests missed.

Build exactly that, no looser and no stricter. The Privacy page text is another branch's work.

## The rule to build

1. On sale: every scheduled test has passes as its latest three results, and one real call through the customer's path succeeded, all on the current version of code, manifest and price.
2. Speed: three rounds within hours, spaced (not three in a minute), inside supplier allowances and the test cost rules. A batch of 15 must not be held up; keep a brake against a runaway.
3. After launch: the same test failing twice in a row takes the tool off (API, x402, search), logged and alerted once. It returns when it meets rule 1 again. A stop in our own test machinery is not a failure. Tools on sale before the rule are not affected.
4. Website shows and drops tools by itself, with credentials already in our infrastructure.
5. Kept: manualReviewClasses, source-terms hold, the lower openFDA test quota (three passes each, within quota), startup blocks that list tools (0191, 0212, 0213), new-tools:check, title entry, personal-data labels.

## The 15 waiting tools

eu-business-electricity-price, eu-hotel-occupancy, eu-hourly-labour-cost, eu-regional-unemployment-rate, website-popularity, official-economic-indicators, security-identifier-lookup, us-bank-check, uk-planning-constraints-check, us-medical-device-check, broken-link-check, uk-tender-search, hong-kong-company-data, us-drug-label-lookup, fda-safety-search.

About 21 hidden tools are evaluated each day. The others must be listed in the PR, and must not come back if they were taken off, paused or held.

## Design (a proposal from reading the code; nothing is tested)

- Today's gate: `apps/api/src/lib/capability-promotion.ts` (pure) and `apps/api/src/jobs/capability-promotion.ts` (SQL, conditional update, advisory lock, event in the same transaction). Keep the hard filters there: deactivation_reason, latest listing event, marketplace_eligible, source terms, lifecycle, breaker, manualReviewClasses. Blocks 0191 and 0212 import the config and the SQL, so leave their behaviour intact; old blocks are never edited.
- Biggest risk: listing events are deleted after about 30 days, so an old takedown can look like "never listed". Use a positive condition (the state onboarding leaves, or this rule's own takedown as the latest listing event), not the absence of an event.
- Mark a launch under this rule in its promotion event, so the two-failures takedown touches only those tools and only its own takedown is reversed by itself.
- Version: `capabilities.updated_at` is rewritten by every test run, so it cannot be used. Idea: a fingerprint of the executor file, the manifest and the price, with its first-seen time in a health event. Changes in shared code would not show.
- Count neither as pass nor failure: rows caused by our own budget, a refused or unclassified invocation, a missing executor or a stale fixture.
- Cadence: `minRetestIntervalHours()` in `jobs/test-scheduler.ts` and the same expression twice in SQL. Waiting `free_quota` tools have a 24 h or 72 h floor today, so they need a shorter spacing (about an hour) inside the 5% test budget, and the normal one after launch.
- Real call: `/v1/do` refuses hidden tools in `matchCapability`. Not decided: an in-process run of the same execution code under the internal system account, or the guarded executor. `lib/paid-tool-check.ts` already makes a capped, recorded check for hidden prepaid tools, but only from the GitHub workflow.
- Website: `web-daily-rebuild.yml` uses the GitHub secret `CF_PAGES_DEPLOY_HOOK`. Not yet checked whether the server holds anything equivalent. Fallback: a frequent GitHub schedule that compares the live catalogue with the site and calls the hook only on a difference.
- No schema change planned. Next free startup block is 0228/M167 if one is needed.

## Resume

- Done: reading of the promotion, scheduler, test-runner and paid-check code; decision entry; this note.
- Left: code, tests (each rule proven by removing it), living texts (`grep -rn "green week"`, run-onboarding.md, CAPABILITIES_AND_QUALITY, standing approval, REVIEW.md, both skill copies), checks, draft PR.
- Limits from the task: no charged calls to api.strale.io, no workflow dispatches, no production changes, no merge. Before `npm ci`, `free -m` must show 3 GB available; delete node_modules when done.
- Next command: `sed -n 560,960p apps/api/src/lib/do/dispatch.ts` (how a paid call runs, to settle the real call).
