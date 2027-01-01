# crewai-strale

> **Maintenance only (frozen 2026-10-29).** This package keeps working and
> gets fixes for breakage, but no new features. CrewAI can load MCP servers directly (`MCPServerAdapter` in `crewai-tools`); for new work, connect it to the Strale MCP server at `https://api.strale.io/mcp?src=pypi-readme`.

[Strale](https://strale.io?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) capabilities as CrewAI tools. Company data, VAT validation, web page reading, compliance checks, and more — available to your CrewAI agents with a single import.

## Install

```bash
pip install crewai-strale
```

## Quick start

```python
from crewai_strale import StraleToolkit

toolkit = StraleToolkit(api_key="sk_live_...")
tools = toolkit.get_tools()  # available capabilities + search & balance tools
```

## Filter by category

```python
tools = toolkit.get_tools(categories=["finance", "compliance"])
```

## Use with CrewAI

```python
from crewai import Agent, Task, Crew
from crewai_strale import StraleToolkit

toolkit = StraleToolkit(api_key="sk_live_...")
tools = toolkit.get_tools()

researcher = Agent(
    role="Business Analyst",
    goal="Research and validate European companies",
    backstory="Expert in EU business data and compliance",
    tools=tools,
)

task = Task(
    description="Validate VAT number SE556703748501 and look up the company",
    agent=researcher,
    expected_output="Company details with VAT validation status",
)

crew = Crew(agents=[researcher], tasks=[task])
result = crew.kickoff()
```

## What's included

Each Strale capability becomes a CrewAI `BaseTool` with:

- **name** — capability slug (e.g. `vat-validate`, `uk-company-data`)
- **description** — what it does + price in EUR
- **args_schema** — Pydantic model generated from the capability's input schema
- **_run()** — calls the Strale API

Plus two meta-tools:

- **strale_search** — discover capabilities by keyword
- **strale_balance** — check your wallet balance

## Solutions (KYB & Invoice Verify)

Strale also offers bundled solutions such as KYB Essentials, KYB Complete and
Invoice Verify. This toolkit does not include them: its tools are single
capabilities, and `strale_search` searches capabilities only. List solutions
with `GET https://api.strale.io/v1/solutions` and run one with
`POST /v1/solutions/{slug}/execute`, or connect CrewAI to the Strale MCP server,
whose `strale_execute` runs solutions too.

## When a call ends without a result

After a timeout, a lost connection or an answer that does not come from Strale,
such as a gateway error, a paid call may still have run and been charged. The
tool then returns an `idempotency_key` and says so. Every paid tool takes an
optional `idempotency_key`: call it again with the same inputs and that key to
collect the result without a second charge. A slow tool that is still running
returns its key in the same way. A key works for 90 days, or until you
delete the transaction or close the account.

Exception: posts written by other people, such as those `hacker-news-search`
returns, are sent once and not kept, so a repeat returns only a record of the
call.

## Get an API key

Sign up at [strale.io](https://strale.io?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) — trial eligibility is determined at signup.

---

## Try for Free

`StraleToolkit` always needs an API key. With a key, these free-tier
capabilities are free within your account's monthly allowance. After that each
is charged at its normal price, which the tool sends as its maximum:

- `email-validate` — verify email deliverability
- `dns-lookup` — DNS record lookup
- `json-repair` — fix malformed JSON
- `url-to-markdown` — convert any URL to markdown
- `iban-validate` — validate international bank account numbers

They also run with no key or signup (within a monthly per-IP allowance) when
called over the REST API or the Strale MCP server directly; the current list is
`free_tier_slugs` in [`/v1/platform/facts`](https://api.strale.io/v1/platform/facts).

For all available capabilities, [sign up](https://strale.io/signup?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) for paid access; trial eligibility is determined at signup.

## Using Strale in agent system prompts

Add this to your CrewAI agent's backstory or system prompt for automatic capability routing:

```
When you need to verify a business, validate an IBAN or VAT number, screen
against sanctions/PEP lists, extract data from a URL or document, or check
compliance — use your Strale tools. Call strale_search to find the right
capability, then call it by name. Returns structured JSON with execution metadata.
Coverage and free-tier eligibility are listed in platform facts. Free tier (free
within a monthly allowance): email-validate, dns-lookup, json-repair, url-to-markdown, iban-validate.
```

## x402 pay-per-use access

Eligible Strale tools are also available via [x402](https://x402.org) — the HTTP-native payment protocol for AI agents. Pay per request with USDC on Base mainnet. No signup or API key needed.

- Catalog: https://api.strale.io/x402/catalog?src=pypi-readme
- Protocol: USDC on Base (eip155:8453)
- Discovery: https://api.strale.io/.well-known/x402.json

## Resources

- 📖 [Documentation](https://strale.io/docs?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- 💡 [Examples](https://github.com/strale-io/strale-examples) — copy-paste examples for every integration
- 💰 [Pricing](https://strale.io/pricing?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- 🔍 [How tools are tested](https://strale.io/security?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- 🔒 [Security](https://strale.io/security?src=pypi-readme&utm_source=pypi-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
