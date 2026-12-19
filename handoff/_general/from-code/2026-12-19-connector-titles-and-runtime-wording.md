Intent: clear the Claude Directory content step for the Strale connector (/mcp/connector): add the missing title annotation to every tool, and remove the remaining cross-tool directions from what the tools return.

# Connector titles and runtime wording (2026-12-19)

## Why

After #1125 (plain tool descriptions) went live, a live `tools/list` on
`https://api.strale.io/mcp/connector` showed all 8 tools with a top-level
`title` but no `annotations.title`. The directory's content step reads
`ToolAnnotations.title`, and the MCP SDK does not copy one into the other, so
every tool still showed "Missing title annotation". Tool results in connector
mode also still named other tools ("Use strale_execute ...", "Use
strale_search to find valid slugs", "Call strale_search ...").

## What changed (connector mode only)

- `packages/mcp-server/src/tools.ts`
  - `ann(title, hints)` puts `title` inside `annotations` when
    `opts.connector` is true; the broad `/mcp` and the npm package keep their
    annotations unchanged.
  - Search results drop `tip` in connector mode (typeahead and local paths).
  - The excluded-tool refusal (`strale_execute`, by capability and by bundle)
    says the tool is not offered here and that the catalogue search lists the
    ones that are, without naming a tool.
  - Trust profile "not found" ends at the slug in connector mode.
  - Methodology text describes the trust profile and transaction records
    without naming tools.
  - Getting started no longer claims search lists each tool's price: it says
    search lists inputs, and each run's result shows the price charged, never
    above `max_price_cents`.
- `docs/claude-connector.md`, `docs/claude-connector-listing.md`: the same
  correction of the price claim (search shows bundle prices only).
- `apps/api/src/routes/mcp-connector.test.ts`: tests for `annotations.title`
  on all 8 connector tools and none on `/mcp`, and that connector results
  (search on both paths, trust-profile not-found by 404 and by missing entry,
  methodology, getting started, both refusals) carry no `strale_*` name and no
  "Call ..." direction; `/mcp` keeps its tip.

## Verification

- Fail-before: the 4 new connector tests failed against the package built from
  origin/main `tools.ts`; pass-after: `mcp-connector.test.ts` 31/31.
- `mcp.test.ts`, `mcp-entry-points.test.ts`, `mcp-conversion.test.ts`,
  `mcp-connector.test.ts`: 54/54. `packages/mcp-server` `tests/tools.test.mjs`:
  3/3. `apps/api` `tsc --noEmit`: clean.
- Broad `/mcp`: `tools/list` and the results of search, methodology, getting
  started and trust profile were dumped through the real route from the
  origin/main build and from this build; the two dumps are byte-identical.
- After merge and deploy: check the live connector `tools/list` for
  `annotations.title` on all 8 tools, then Petter re-runs the directory's
  content capture.

## Superseded branch

`origin/fix/claude-connector-tool-metadata` (f680553d, from an Antigravity
session on 2026-12-18) made the same title change on a base before #1125 and
conflicts with main in `tools.ts` and the connector test. This change covers
it; that branch should not be merged. Deleting it is Petter's call.

## Open founder question

Single-tool prices are hidden in discovery (search) under DEC-20260304-A
("hide component prices"), while `GET /v1/capabilities` shows every price
publicly. In the connector a user therefore sees a tool's price only after a
run (capped by `max_price_cents`, default EUR 2.00, and the EUR 5/hour
connector key limit). Whether the connector search should show single-tool
prices is Petter's decision; this change does not alter the price display.
