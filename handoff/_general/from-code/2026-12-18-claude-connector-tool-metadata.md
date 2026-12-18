Intent: add annotations.title and rewrite tool and parameter descriptions for the Claude-specific /mcp/connector route without altering non-Claude MCP routes.

# 2026-12-18 Claude Connector Tool Metadata Cleanup

Branch: `fix/claude-connector-tool-metadata` (isolated worktree `strale-wt-claude-connector` cut from `origin/main` `8f11aaa1`).

## Root cause

`packages/mcp-server/src/tools.ts` already defined top-level `title` on every tool, but `@modelcontextprotocol/sdk` serializes top-level `title` and `annotations` separately without copying `title` into `annotations.title`. Claude Directory's Content validator checks `annotations.title` (`ToolAnnotations.title`), causing "Missing title annotation" on all eight tools captured from `/mcp/connector`.

## Changes

1. **`packages/mcp-server/src/tools.ts`** (scoped strictly to `opts.connector === true`):
   - Added `annotations.title` matching each tool's human-readable `title` for all eight `/mcp/connector` tools (`strale_ping`, `strale_getting_started`, `strale_execute`, `strale_search`, `strale_balance`, `strale_methodology`, `strale_trust_profile`, `strale_transaction`) while preserving all four boolean safety hints (`readOnlyHint`, `destructiveHint`, `idempotentHint`, `openWorldHint`) and top-level `title`.
   - Rewrote exposed tool descriptions and parameter descriptions for `opts.connector === true` to describe inputs, outputs, access requirements, and side effects factually without model-directed prose or cross-tool instructions, noting that `strale_execute` can debit a prepaid EUR wallet and that discovery's `null` capability price does not mean free, and omitting `web3` from the connector's `strale_search.category` description.
   - Left non-Claude routes (`/mcp`, narrow entry points, stdio `strale-mcp`) byte-for-byte unchanged.

2. **Tests**:
   - `apps/api/src/routes/mcp-connector.test.ts`: added a no-spend serialized `tools/list` regression test asserting `annotations.title`, top-level `title`, 7 read-only + 1 write safety hints, zero model-directed or cross-tool phrasing across descriptions and parameter schemas, explicit wallet-debit and `null`-price wording on `strale_execute`, absence of `web3` in connector `strale_search.category`, and preservation of non-Claude `/mcp`.
   - `packages/mcp-server/tests/tools.test.mjs`: added unit test verifying `connector: true` registers `annotations.title` on all eight tools alongside the four boolean hints while non-connector mode retains nine tools and four annotation keys.

## Status

Unmerged and undeployed on branch `fix/claude-connector-tool-metadata`, awaiting review/merge/deploy before Claude Directory recaptures production metadata.
