# Compliance Check — Claude Agent SDK + straleio SDK

A TypeScript agent on the
[Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) (`claude-sonnet-5`)
that wraps three Strale capabilities as in-process custom tools using the
`straleio` SDK, then prints the full **audit trail** every Strale call
returns — the thing that differentiates Strale from a bare API wrapper: each
transaction carries its own data source, jurisdiction, GDPR basis, and a
shareable audit URL.

## What it does

1. Defines three custom tools (`sanctions_pep_check`, `vat_validate`,
   `company_registry_check`), each calling `strale.do({ capability_slug, inputs })`
   from the `straleio` npm SDK.
2. Registers them on an in-process MCP server via `createSdkMcpServer` +
   `tool()`.
3. Runs a `claude-sonnet-5` agent via `query()` that calls all three tools
   for a given company.
4. Prints the agent's plain-language summary, then the raw audit record
   (`meta.audit`) collected from every underlying transaction.

## Prerequisites

- Node.js 20+
- A Strale API key — sign up at [strale.io/signup](https://strale.io/signup)
  (trial eligibility is determined at signup)
- An Anthropic API key — [console.anthropic.com](https://console.anthropic.com/settings/keys)

## Install

```bash
cd examples/compliance-check-claude-sdk
npm install
cp .env.example .env
# edit .env with your real STRALE_API_KEY and ANTHROPIC_API_KEY
```

## Run

```bash
npm start
# or with your own target:
npx tsx src/agent.ts "Nokia Oyj" 0112038-9 FI01120389
```

## What it prints

One line per tool call, then the agent's summary, then one audit record per
transaction (abridged, `...` marks values that differ per call):

```
[tool call] mcp__strale__company_registry_check {"business_id":"0112038-9"}
[tool call] mcp__strale__vat_validate {"vat_number":"FI01120389"}
[tool call] mcp__strale__sanctions_pep_check {"name":"Nokia Oyj"}

=== SUMMARY ===
...

=== AUDIT TRAIL (3 transactions) ===
[
  {
    "transaction_id": "...",
    "capability": "finnish-company-data",
    "data_source": "...",
    "input_hash": "sha256:...",
    "shareable_url": "https://strale.io/audit/...",
    ...
  },
  ...
]
```

You pay Strale for the three calls from your wallet, at the prices on
[strale.io/tools](https://strale.io/tools), and Anthropic for the agent turn.

## A version gap worth knowing about

`straleio@0.1.2` (the version currently published to npm as of 2026-08) hands
back the raw `/v1/do` wire response — `{ result: {...}, meta: {...} }` — even
though its bundled `.d.ts` types advertise a flat `DoResponse` shape
(`transaction_id`, `output`, ... at the top level). The flattening ships in
the SDK's next release. `src/agent.ts`'s `unwrapOutput()` helper reads either
shape defensively so this example keeps working across both — `meta.audit`
is unaffected either way, since it sits at the top level in both shapes.

## Verified

Ran end-to-end on 2026-08-13 against production `https://api.strale.io`. That run
looked up a Swedish company; the Swedish registry tool is not available now, so
the example uses the Finnish one. The Finnish version is type-checked
(`npx tsc --noEmit`) but has not been run end-to-end yet.
