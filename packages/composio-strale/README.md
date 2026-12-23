# composio-strale

> **Maintenance only (frozen 2026-10-29).** This package keeps working and
> gets fixes for breakage, but no new features. For new work, connect to the Strale MCP server at `https://api.strale.io/mcp?src=pypi-readme`, which any MCP client can use.

[Composio](https://composio.dev) integration for [Strale](https://strale.io?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) — available pay-per-call tools as Composio custom tools.

## Install

```bash
pip install composio-strale
```

Works with `composio` 0.11 to 0.13. Composio 0.14 removed the custom-tool registration this package uses, so installing it next to a newer `composio` makes pip replace that with 0.13. To keep a newer `composio`, connect to the MCP server above instead.

## Quick start

```python
from composio import Composio
from composio_strale import register_strale_tools

composio = Composio()
register_strale_tools(composio, api_key="sk_live_...")

# Search for capabilities
result = composio.tools.execute(
    user_id="default",
    slug="STRALE_SEARCH",
    arguments={"query": "sanctions screening"},
)

# Execute a capability
result = composio.tools.execute(
    user_id="default",
    slug="STRALE_EXECUTE",
    arguments={
        "capability_slug": "sanctions-check",
        "inputs": {"name": "Acme Corp"},
    },
)
```

## Use with an agent

Install the OpenAI provider at the matching version first: `pip install "composio-openai<0.14"`.

```python
from composio import Composio
from composio_openai import OpenAIProvider
from composio_strale import register_strale_tools

composio = Composio(provider=OpenAIProvider())
register_strale_tools(composio)

tools = composio.tools.get(
    user_id="default",
    tools=["STRALE_SEARCH", "STRALE_EXECUTE", "STRALE_BALANCE"],
)

from openai import OpenAI
client = OpenAI()
response = client.chat.completions.create(
    model="gpt-4o",
    tools=tools,
    messages=[{"role": "user", "content": "Run a sanctions check on 'Acme Corp'"}],
)
```

## What's included

Three custom tools:

| Tool | Description |
|------|-------------|
| `STRALE_SEARCH` | Search available capabilities by keyword or category |
| `STRALE_EXECUTE` | Execute any capability with structured input |
| `STRALE_BALANCE` | Check your wallet balance |

`STRALE_EXECUTE` waits up to 65 seconds. After a timeout or a lost connection the call may still have run, so the error returns an `idempotency_key`: call again with the same inputs and that key to collect the result without a second charge.

## Get an API key

Sign up at [strale.io](https://strale.io?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) — trial eligibility is determined at signup.

## x402 pay-per-use access

Eligible Strale tools are also available via [x402](https://x402.org) — the HTTP-native payment protocol for AI agents. Pay per request with USDC on Base mainnet. No signup or API key needed.

- Catalog: https://api.strale.io/x402/catalog?src=pypi-readme
- Protocol: USDC on Base (eip155:8453)
- Discovery: https://api.strale.io/.well-known/x402.json

## Resources

- [Documentation](https://strale.io/docs?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- [Examples](https://github.com/strale-io/strale-examples)
- [Pricing](https://strale.io/pricing?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- [How tools are tested](https://strale.io/security?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
