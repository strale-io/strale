Intent: record that strale-mcp 0.3.1 is published and checked.

- Petter approved the release. npm: workflow run 52269223886 from 042e5688, live 2026-12-28 11:27 UTC, with provenance. MCP registry: run 52285364963, 0.3.1 is latest.
- Smoke test of the published package against production: "Loaded 290 capabilities, 90 solutions", equal to the catalogue; ping, search, trust profiles for `iban-validate` and `kyb-essentials-uk`, and a free IBAN check answered; a paid call without a key was refused. The probe in `scripts/production-watch/package-probe.mjs` passes too.
- The 20 tests for a repeated call (`packages/mcp-server/tests/lost-answers.test.mjs`) also pass against the files downloaded from npm, with a fake charging API.
- Not tested: a paid call with a real key, Cursor, Claude Desktop, Windows, Mac.
- No git tag: this environment cannot push tags. The commit to tag is 042e56884640d20d09999b93c555901b87997d5b.
- The hosted `/mcp` endpoints had the same double charge. #1460 fixed that later the same day; its limits are in `2026-12-28-hosted-mcp-repeat-after-client-timeout.md`. In production, the service was seen to notice a client that closes the connection (`mcp-http-client-left` in the log).
