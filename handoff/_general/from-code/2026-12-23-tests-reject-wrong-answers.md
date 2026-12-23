Intent: make scheduled tests notice a wrong answer instead of learning it, and give seven company registers that cost nothing to query their scheduled tests.

Branch `claude/tests-reject-wrong-answers`. Builder lane; the master session arranges the review and merges.

## What changed

- **Test expectations** (`apps/api/src/lib/auto-remediation.ts`). Rules 6 and 7 no longer remove or rewrite a check on a field that carries meaning: status, state, risk, result, insolvency, match and the like, and the exact names recommendation, approval_recommendation, found, exists, strength, registered_address and exchange. They keep the expectation and raise a tier-2 health event, `known_answer_meaning_change`, with the field, what was expected and what came back. Volatile fields (counts, prices, timestamps) are still relearned, but now match on whole words. Before, `language_code` counted as volatile because it contains "age".
- **Three wrong answers in a row** (`apps/api/src/jobs/known-answer-streak.ts`, called from the quality floor tick). Raises a tier-2 `known_answer_streak` event per suite, at most weekly. Outages neither extend nor end a streak: runs the test runner stored as `upstream_transient`, and the Czech status `unknown` when the output says its second lookup failed. A value that only reads like an outage (`got 'timeout'`) counts as an answer. It never delists anything; see "Left" below.
- **Seven registers** (NO, FI, EE, FR, UK, CZ, US company data). They were classed as paid because free text goes through a Claude call, so the test runner refused every run. A registration number never reaches that call, and the paid-call guard refuses it inside a test run.
  - `free_unlimited`: NO, FI, EE. No published limit was found.
  - `free_quota`, 600 a day: FR, UK, CZ, US. That is our own ceiling, below each documented limit. Tests may use 5% of it; customer calls are not limited by it.
- **Block 0190** (ledger M130, runs once) applies the classes, makes the suites eligible and adds the missing known-answer suites.
- **Known-failed companies**, only where `lib/company-status/__fixtures__/dead-entities.json` already held a verified one: NO (deleted), CZ and EE (in liquidation).
- **Fixture-shape gate** (`check-identity-fixture-shape.mjs`). It rejected any fixture that asserts a non-active status. It now accepts a known-failed one, but only beside an active one, and it also reads `in` checks.
- **Outage-billing sweep** (`test-helpers/known-answer-contract.ts`). The offline tests read only a single known answer, so a tool whose manifest holds a list was skipped. Giving FI, CZ and EE a second fixture dropped them from `upstream-failure-replay-unrecorded.test.ts` (197 tools to 194); NO and eight others were already missing on main. A list is now read as its first entry, and the sweep covers 206 tools. The floor of 195 is unchanged.

## What to expect after deploy

- Checks that were quietly relearned in the past may now fail and stay failed. That is the point: read the `known_answer_meaning_change` events and correct the fixture or the tool.
- Suites of the seven tools that use free text (the first Norwegian fixture, "Equinor", for example) are parked by the paid-call guard on their first run and spend nothing.

## Left

- Quarantine after three wrong answers for tools without recent paid revenue. The quality floor delists in production, so this would act on its first tick, just as rules 6 and 7 stop hiding old fixture mistakes. Read a few weeks of `known_answer_streak` events first, then feed the ones that are tool faults into the floor.
- No failed-company fixture for FI, UK and US (the repository holds none) or FR (its status mapping belongs to another open pull request).
- Whether the Estonian register still returns a company once it is fully deleted. The fixture company was in liquidation on 2026-12-23. If the register drops it on deletion, the test will fail without the tool being wrong; replace the fixture then.
- Rules 6 and 7 still rely on the runner's stored class. An answer such as `got 'timeout'` is stored as an outage, so it raises no `known_answer_meaning_change`; the streak finding catches it after three runs. In the other direction, one Czech run with its second lookup down can raise a single `known_answer_meaning_change` with the value `unknown`.

## Next

After deploy, check in production (needs a database read):

- `SELECT slug, cost_class, quota_cap FROM capabilities` for the seven slugs.
- New `test_results` rows for their `known_answer` suites within a day.
- `health_monitor_events` with event type `known_answer_meaning_change` or `known_answer_streak`.

## Evidence

- `archive/receipts/2026-12-23-test-run-tests-reject-wrong-answers-before.json`: the new meaning-field tests against main's `auto-remediation.ts`, 21 of 27 fail.
- `archive/receipts/2026-12-23-test-run-tests-reject-wrong-answers.json`: the changed behaviour, 360 tests pass.
- `archive/receipts/2026-12-23-test-run-tests-reject-wrong-answers-registers.json`: manifests, terms, costs and register tools, 396 tests pass.
- `archive/receipts/2026-12-23-test-run-tests-reject-wrong-answers-coverage.json`: the sweep with list-form manifests included and the job-timer guard, 1257 tests pass.
- `archive/receipts/2026-12-23-test-run-tests-reject-wrong-answers-review-before.json`: the cases added after review against the earlier code, 10 of 52 fail.
- `archive/receipts/2026-12-23-test-run-tests-reject-wrong-answers-review.json`: the same cases and their neighbours after the fix, 92 tests pass.
