Intent: show each tool's price in every MCP search, not only the Claude connector.

Petter answered "Yes" on 2026-12-19 to "Should the main MCP search show each tool's price too?". CLAUDE.md DEC-20261219-A records the extension.

Changed:
- `packages/mcp-server/src/tools.ts`: `searchPricing` always returns the catalogue price for single tools (free-tier tools as 0); the broad search description now names the price. Applies to hosted `/mcp`, `/mcp/connector`, and the npm package once it is republished (README updated). The scoped servers have no `strale_search`; their tool descriptions already carry the price.
- Tests: `apps/api/src/routes/mcp-connector.test.ts` now expects prices on `/mcp` too (3 cases failed before the change, pass after); `packages/mcp-server/tests/search-contract.test.mjs` expectations updated (it was already stale for connector=true; it is not run in CI).

Not changed: `GET /v1/suggest*` and the discovery API keep omitting single-tool prices (DEC-20260304-A).

Post-deploy check: `strale_search` on https://api.strale.io/mcp for "vat" returns a non-null `price_cents` for vat-validate.
Next: republish strale-mcp so the npm package matches (already on the approved list as "republish strale-mcp").
