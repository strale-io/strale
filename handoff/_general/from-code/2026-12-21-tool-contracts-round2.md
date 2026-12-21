Intent: fix the verified Google round-2 tool-contract findings (manifest vs executor drift, alias chain, response envelopes, unavailable markers, input schemas, MCP search paging).

Branch claude/fix-tool-contracts-round2. See the PR body for per-fix detail and what is left:
sanctions-check / pep-check / adverse-media-check input schemas (compliance slugs, report-only in the boot sync) still need a numbered startup block plus a founder decision.
