Intent: fix the verified Google round-2 tool-contract findings (manifest vs executor drift, alias chain, response envelopes, unavailable markers, input schemas, MCP search paging).

Branch claude/fix-tool-contracts-round2. See the PR body for per-fix detail and what is left:
sanctions-check / pep-check / adverse-media-check input schemas (compliance slugs, report-only in the boot sync) still need a numbered startup block plus a founder decision.

Review fixes (same branch): nl-housing-stats throws UpstreamUnavailableError when a CBS leg is non-2xx and nothing usable came back; model-written fields are `common`; strale_search later pages continue the typeahead page.
Post-deploy check (nothing refreshes test_suites from manifests; applyManifestText writes only the three schema columns): query test_suites.validation_rules for sql-explain, sql-optimize, schema-migration-generate, annual-report-extract, google-search and look for assertions on plain_english, improvements, migration_up, migration_down, employees, total_results_estimate. If any exist, they need a ledgered block in the style of 0091 (not written: contents unknown without production access).
