# composio-strale

> **Maintenance only (frozen 2026-10-29).** This package keeps working and
> gets fixes for breakage, but no new features. For new work, connect to the Strale MCP server at `https://api.strale.io/mcp?src=pypi-readme`, which any MCP client can use.

[Composio](https://composio.dev) integration for [Strale](https://strale.io?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) — available pay-per-call tools as Composio local tools.

## Install

```bash
pip install composio-strale
```

Tested with `composio` 0.20 to 0.37 (Python 3.10 or later; `composio` 0.28 and newer need 3.11). It uses Composio's local tools, which Composio calls experimental and may change.

## Quick start

You need a Composio API key (`COMPOSIO_API_KEY`) and a Strale API key.

```python
from composio import Composio
from composio_strale import strale_tools

composio = Composio()
session = composio.create(
    user_id="user_1",
    experimental={"local_tools": strale_tools(composio, api_key="sk_live_...")},
)

# Find a tool, with its price and inputs (free)
found = session.execute("STRALE_SEARCH", arguments={"query": "sanctions screening"})
tool = found.data["capabilities"][0]  # sanctions-check
print(tool["price_cents"], tool["input_fields"])

# Run it, paid from your Strale wallet. max_price_cents approves the price search showed.
result = session.execute(
    "STRALE_EXECUTE",
    arguments={
        "capability_slug": tool["slug"],
        "inputs": {"name": "Acme Corp"},
        "max_price_cents": tool["price_cents"],
    },
)
print(result.data)
```

With `composio` 0.20 to 0.31, write `custom_tools` instead of `local_tools`: those versions ignore the new name. `strale_tools` warns when it finds one of them.

## Use with an agent

`session.tools()` includes the Strale tools next to Composio's own. This example also needs `OPENAI_API_KEY`, and reads the Strale key from `STRALE_API_KEY`.

```python
from composio import Composio
from composio_strale import strale_tools
from openai import OpenAI

composio = Composio()
session = composio.create(
    user_id="user_1",
    experimental={"local_tools": strale_tools(composio)},
)

response = OpenAI().chat.completions.create(
    model="gpt-4o",
    tools=session.tools(),
    messages=[{"role": "user", "content": "Run a sanctions check on 'Acme Corp'"}],
)
results = composio.provider.handle_tool_calls(session=session, response=response)
```

## What's included

Three local tools. In `session.tools()` their names start with `LOCAL_`, for example `LOCAL_STRALE_SEARCH`; `session.execute()` takes either name.

| Tool | Description |
|------|-------------|
| `STRALE_SEARCH` | Find a tool by what it does, with its price per call in euro cents and the inputs it takes |
| `STRALE_EXECUTE` | Run one tool and return its result; paid tools spend money from your Strale wallet |
| `STRALE_BALANCE` | Show how much money is left in that wallet |

## Who approves the price

A paid tool runs only when its price was approved before the call, in one of two ways:

- **By the agent, per call:** it sends the price it accepts as `max_price_cents`, in euro cents.
- **By you, beforehand:** `strale_tools(composio, max_price_cents=50)` approves every call up to that price, at most 2000 (€20.00). No call can cost more, whatever the agent sends.

Without either, `STRALE_EXECUTE` runs free tools only. For a paid tool it answers with the price, and nothing is charged. Free tools are free within your account's monthly free calls; after that they cost their listed price and need the same approval.

## Timeouts and slow tools

`STRALE_EXECUTE` waits up to 65 seconds. After a timeout, a lost connection or an answer that does not come from Strale, such as a gateway error, the call may still have run and been charged. The error then returns an `idempotency_key`: call again with the same inputs and that key to collect the result without a second charge. Exception: posts written by other people, such as those `hacker-news-search` returns, are sent once and not kept, so a repeat returns only a record of the call.

Slow tools, such as `document-ocr`, are paid for up front and answer with `status: "executing"` and an `idempotency_key`: call again with the same inputs and that key after a few seconds to collect the result.

## Moving from 0.1.x

`register_strale_tools(composio, api_key=...)` and `StraleToolkit(...).register(composio)` are gone. Pass `strale_tools(composio, api_key=...)` to `composio.create(...)` as in the quick start, and run the tools through that session. Agents now see the names with `LOCAL_` in front.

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
