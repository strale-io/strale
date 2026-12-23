Intent: every answer a tool gives carries the fields its manifest guarantees, starting with uptime-check's "down" answer, plus four small corrections.

## What changed

- `uptime-check`: the "down" answer now has `redirected`, `final_url`, `status_text` and `headers`, all null, because an unreachable site tells us none of them. It had left them out, and `redirected` is guaranteed (live alert 2026-12-23: 7 of 20 answers). The schema allows null for `redirected` and `status_code`. No field was removed.
- `uptime-check`, what counts as "down": a name that does not resolve, a rejected certificate and our own time limit stay "down", and `error` now ends with the cause code, for example `fetch failed (ENOTFOUND)`. A bad `method` or `timeout_ms`, and a redirect to a private address, are no longer sold as "down": they are refused, unbilled.
- The same gap in eight more tools, found by a scan and fixed the same way: `api-health-check`, `bank-bic-lookup`, `barcode-lookup`, `cron-explain`, `exchange-rate`, `iban-to-bank`, `sitemap-parse`, `timezone-lookup`.
- `apps/api/src/test-helpers/guaranteed-output-paths.ts` and `guaranteed-fields-on-every-path.test.ts`: the scan reads every executor's source and fails when an answer lacks a guaranteed field. Its list of known faults may only shrink.
- `data-quality-check`: a rule that is not an object (null included) gets a clear refusal instead of a crash.
- `academic-paper-search`: `quota_cap` 36000 to 100 a day, from the supplier's limits page. `paper-details`: the number is right (10 requests a second, lookups by id do not use the daily budget); only the link was old.
- `hr-candidate-screen`: `componentSumCents` 30 to 75 in the catalogue, the sum of its steps. The price is unchanged.
- `circuit-breaker.ts`: two comments corrected, no behaviour change.

## Checked and not a fault

- `recordTestEvidence` does not reset the failure count of a closed breaker: it returns before any write. `circuit-breaker.closed-evidence.test.ts` now pins that.
- `data-quality-check` with `rules: null` already runs as if no rules were given. Only the MCP server refuses it, because the published type is `array`. That type stays: a list of types (`[array, "null"]`) in an input schema makes the published LangChain and CrewAI packages raise `TypeError: unhashable type: 'list'` while they build their tools.

## Left, with why

- 15 tools the scan still finds, listed in `KNOWN` in the test: age, birth-number, phone, email, credit-score, VAT, EORI, director and charity checks (personal data or compliance answers, which deserve their own review), `flight-status` without a data key, `crontab-generate` (should compute the runs, not say null) and `incoterms-explain` (its contract is held in the database).
- 138 of 446 answers are built in ways the scan cannot follow, and 11 tools build theirs in another file. They are counted as unread, not as clean. The static audit in PR #1221 names two of them: `date-parse` and `container-track`.
- `uptime-check` still answers "down" for a redirect loop and for a temporary failure of our own name lookup.

## After deploy

- Manifest text and schemas reach the database at boot (`manifest-text-sync.ts`). `quota_cap` does not: until someone runs the manifest sync, production keeps 36000 for `academic-paper-search`.
- The stored `component_sum_cents` of `hr-candidate-screen` stays 30 until the solutions seed or a migration changes it. No migration was written.

## Evidence

- `archive/receipts/2026-12-23-test-run-small-fixes-uptime-before.json`: the new tests on the code of `main`.
- `archive/receipts/2026-12-23-test-run-small-fixes-uptime.json`: the same tests on this branch.
