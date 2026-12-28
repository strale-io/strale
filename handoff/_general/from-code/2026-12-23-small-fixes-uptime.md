Intent: every answer a tool gives carries the fields its manifest guarantees, starting with uptime-check's "down" answer, a bundle is not charged when the check it depends on fails, plus four small corrections.

## What changed

- `uptime-check`: the "down" answer now has `redirected`, `final_url`, `status_text` and `headers`, all null, because an unreachable site tells us none of them. It had left them out, and `redirected` is guaranteed (live alert 2026-12-23: 7 of 20 answers). The schema allows null for `redirected` and `status_code`. No field was removed.
- `uptime-check`, what counts as "down": a name that does not resolve, a rejected certificate and our own time limit stay "down", and `error` now ends with the cause code, for example `fetch failed (ENOTFOUND)`. A redirect loop is also "down". `error` never repeats a URL.
- `uptime-check` and `api-health-check`, what is no longer sold as an answer (`capabilities/lib/site-probe.ts`): a URL with a user name or password, a port fetch blocks, a private address (also when it only shows at connection time), a redirect no request can be made for, and a name lookup that temporarily fails. A bad `method` or `timeout_ms` of `uptime-check` is refused too. All are unbilled.
- A temporary lookup failure can be retried and does not count against the tool's health. A domain whose own name servers fail gives the same code (EAI_AGAIN) as a failure of our resolver, and three such calls would otherwise suspend the tool for everyone. Other tools do count it, so a failure of our resolver still shows.
- Both tools file that lookup failure as the target's, so `target-status-accept.test.ts` now checks their fetches: neither sends an Accept of its own, so a site cannot refuse a format only Strale asked for. The refusal rules are shared, but each tool throws this one failure itself, beside its fetch, so that the guard selects it. `safeFetch` got a `callerHeaders` option for the headers a customer sends to `api-health-check`; the guard allows that option in no other tool.
- `api-health-check` keeps the status code when the body breaks off after it. A `Content-Type` the customer sends is now recognised in any spelling, and replaces ours; before, some spellings were combined with ours into one unusable value.
- `api-health-check` runs as `customer_directed_fetch`, so robots.txt is read before the endpoint. A site that is down fails there: "robots.txt could not be read", unbilled, not `is_healthy: false`. Only a name that does not exist, more than 3 redirects, or a failing endpoint on a site whose robots.txt answers gives `is_healthy: false`. For a dropped connection `error` is just `fetch failed`. The limitations say so; changing the behaviour is a separate change. `uptime-check` is an availability probe and does not have this step.
- Bundles (`solution-executor.ts`, `execution-outcome.ts`): when a gate step fails, is skipped or is withheld, the run stops and is not charged, on both rails, and the answer says why. Before, the other steps ran and the full price was charged. Two catalogue bundles have a gate, `website-launch-check` and `page-seo-check`; the rule covers any other. The first version of this change made it worse for `website-launch-check`, which the review found.
- The same gap in eight more tools, found by a scan and fixed the same way: `api-health-check`, `bank-bic-lookup`, `barcode-lookup`, `cron-explain`, `exchange-rate`, `iban-to-bank`, `sitemap-parse`, `timezone-lookup`.
- `apps/api/src/test-helpers/guaranteed-output-paths.ts` and `guaranteed-fields-on-every-path.test.ts`: the scan reads every executor's source and fails when an answer lacks a guaranteed field. Its list of known faults may only shrink. What the source does not prove counts as unread, and the test pins the unread answers per tool, so a tool cannot slip from read to unread unnoticed.
- `data-quality-check`: a rule that is not an object (null included) gets a clear refusal instead of a crash.
- `academic-paper-search`: `quota_cap` 36000 to 100 a day, from the supplier's limits page. `paper-details`: the number is right (10 requests a second, lookups by id do not use the daily budget); only the link was old.
- `hr-candidate-screen`: `componentSumCents` 30 to 75 in the catalogue, the sum of its steps. The price is unchanged.
- `circuit-breaker.ts`: two comments corrected, no behaviour change.

## Checked and not a fault

- `recordTestEvidence` does not reset the failure count of a closed breaker: it returns before any write. `circuit-breaker.closed-evidence.test.ts` now pins that.
- `data-quality-check` with `rules: null` already runs as if no rules were given. Only the MCP server refuses it, because the published type is `array`. That type stays: a list of types (`[array, "null"]`) in an input schema makes the published LangChain and CrewAI packages raise `TypeError: unhashable type: 'list'` while they build their tools.

## Left, with why

- 15 tools the scan still finds, listed in `KNOWN` in the test: age, birth-number, phone, email, credit-score, VAT, EORI, director and charity checks (personal data or compliance answers, which deserve their own review), `flight-status` without a data key, `crontab-generate` (should compute the runs, not say null) and `incoterms-explain` (its contract is held in the database).
- The scan reads 299 answers in full. In 144 tools it finds 164 places it cannot follow, mostly answers built by a model or a helper in another file. They are listed as unread in `UNREAD` in the test, not as clean, and nobody has checked them by hand. Two of them are known to be faulty from the static audit in PR #1221: `date-parse` and `container-track` leave out guaranteed fields when the input cannot be read as a date or a container number. They are fixed together with the 15 above.
- `api-health-check` still sells `is_healthy: false` when the caller sends a `method` fetch refuses (such as TRACE) or a malformed `headers`. Older than this change.
- Open PRs #1275 (`german-company-data`) and #1276 (`business-day-check`) turn a readable answer into one the scan cannot read, so whichever merges second must add the tool to `UNREAD` or write the answer as one object. #1322 and #1155 make one readable and must take it off the list.

## Blocker for opening monitors to customers

Some `uptime-check` failures that used to be a (charged) "down" are now errors: a name lookup that temporarily fails (EAI_AGAIN) and a redirect to a private address. In a monitor such a run is recorded as `failed` with outcome `execution_failed`: `dispositionFor` in `lib/monitors/runner.ts` neither pauses the monitor nor sends an alert for it, and the next run does the same, without end. A customer whose domain's name servers are broken would hear nothing. Before monitors are opened to customers (`STRALE_MONITORS_ENABLED` for more than Strale's own account), repeated failed runs must send an alert or pause the monitor with one. Strale's own trial is not affected in cost: failed runs are not charged.

## After deploy

- Manifest text and schemas reach the database at boot (`manifest-text-sync.ts`). `quota_cap` does not: until someone runs the manifest sync, production keeps 36000 for `academic-paper-search`.
- The stored `component_sum_cents` of `hr-candidate-screen` stays 30 until the solutions seed or a migration changes it. No migration was written.

## Evidence

- `archive/receipts/2026-12-23-test-run-small-fixes-uptime-before.json`: the new tests on the code of `main`.
- `archive/receipts/2026-12-23-test-run-small-fixes-uptime.json`: the same tests on this branch.
- `archive/receipts/2026-12-23-test-run-small-fixes-uptime-r2-final-before.json` and `-r2-final.json`: the tests of the review round on the reviewed code (875b375d) and after it, the two-rail bundle test on a real database included. The `-r2` pair is the same run before two more bundle tests were added.
- `archive/receipts/2026-12-23-test-run-small-fixes-uptime-r3-before.json` and `-r3.json`: the Accept guard and the fetch tests on 837bef08 and after the throw moved into the two tools.
- `archive/receipts/2026-12-24-test-run-small-fixes-uptime-r4-before.json` and `-r4.json`: the `Content-Type` spelling, and what `api-health-check` answers when robots.txt cannot be read (1 of 139 fails before, 0 after).
