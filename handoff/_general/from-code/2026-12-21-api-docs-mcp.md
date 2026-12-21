Intent: fix the API, MCP, SDK and docs mismatches the verified API-surface research found (branch claude/fix-api-docs-mcp).

## Done
- strale-mcp `strale_execute` routes solution slugs to POST /v1/solutions/{slug}/execute (and reroutes on /v1/do's 400 `details.solution_slug`). next_steps say `transaction_id`. The web3 assurance tool is listed only when `web3Assurance` is on (hosted /mcp passes `web3AssuranceEnabled()`; stdio never lists it). strale_ping's description no longer claims a reachability check, and it still does no network I/O.
- The hosted /mcp (apps/api/src/routes/mcp.ts) imports `strale-mcp/tools`. That is the workspace package, built by the Dockerfile, so the fixes reach hosted /mcp on the next deploy. Nothing was published to npm and the version is unchanged, so npm users get the fix only at the next release.
- Root README, docs/api-quickstart.md, docs/claude-md-snippet.md, the IDE rules (.mdc, .windsurfrules), DEPRECATED.md in google-adk, openai-agents and pydantic-ai-strale, and the semantic-kernel and crewai READMEs now match the real SDK API. The TS snippets were type-checked against the SDK source, and the Python snippets were run against MockTransport.
- OpenAPI:
  - the transaction status enum is executing/completed/failed;
  - typeahead returns `results`/`total`;
  - max_price_cents is 1..2000 and is required with a key;
  - category, require_fresh and max_latency_ms are documented, and timeout_seconds is a number;
  - GET /v1/demand-signals moved to the admin exclusions;
  - capabilities/health needs BearerAuth;
  - dependency-health/history requires `dependency`;
  - the error enum gains invalid_input and internal_error, and drops three codes that are never emitted.
- TS SDK: TimeoutError/AbortError become TimeoutExceededError (408 timeout_exceeded).
- CORS: X-Strale-Client is allowed on the restricted and public policies.
- Receipt: archive/receipts/2026-12-21-test-run-api-docs-mcp.json

## Follow-ups (not done)
- Python SDK gaps: do_batch, api-keys, reissue_audit_token, and the `or` default at client.py:98.
- TS SDK `do()` overload order: a dry_run call is typed as DoResponse, so the docs cast `as unknown as DryRunResponse`.
- google-adk DEPRECATED.md uses SseServerParams against /mcp, which is streamable HTTP. Not verified.
- crewai StraleTool passes max_price_cents=price_cents, which is 0 for free-tier tools.
- POST /v1/solutions/* from a browser hits publicCors first (GET only).
- The apps/api vitest MCP prewarm tries a real catalogue fetch and logs `fetch failed` in the sandbox. This was not changed.
