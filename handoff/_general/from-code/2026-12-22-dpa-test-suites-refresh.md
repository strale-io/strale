Intent: stop the recurring "1 regression(s) detected: data-protection-authority-lookup" alert (every 2 hours since 2026-12-21).

**Cause (read from the code; production was not queried).** PR #1207 made the lookup's country match exact ("US" no longer resolves to Austria) and `complaint_url` nullable and `common`. The manifest moved its health-check input to SE, but `test_suites` rows are not synced from manifests, so stored suites may still run the old input (US now throws "No DPA found") or still assert `complaint_url` not_null/string on SE (now null). Either alone keeps the alert alive; the block handles both.

**Fix.** Startup block `0172_dpaTestSuitesRefresh` (ledger M114, run once), this slug only, exact old values:
- input `{"country_code":"US"}` becomes SE on suites that must succeed, with their value checks and baseline dropped;
- `complaint_url` checks and old-Swedish-address checks are removed;
- baselines holding the old Swedish URL or address are cleared.

`edge_case`, `negative` and `known_bad` suites keep "US": no match is the correct answer there.

**Verify after deploy.**
1. The boot log line for `0172_dpaTestSuitesRefresh`: "moved N ... skipped M ...". Expect moved of at least 1 or removed obsolete checks from at least 1 (either cause alone fits). Skipped `edge_case` rows are expected; any other test type in the skipped list is a drifted row to look at.
2. `SELECT test_type, input, validation_rules, test_status FROM test_suites WHERE capability_slug='data-protection-authority-lookup';`
3. New `test_results` for those suites pass, and the two-hourly alert stops.

**Wording note (review).** Step 2 removes any `complaint_url` check on this slug, whatever its value, not only exact old values; it runs once, so a check added later is safe unless the block is forced to re-run. Stale `expected_output` on moved rows is left in place: nothing reads it at runtime.

**Not known.** The real stored rows. If one was quarantined or rewritten by auto-remediation since 2026-12-21, the block does not reset `test_status`, and a changed input is skipped, not overwritten.

Independent review: fresh read-only Claude reviewer, PASS, no blocking findings; its non-blocking findings are recorded above.
