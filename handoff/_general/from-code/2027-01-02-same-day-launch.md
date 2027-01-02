Intent: put new tools on sale the same day (DEC-20270102-B), without letting any tool that was taken off on purpose come back.

# Same-day launch of new tools

Branch `claude/same-day-launch`, from `origin/main` at beba5f12. Status: built and tested here, in a draft pull request; first review done, its findings fixed; not merged.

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
5. Kept: manualReviewClasses, source-terms hold, the lower openFDA test quota (three passes each, within quota), startup blocks that list tools (0191, 0212, 0213; the first two retired by block 0228 after the first review), new-tools:check, title entry, personal-data labels.

## The 15 waiting tools

eu-business-electricity-price, eu-hotel-occupancy, eu-hourly-labour-cost, eu-regional-unemployment-rate, website-popularity, official-economic-indicators, security-identifier-lookup, us-bank-check, uk-planning-constraints-check, us-medical-device-check, broken-link-check, uk-tender-search, hong-kong-company-data, us-drug-label-lookup, fda-safety-search.

About 21 hidden tools are evaluated each day. The others must be listed in the PR, and must not come back if they were taken off, paused or held.

## How it is built

- **Rule:** `apps/api/src/lib/same-day-launch.ts` (no database). **Job:** `apps/api/src/jobs/same-day-launch.ts`, every 15 minutes, armed by the existing `CAPABILITY_PROMOTION_ENFORCE=true`.
- **Which tools:** the 15 above, and tools created from midnight Stockholm time on 2 January 2027. Hidden, and either never listed and still `validating` or `probation`, or taken off by this same rule. A positive list on purpose: a takedown by a person is deleted after 180 days, so "no record of a takedown" proves nothing for an old tool. For the same reason the rule lets go of a new tool 170 days after it was made, or after the rule took it off (`RECORD_COMPLETE_DAYS`), and the older daily job skips a new tool that has no takedown on record. After that only a person can list it. Every other hidden tool keeps the older daily job, unchanged.
- **Spacing:** passes less than 30 minutes apart count as one, and so do failures. Tests of a waiting tool run about once an hour; one on a free daily quota at most four times in 24 hours per test. A failed real call is tried again after an hour, at most four a day. At most 20 launches in 24 hours.
- **Real call:** `apps/api/src/lib/launch-call.ts` runs the code an account's call runs, as `system@strale.internal`, price 0, input the first known answer. It leaves out the wallet.
- **Version:** `apps/api/src/lib/tool-version.ts`, a fingerprint of the tool's code, manifest and price. A change in shared code under `lib/` or in an npm package does not show.
- **Taken off:** only tools this rule put on sale. Event `taken_off_failed_tests`, one alert per takedown, sent again when a send fails. When most of them (three or more) fail together, none comes off: event `launch_hold`, one alert a day.
- **Website:** `.github/workflows/web-catalogue-refresh.yml` compares the live list with the site every hour and uses the existing `CF_PAGES_DEPLOY_HOOK` only when they differ. After three rebuilds that did not help it stops asking and fails every hour until the site matches. The count is in the Actions cache.
- **Startup block 0228** retires blocks 0191 and 0212 by writing their keys in `startup_migration_ledger`. No schema change, no new setting.

## Worth knowing

- At the first start with block 0228, blocks 0191 and 0212 run once more before it, and can still list us-medical-device-check, us-drug-label-lookup or fda-safety-search after a green week without a real call. None of the three was on sale on 2 January 2027. A tool listed by a block is not under the two-failures rule.
- With only one or two tools on sale by this rule, an outage of ours still takes them off. They come back by themselves.
- Tools with cost class `paid_prepaid` have no scheduled tests, so they never launch this way.
- A failed real call starts the existing re-test of that tool (`lib/event-triggers.ts`).

## Resume

- Done: rule, job, cadence, retention, website workflow, tests (each rule removed in turn and a test went red), living texts.
- First independent review: NO-GO at 9d1d89a2, seven findings. All seven are fixed in the commit after it.
- Left: a second independent review (tier 2), merge, then the checks under "After merge" in the pull request.
- Next: `gh api repos/strale-io/strale/pulls?head=strale-io:claude/same-day-launch` to find the pull request.
