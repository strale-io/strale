# Connector tool descriptions for the directory compliance step

Intent: make the Claude connector's tool descriptions pass the claude.ai MCP
Directory compliance check ("Tool descriptions contain no instructions about
model behavior, other tools, or external instruction sources").

## What changed

- `packages/mcp-server/src/tools.ts`: in connector mode (`opts.connector`),
  strale_ping, strale_execute, strale_balance, strale_trust_profile,
  strale_getting_started and strale_transaction now only say what the tool
  does. Parameter texts for strale_execute (slug, inputs), strale_search
  (category, no web3) and strale_transaction no longer name other tools.
  The npm package and the broad `/mcp` keep their text unchanged, so no
  strale-mcp publish is needed for this.
- `apps/api/src/routes/mcp-connector.test.ts`: "connector descriptions only
  describe the tool" checks every connector tool and parameter description
  for other tool names, URLs or endpoints, call-this or call-first wording,
  and unusual characters. It fails on the old text (strale_ping first) and
  passes on the new.

## Before the founder ticks box 4

After merge and deploy, fetch tools/list from
`https://api.strale.io/mcp/connector` and confirm the live descriptions match.
The other five boxes were checked against production on 2026-12-18 (no crypto
tools, no media generation, docs and privacy pages live).

## Next

Petter submits the directory form (founder ask D4, bus #6492179099).
