Intent: stop the daily false "Self-heal diagnostic: 1 check(s) failed" warning (first seen on the bus 2026-12-22 09:53Z; the same 5/6 result has run daily since at least 2026-12-15, likely since March).

- Cause: check 2 (remediation dry-run) in `apps/api/src/diagnostics/self-heal-check.ts` expected the adaptive classifier to return `unknown` for "'iban' is required…". `failure-classifier.ts`'s `/is required/i` pattern (added 2026-03-20, after the diagnostic was written) correctly returns `test_design`. The expectation was stale; production behaviour was right.
- Fix: the expectation is now `test_design`; `check2` is exported and returns its result; new `src/diagnostics/self-heal-check.test.ts` runs all 14 cases offline in CI (fails against the old expectation, passes now), so classifier drift breaks a PR instead of alerting production.
- `reportDiagnosticFindings` now logs `critical_findings` (the check names), not just the count.
- Verify after deploy: the next daily diagnostic (~10:52 Stockholm) logs no `test-scheduler-diagnostic-findings` line and no warning reaches the bus.
