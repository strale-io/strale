# Strale

Pay-per-call tools for AI agents — one API key or an x402 wallet. MCP server, REST API, TypeScript and Python SDKs.

[![strale MCP server](https://glama.ai/mcp/servers/strale-io/strale/badges/card.svg)](https://glama.ai/mcp/servers/strale-io/strale)

[![npm](https://img.shields.io/npm/v/strale-mcp?label=strale-mcp)](https://www.npmjs.com/package/strale-mcp)
[![npm](https://img.shields.io/npm/v/straleio?label=straleio)](https://www.npmjs.com/package/straleio)
[![PyPI](https://img.shields.io/pypi/v/straleio?label=straleio%20PyPI)](https://pypi.org/project/straleio/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![strale.io](https://img.shields.io/badge/strale.io-live-green)](https://strale.io?src=gh-readme&utm_source=gh-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)

## What Strale is

Strale is a capability marketplace for AI agents. Agents call `strale.do()`
at runtime to reach tools — company registry lookups,
compliance checks, financial validation, Web3 security, and more — plus
bundled solutions for multi-step workflows like a full KYB check or company
due diligence, instead of the agent's own code hardcoding integrations and
managing credentials for every data source it might need.

Each tool page lists inputs, output fields, price, limitations and source.
Testing modes vary by tool. Read the current catalogue, free-tier list and
country coverage from [platform facts](https://api.strale.io/v1/platform/facts).

## How to use it

### Try it now: no key, no signup

Free-tier tools run without an API key (IP-based monthly allowance):

```bash
curl -X POST https://api.strale.io/v1/do \
  -H "Content-Type: application/json" \
  -d '{"capability_slug": "iban-validate", "inputs": {"iban": "SE3550000000054910000003"}}'
```

Other free tools are listed in `free_tier_slugs` at
[`/v1/platform/facts`](https://api.strale.io/v1/platform/facts). Paid tools need
an API key (`Authorization: Bearer sk_live_...`) or an x402 payment. With a key,
the free tools have a monthly allowance per account instead; each call after it
costs the tool's price, and is refused uncharged if `max_price_cents` is lower.

### MCP server (recommended: no install)

No key needed to connect; free-tier tools run as is. For Claude Code
(`.mcp.json`) and Cursor (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "strale": {
      "type": "http",
      "url": "https://api.strale.io/mcp?src=gh-readme"
    }
  }
}
```

For paid tools, optionally add your real key to the same entry (leave the
`headers` block out until you have one: a made-up `sk_live_...` value is
refused with "Invalid API key", even for free tools):

```json
"headers": { "Authorization": "Bearer <your sk_live_ key>" }
```

In Claude Desktop, add `https://api.strale.io/mcp?src=gh-readme` as a custom
connector under Settings → Connectors instead. In Cline, use
`"type": "streamableHttp"`. Any other MCP client that supports Streamable
HTTP works with the same address. For local stdio instead, or the full tool
surface, see [`packages/mcp-server/README.md`](packages/mcp-server/README.md).

### TypeScript SDK

```bash
npm install straleio
```

```typescript
import { Strale } from "straleio";

const strale = new Strale({ apiKey: process.env.STRALE_API_KEY! });
const result = await strale.do({
  capability_slug: "vat-validate",
  inputs: { vat_number: "DE811128135" },
  max_price_cents: 10, // most you will pay for this call, in EUR cents
});
console.log(result.output, result.price_cents);
```

Full reference: [`packages/sdk-typescript/README.md`](packages/sdk-typescript/README.md).

### Python SDK

```bash
pip install straleio
```

```python
import os

from straleio import DoRequest, Strale

strale = Strale(api_key=os.environ["STRALE_API_KEY"])
result = strale.do(DoRequest(
    capability_slug="vat-validate",
    inputs={"vat_number": "DE811128135"},
    max_price_cents=10,  # most you will pay for this call, in EUR cents
))
print(result.output, result.price_cents)
```

Full reference: [`packages/sdk-python/README.md`](packages/sdk-python/README.md).

### Get started without an API key

A subset of capabilities (email/IBAN/crypto-address validation, DNS lookup,
JSON repair, URL-to-markdown, and more) work with no signup, no API key, and
no wallet — only an IP-based monthly allowance. Read the current list from
`GET /v1/platform/facts` (`free_tier_slugs`), not from a number in this
file. Get a key at [strale.io](https://strale.io?src=gh-readme&utm_source=gh-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) when
you need the rest of the catalog; trial eligibility is determined at signup.

### Framework integrations

| Package | Registry | Description |
| --- | --- | --- |
| [`strale-mcp`](https://www.npmjs.com/package/strale-mcp) | npm | MCP server — the full capability catalog via Claude, Cursor, any MCP host |
| [`straleio`](https://www.npmjs.com/package/straleio) | npm | TypeScript/JavaScript SDK |
| [`straleio`](https://pypi.org/project/straleio/) | PyPI | Python SDK |
| [`langchain-strale`](https://pypi.org/project/langchain-strale/) | PyPI | LangChain toolkit (`StraleToolkit`) |
| [`crewai-strale`](https://pypi.org/project/crewai-strale/) | PyPI | CrewAI integration — drop-in BaseTools for agents (maintenance only) |
| [`composio-strale`](https://pypi.org/project/composio-strale/) | PyPI | Composio integration — custom actions (maintenance only) |

Each package's own README is the reference for that integration; this file
only points at them. Maintenance-only packages get fixes but no new features;
for new work, connect any MCP client to `strale-mcp`. The former
`strale-semantic-kernel` package is deprecated and no longer listed. Every distribution PR against an external framework
repo, and every publish of one of these packages, follows
`docs/governance/protocols/DISTRIBUTION_PR_INTEGRITY.md` — a package claiming framework-native
integration is verified against the published artefact, not the source
tree, before the claim ships.

### Web3

Web3 capabilities (wallet balance, age and transaction lookups, ENS
resolution, gas prices, EU MiCA VASP checks, the fear and greed index)
and bundled solutions for on-chain agents are available via the x402
payment protocol — pay per call with USDC on Base mainnet, no signup
required. Not every capability is x402-eligible; read the live, dynamic
subset from:

```
GET https://api.strale.io/x402/catalog?src=gh-readme
GET https://api.strale.io/.well-known/x402.json
```

### Testing and source context

Testing modes vary by tool. Inspect current availability, test mode and
last-tested time in public test signals, and read limitations and sources in
the catalogue before use.

```
GET https://api.strale.io/v1/capabilities/vat-validate
```

Every capability publishes its limitations honestly, including coverage
gaps. Methodology: [strale.io/security](https://strale.io/security?src=gh-readme&utm_source=gh-readme&utm_medium=listing&utm_campaign=distribution-d0-d1).

### IDE rules for safe data handling

Drop these into your project to give your coding agent security guidance
for trust-sensitive data (IBANs, company registries, sanctions, PII):

- **Cursor:** [`docs/ide-rules/strale-compliance.mdc`](docs/ide-rules/strale-compliance.mdc) → `.cursor/rules/`
- **Windsurf:** [`docs/ide-rules/strale-compliance.windsurfrules`](docs/ide-rules/strale-compliance.windsurfrules) → project root, or `.windsurf/rules/` as `.md`
- **Claude Code:** the snippet at [`docs/claude-md-snippet.md`](docs/claude-md-snippet.md) → your project's `CLAUDE.md`

These prevent the most common vibe-coding vulnerabilities: client-side IBAN
validation, hardcoded API keys, missing provenance metadata, and direct
registry scraping.

### Agent Skills & code examples

- **[Agent Skills](https://github.com/strale-io/agent-skills)** — `SKILL.md` files for Claude Code, Cursor, Copilot, and Codex. Copy `skills/strale/` into `.claude/skills/`, `.github/skills/`, or `.cursor/skills/`.
- **[`examples/`](examples/README.md)** — LangChain, Claude Agent SDK, x402, Clay and MCP examples in this repository.

### More

- [strale.io](https://strale.io?src=gh-readme&utm_source=gh-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) — homepage and sign-up
- [strale.io/docs](https://strale.io/docs?src=gh-readme&utm_source=gh-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) — API reference
- [strale.io/pricing](https://strale.io/pricing?src=gh-readme&utm_source=gh-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) — pricing
- [scan.strale.io](https://scan.strale.io) — Beacon, a free agent-readiness scanner
- [api.strale.io/mcp](https://api.strale.io/mcp?src=gh-readme) — MCP endpoint (Streamable HTTP)
- [Examples](https://github.com/strale-io/strale-examples) — copy-paste examples for every integration

## How the code is organised

```
strale/
├── apps/api/          Hono API server: routes, capability executors,
│                       Drizzle schema + queries, Stripe/matching/auth
│                       helpers. drizzle/ holds the migration history.
├── packages/           Published SDKs and framework integrations (see the
│                       table above) plus internal workspace packages.
├── manifests/          One YAML file per live capability: pricing, data
│                       source, field-reliability declarations, test
│                       fixtures. The onboarding pipeline
│                       (apps/api/scripts/onboard.ts) is the only
│                       sanctioned way a capability enters the system —
│                       see docs/governance/protocols/
│                       CAPABILITY_ONBOARDING.md.
├── design/             Design tokens as data (colors, type, spacing) —
│                       one active file per surface, candidates carry a
│                       status, promotion is a decision plus a file swap.
├── config/              Cross-cutting configuration as data, e.g. the
│                       environment-variable manifest every process.env
│                       read is registered against.
└── scripts/            Repo-root tooling: the checkers behind every
                        `npm run *:check` script, the session-handoff
                        gate, and one-off operator scripts.
```

`apps/api/scripts/` and `apps/api/src/capabilities/` carry the same idea at
capability-authoring scope — read
`docs/governance/protocols/CAPABILITY_ONBOARDING_PIPELINE.md` before writing a new executor.

## How the company runs the repository

**Where truth lives.** Product, state, and roadmap truth is migrating from
Notion into this repository (`docs/project/`), but the migration is not
complete: `docs/project/START-HERE.md` and the rest of `docs/project/` are
explicitly **candidates** (`authority_active: false`) until a founder-
confirmed cutover. Until then, Notion (Project Home, the To-do & Build
Plan, the Decisions DB) is authoritative, as
`docs/governance/protocols/NOTION_AND_SESSION_CLOSE.md` says. The rules and the
list of active decisions are already here: `docs/governance/protocols/` and
`docs/decisions/ACTIVE.md`. `docs/README.md` indexes every `docs/`
subtree with its current authority status; `docs/project/STRUCTURE.md`
records exactly where the repo's layout still deviates from the migration's
target and why.

**Where work in flight lives.** Multi-batch work is tracked in
`docs/programs/` (start at `docs/programs/README.md`): each program has a
`PROGRAM.md` with a "Resume here" section and a machine-checked
`tracks.yaml`. A session resuming a program reads only those two files and
follows their pointers — chat history is never required.

**How sessions work.** `AGENTS.md` is the short instruction file for both
Claude Code and Codex; `CLAUDE.md` imports it and adds Claude-only notes. Its
reading map says which rule file to read before which task. Every session ends through a handoff gate
(`scripts/handoff/handoff-check.mjs`, installed as a git hook) that refuses
to let a session leave uncommitted work, an unpushed branch, a stale
worktree, or code changes with no resume surface for the next session.
Batch work happens in an isolated `git worktree`, never the shared primary
checkout — see `WORKTREES.md`.

**What CI checks, by category, not by exhaustive list** (see
`.github/workflows/ci.yml` for the exact, current set): an ephemeral-
Postgres integration lane for money- and audit-chain-critical behavior;
typecheck and lint across `apps/api` and every published package; capability
manifest structural and fixture-consistency gates; framework-package
integrity (a published `*-strale` package must contain real code from the
framework it claims to integrate with); a family of content-as-data
registers, each with its own checker and generated index — research
(`docs/research/`), design tokens (`design/`), the environment-variable
manifest (`config/`), the model-id registry, the public claims register
(`docs/company/claims.yaml`), program track registers
(`docs/programs/*/tracks.yaml`), and this repository's own `docs/`
structure (`docs:check`, `archive:index -- --check`); and the session-
handoff gate itself. Every one of these checkers plants a failure case in a
throwaway fixture and proves it fails before the fix — see
`docs/company/LESSONS.md` family F5.

## Where history lives

`archive/` holds closed, historical, and superseded material — see
`archive/README.md` for what each subtree holds, generated (with hand-
written prose above it) by `npm run archive:index`. `handoff/` holds one
file per session's end-of-session record; `handoff/README.md` is a
generated, reverse-chronological index of all of them by date and stated
intent. Neither directory is required reading to resume work — the program
register and `docs/project/START-HERE.md` are.

## License

MIT
