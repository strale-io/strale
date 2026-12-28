Intent: record that strale-mcp 0.3.0 is published and checked.

- Petter approved the release. npm: workflow run 52190784069 from aac1762a2, live 2026-12-28 01:21 UTC, with provenance. MCP registry: run 52201800248, 0.3.0 is latest.
- Smoke test of the published package against production: "Loaded 290 capabilities, 90 solutions", equal to the catalogue; ping, search, trust profiles for `iban-validate` and `kyb-essentials-uk`, and a free IBAN check answered; a paid call without a key was refused. `scripts/production-watch/package-probe.mjs` also passes.
- Not tested: a paid call with a real key, Cursor, Claude Desktop, Windows, Mac.
- No git tag: this environment cannot push tags, so the release was started by hand like 0.2.13. The commit to tag is aac1762a2ee200ceb76b66bc4473b0854819d3b3.
- For next time: do not request the new tarball address before npm lists the version. The "not found" answer was cached for five minutes in that region.
- Still open: an AI client that times out before the answer never sees the retry key and can pay twice; no time limit on loading the catalogue at start.
