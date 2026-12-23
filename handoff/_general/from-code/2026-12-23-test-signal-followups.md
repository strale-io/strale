Intent: stop our own test machinery from raising false alarms or damaging good test data (the follow-ups listed in `2026-12-23-uk-gazette-fix.md`).

## Done

- **Upstream 5xx is an upstream failure.** Any HTTP 5xx, the usual wording ("Internal Server Error", "Bad Gateway", "server error") and an `Upstream unavailable:` message that reports an outage classify as `upstream_transient`, also when the test input holds past dates. Only when the call threw, in self-heal too.
- **Not excused as an outage.** These read `unknown`, which raises an alert, also on a dated input: an answer that no longer parses or changed shape, a 4xx, our own spent monthly budget, and a 5xx whose text blames the request ("HTTP 500: malformed request, field 'x' unknown"). A `TypeError` of ours stays `capability_bug`.
- **Free-tier check.** `checkFreeTierHealth` failed on any single upstream failure in 7 days. It now fails when a suite has not passed since two or more external failures at least an hour apart, and clears at the next pass. A tool that fails now and then but passes in between no longer fails it.
- **Proposals are logged once.** `applyRemediation` skips a proposal the suite's log already holds. A log-only write no longer moves `updated_at`, which had marked good fixture baselines as out of date.
- **Metrics.** `stale_date_fixes` is now `stale_date_proposals` in the sweep report and its admin endpoint. The digest's stale-date line is gone. Its dead-URL and field-rename counts read `auto_fix` events, but the test runner logs those fixes as `auto_remediation`. The `auto_fix` events that do exist (`routes/reply-webhook.ts` and blocks 0115 to 0119) carry no `rule`, so the counts were always 0. They now read `auto_remediation`.
- **Self-heal test.** Stale-looking data escalates, is not reported as resolved, and the input is unchanged.
- **Block 0180 (M120).** Undoes the old rule's rewrites on the seven dated-fixture tools. The rule logged the whole input before and after each rewrite, so a row is restored only when its input is still exactly what the rewrite logged. Restored rows lose their baseline and are captured again.

Tests: `archive/receipts/2026-12-23-test-run-test-signal-followups-review.json` (after the review fixes; the first run is `archive/receipts/2026-12-23-test-run-test-signal-followups.json`).

## What the old rule could have done, by tool

| Tool | Reachable? | It would have written | Effect |
|---|---|---|---|
| forex-history | yes (rate source HTTP 500, or no rates in range) | start = the day it ran, end `2026-12-31` | harmful: almost no rates in the window |
| business-day-check | yes (holiday source 5xx) | `2026-12-25` | still a holiday, still passes |
| holiday-calendar, known answer | yes (same source) | year 2026 | still passes |
| public-holiday-lookup, health input | yes (same source) | year 2026 | still passes; the known answer is 2027 and was never touched |
| country-trade-data | yes, since it began reporting source failures in November | year 2026 | assertions are not year-bound |
| age-verify | practically no (pure calculation) | the day it ran | age 0, would always fail |
| date-parse | practically no (pure calculation) | the day it ran | assertions check types only |

## estonian-company-data and image-to-text: no input change

`policy_refusal` here is not robots.txt or the terms blocklist. Both tools are `paid_prepaid`, and `guarded-executor.ts` refuses such tools from the test context before the input is read. No input can change that, so the manifests stay as they are. The image-to-text sample image is allowed by its host's robots.txt.

## Open

1. After deploy, read the block's outcome and count:
   `SELECT capability_slug, test_type, input FROM test_suites WHERE capability_slug IN ('age-verify','business-day-check','country-trade-data','date-parse','forex-history','holiday-calendar','public-holiday-lookup');`
2. `checkFixtureInputDrift` (`jobs/invariant-checker.ts`) keeps alerting on `policy_refusal` drift that no input can fix. Leave refusal-only findings out of that alert.
3. `updateLastClassification` (`lib/test-runner.ts`) also moves `updated_at` on every failure, with the same effect on baselines.
4. Any other unmatched error on a dated input is still labelled `stale_input`. It only proposes now.
5. "Strale's share of the register's published rate limit is used" still reads `upstream_transient`, as before, because it matches the older "rate limit" pattern. It lasts seconds.
