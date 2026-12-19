# Agent-friendliness fixes (2026-12-19)

Intent: fix how agents find and use Strale, from the cold-agent test of 2026-12-19, under the growth plan Petter approved that day.

In PR strale-io/strale#1130 (with the growth-decision record and the third-party fix drafts):

1. POST /v1/do with an unknown slug: 404 `not_found` with up to 3 `did_you_mean` slugs (active, visible, servable tools only); hidden or inactive slugs get the same 404; real paid slugs without auth still 401; a solution slug gets 400 with the solutions execute path. `apps/api/src/routes/do.ts`, `src/lib/slug-suggest.ts`.
2. MCP tool failures carry `isError: true`; `strale_execute` on an unknown slug answers not_found with suggestions, no x402 URL; bundles point to `/x402/v2/solutions/{slug}`. `packages/mcp-server/src/tools.ts`.
3. `company-data` in the strale_search category list.
4. initialize `instructions` on the npm server and the broad /mcp.
5. Free allowance read from platform facts in OpenAPI, the MCP card and the web machine-readable files.
6. x402 v2 402 body for free-tier slugs notes the free /v1/do route; the PAYMENT-REQUIRED header and `accepts` are unchanged (tested byte-identical).
7. Scoped MCP servers listed in api llms.txt and the MCP card (`src/lib/scoped-mcp-servers.ts`).
8. /v1/suggest shows no "tested" badge when a tool has no tests or no test date.

Not changed: prices anywhere (broad /mcp still omits single-tool prices per DEC-20261219-A; Petter was asked whether to show them), payload sizes, the x402 method, migrations.

Tests: each fix has a test that failed on the pre-fix code; the affected API, x402, web and MCP-package test files pass after rebasing onto 7dd7b693; tsc clean. Independent review: a fresh read-only agent, result recorded on the PR.

Open, not fixed:
- `packages/mcp-server` search-contract.test.mjs fails one connector-pricing test on main too.
- `strale_execute` with an API key cannot run a bundle (/v1/do does not run solutions).
- The search description lists `domain-intel` and `recruiting`, which no tool uses.

After deploy (DEC-20260504-C): check /health commit; POST /v1/do with `capability_slug: "no-such-tool"` returns 404 with `did_you_mean`; /.well-known/mcp.json has `scoped_servers` and the free-tier text; /llms.txt lists the scoped servers; GET /x402/v2/iban-validate body mentions the free route.
