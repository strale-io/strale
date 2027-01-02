Intent: put new tools on sale the same day (DEC-20270102-B), without letting any tool that was taken off on purpose come back.

# Same-day launch of new tools

Branch `claude/same-day-launch`, from `origin/main` at beba5f12. Status: built and tested here, in a draft pull request; not reviewed, not merged.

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

## How it is built

- **Rule:** `apps/api/src/lib/same-day-launch.ts` (no database). **Job:** `apps/api/src/jobs/same-day-launch.ts`, every 15 minutes, armed by the existing `CAPABILITY_PROMOTION_ENFORCE=true`.
- **Which tools:** the 15 above, and tools created from midnight Stockholm time on 2 January 2027. Hidden, and either never listed and still `validating` or `probation`, or taken off by this same rule. A positive list on purpose: listing events are deleted after 180 days, so "no record of a takedown" proves nothing. Every other hidden tool keeps the older daily job, unchanged.
- **Spacing:** passes less than 30 minutes apart count as one. Tests of a waiting tool run about once an hour; one on a free daily quota at most four times in 24 hours per test. A failed real call is tried again after an hour, at most four a day. At most 20 launches in 24 hours.
- **Real call:** `apps/api/src/lib/launch-call.ts` runs the code an account's call runs, as `system@strale.internal`, price 0, input the first known answer. It leaves out the wallet.
- **Version:** `apps/api/src/lib/tool-version.ts`, a fingerprint of the tool's code, manifest and price. A change in shared code under `lib/` or in an npm package does not show.
- **Taken off:** only tools this rule put on sale. Event `taken_off_failed_tests`, one alert per takedown.
- **Website:** `.github/workflows/web-catalogue-refresh.yml` compares the live list with the site every hour and uses the existing `CF_PAGES_DEPLOY_HOOK` only when they differ.
- No schema change, no startup block, no new setting.

## Worth knowing

- Startup blocks 0191 and 0212 still run and can list us-medical-device-check, us-drug-label-lookup and fda-safety-search after their own green week, without a real call. The new rule is faster, so this matters only if it holds one of them for days. A tool listed by a block is not under the two-failures rule.
- Tools with cost class `paid_prepaid` have no scheduled tests, so they never launch this way.
- A failed real call starts the existing re-test of that tool (`lib/event-triggers.ts`).

## Resume

- Done: rule, job, cadence, retention, website workflow, tests (each rule removed in turn and a test went red), living texts.
- Left: independent review (tier 2), merge, then the checks under "After merge" in the pull request.
- Next: `gh api repos/strale-io/strale/pulls?head=strale-io:claude/same-day-launch` to find the pull request.
