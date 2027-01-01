# straleio-langchain

A [LangChain](https://js.langchain.com) tool for [Strale](https://strale.io?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1): give a LangChain agent one tool that can call Strale's pay-per-call tools with your Strale API key.

`StraleFallbackTool` extends LangChain's `Tool` class (from `@langchain/core/tools`) and calls Strale through the [`straleio`](https://www.npmjs.com/package/straleio) client. It does nothing else: one class and its options type (`StraleFallbackToolOptions`).

## Install

```bash
npm install straleio-langchain straleio @langchain/core
```

## Use

```typescript
import { StraleFallbackTool } from "straleio-langchain";

const strale = new StraleFallbackTool({
  apiKey: process.env.STRALE_API_KEY!, // from strale.io/signup
  maxPrice: 0.5, // EUR per call; default 2.00
});

// Hand it to any LangChain agent that accepts a Tool.
const tools = [strale];
```

The agent describes what it needs in plain language, for example `validate VAT number SE556703748501`. Strale matches a tool, runs it and returns JSON with `capability_used`, `price_cents`, `output` and `provenance` (the source and fetch time). A failed call returns `{ "error": true, "error_code", "message" }` instead of throwing.

Every call carries an idempotency key. When it is unclear whether a call was charged (a timeout, a lost connection, a gateway error), the answer also has `idempotency_key` and says so. Send the same text again and add this line at the end, with that key, to collect the result without a second charge:

```text
validate VAT number SE556703748501
idempotency_key: 1b4e28ba-2fa1-41d2-883f-b9a761bde3fb
```

This works for 90 days, or until you delete the transaction or close the account. Exception: posts written by other people, such as those `hacker-news-search` returns, are sent once and not kept, so a repeat returns only a record of the call. The tool's description tells the agent this.

The line must be a line of its own. It may also have quotes, backticks or brackets around it, `=` instead of `:`, or capitals. These texts are not sent, because they could be a repeat that would be charged again; the answer is an `invalid_request` error, and nothing is charged:

- a text with the word idempotency or idempotent, without that line
- a text whose last line is only such a key, alone or after a short label (in a text of one line, a label with a colon or the like)
- a text with such a key right after the word "key" near its end

If your text is a new task, reword it, or add the line `idempotency_key: none` at the end.

## Options

| Option | Meaning |
|---|---|
| `apiKey` | Your Strale API key (required). |
| `maxPrice` | The most one call may cost, in EUR. The call is refused above it. Default 2.00. |
| `capabilitySlug` | Always use this tool instead of matching the task. The input text is sent as its `task` input. |
| `baseUrl` | Override the API address. |

Calls are paid per call from your Strale balance. Free tools are free within your account's monthly free calls; after that they are charged too, under the same `maxPrice`. Tool inputs, output fields and prices are listed at [strale.io/tools](https://strale.io/tools?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1).

The requests carry the header `X-Strale-Client: straleio-langchain/<version>`, so Strale can tell which integration a call came from.

For Python, see [`langchain-strale`](https://pypi.org/project/langchain-strale/). To use Strale from any MCP client instead, see [`strale-mcp`](https://www.npmjs.com/package/strale-mcp).

## Licence

MIT, Moonlighter AB.
