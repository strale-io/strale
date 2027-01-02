# Strale extension for Gemini CLI

Connects Gemini CLI to [Strale](https://strale.io?src=gemini-cli), a library of
pay-per-call tools for agents: company records, EU VAT and IBAN checks,
sanctions and PEP screening, and web page reading.

## Install

```bash
gemini extensions install https://github.com/strale-io/strale-gemini-extension
```

Gemini CLI asks for a Strale API key. Leave it empty to use search and the free
tools. To add a key later:

```bash
gemini extensions config strale STRALE_API_KEY
```

Get a key at [strale.io/signup](https://strale.io/signup?src=gemini-cli).

## What it adds

One MCP server, Strale's hosted one at `https://api.strale.io/mcp`. Nothing else
is installed. The agent finds a tool with `strale_search`, which shows its price
and inputs, and runs it with `strale_execute`. A paid call is refused when it
costs more than the `max_price_cents` the agent sends.

Try: "Use Strale to check the IBAN DE89 3704 0044 0532 0130 00." It is free.

## Links

- Documentation: https://strale.io/docs/mcp
- Privacy: https://strale.io/privacy
- Terms: https://strale.io/terms
