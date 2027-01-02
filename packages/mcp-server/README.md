# strale-mcp

MCP server for [Strale](https://strale.io?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) — connects agents to hundreds of pay-per-call tools: company records, screening, validation, web page reading and document extraction. Compatible with Claude, ChatGPT, Cursor, Windsurf, GitHub Copilot, and any MCP client.

The MCP server version reported in the `initialize` response matches the npm package version.

## Installation

```bash
npx strale-mcp
```

Or install globally:

```bash
npm install -g strale-mcp
```

## Architecture

**Meta-tools only**: Instead of registering the entire catalogue as individual tools (which exceeds limits in ChatGPT, Cursor, and Copilot), the server exposes a compact set of discovery and execution tools. Agents discover capabilities via `strale_search`, then execute via `strale_execute`.

At startup, the server fetches the capability catalog and solutions from the Strale API and caches them for search.

## Setup

### 1. Get a Strale API key

Sign up at the Strale API and get your API key (starts with `sk_`).

### 2. Configure your MCP client

There are two ways to connect: **Remote** (no installation needed) or **Local** (stdio transport).

#### Option A: Remote (Streamable HTTP) — Recommended

No installation required. Connect directly to the hosted MCP server.

**One click:** [Add to VS Code](https://vscode.dev/redirect?url=vscode%3Amcp%2Finstall%3F%257B%2522name%2522%253A%2522strale%2522%252C%2522type%2522%253A%2522http%2522%252C%2522url%2522%253A%2522https%253A%252F%252Fapi.strale.io%252Fmcp%2522%257D) · [Add to Cursor](https://cursor.com/install-mcp?name=strale&config=eyJ1cmwiOiJodHRwczovL2FwaS5zdHJhbGUuaW8vbWNwP3NyYz1jdXJzb3IifQ%3D%3D) · [Add to Replit](https://replit.com/integrations?mcp=eyJkaXNwbGF5TmFtZSI6IlN0cmFsZSIsImJhc2VVcmwiOiJodHRwczovL2FwaS5zdHJhbGUuaW8vbWNwP3NyYz1yZXBsaXQifQ%3D%3D)

Each link opens the app with the hosted server filled in, and the app asks before it adds it. No key is included, so you start on the free-tier tools.

**Claude Code** (`.mcp.json`) and **Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "strale": {
      "type": "http",
      "url": "https://api.strale.io/mcp?src=npm-readme"
    }
  }
}
```

**Claude Desktop:** add `https://api.strale.io/mcp?src=npm-readme` as a custom connector under Settings → Connectors. Its config file takes local servers only (Option B).

**Cline** (`cline_mcp_settings.json`): use the JSON above with `"type": "streamableHttp"`.

**Any MCP client supporting Streamable HTTP:**

```
URL:    https://api.strale.io/mcp?src=npm-readme
Auth:   none for free-tier tools; optional `Authorization: Bearer <your sk_live_ key>` for paid tools
```

> **Keys are optional.** The configs above send no key, which is what you want for free-tier tools. To run paid tools, add `"headers": { "Authorization": "Bearer <your sk_live_ key>" }` with a real key. Do not paste a made-up `sk_live_...` placeholder: a value with that prefix is checked as a real key and refused with "Invalid API key", even for free tools.
>
> **Note:** `strale_ping`, `strale_getting_started`, `strale_search`, `strale_methodology`, and `strale_trust_profile` work without an API key. `strale_execute` runs free-tier capabilities without one; paid capabilities and solutions need an API key (or an x402 payment), and `strale_balance` and `strale_execute_batch` require authentication.

#### Option B: Local (stdio transport)

Run the MCP server locally with `npx` (no key needed for free-tier tools; to run paid tools add `"env": { "STRALE_API_KEY": "<your sk_live_ key>" }` to the entry):

**Claude Desktop / Claude Code:**

```json
{
  "mcpServers": {
    "strale": {
      "command": "npx",
      "args": ["-y", "strale-mcp"]
    }
  }
}
```

**Cursor** (`.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "strale": {
      "command": "npx",
      "args": ["-y", "strale-mcp"]
    }
  }
}
```

#### Option C: A narrow server for one job (remote only)

The same backend also serves three focused servers. Each exposes one tool per
capability for its job instead of the search-and-execute meta-tools, and
takes the same `Authorization: Bearer` key:

| Server | URL | Tools |
|---|---|---|
| Company Check | `https://api.strale.io/mcp/company-check` | official business-register lookups by country, LEI, VAT and name screening |
| EU VAT Check | `https://api.strale.io/mcp/eu-vat-check` | VAT number checks, VAT rates, EORI and IBAN checks |
| Web Page Reader | `https://api.strale.io/mcp/web-reader` | a public page as Markdown or text, its links, metadata or requested fields |

The tool list comes from the live catalogue, so a capability that is switched
off is not offered.

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `STRALE_API_KEY` | Yes (for execution) | — | Your Strale API key |
| `STRALE_BASE_URL` | No | `https://api.strale.io` | API base URL |
| `STRALE_MAX_PRICE_CENTS` | No | none | The most one call may cost, in EUR cents, when the call sends no `max_price_cents` of its own. Without it, the limit is the tool's listed price at the moment of the call. Versions up to and including 0.3.1 use `200` (€2.00) when it is not set. In later versions, a free tool past your monthly free calls is charged under it only when the value is something other than `200`. Write whole cents: later versions refuse paid calls that send no maximum when the value is anything else, such as `2.50` |

## Available Tools

### Highlighted: Pre-flight check for paid APIs

Before your agent pays for any external API call, use `paid-api-preflight` to verify the endpoint is live, the SSL is valid, and the payment handshake (L402, x402, or MPP) is properly configured. Returns a simple proceed/caution/avoid recommendation. Price: see the catalogue.

### Example capabilities

| Tool | Description | Price |
|------|-------------|-------|
| `paid-api-preflight` | Verify any paid API endpoint before your agent spends money (L402, x402, MPP) | see catalogue |
| `vat-validate` | Validate EU VAT number via VIES | see catalogue |
| `uk-company-data` | Look up a UK company at Companies House | see catalogue |
| `email-validate` | Verify email deliverability | Free |
| `iban-validate` | Validate international bank account numbers | Free |

### Meta-tools

| Tool | Auth Required | Description |
|------|:---:|-------------|
| `strale_ping` | No | Checks the MCP server is running. Returns server status, tool count, and the capability and solution counts loaded at start. It makes no API call, so it does not show the API is reachable right now. |
| `strale_getting_started` | No | Onboarding guide. Returns free capabilities available without an API key, usage steps, and signup link. |
| `strale_search` | No | Search capabilities and bundles by keyword or category. Returns input fields where available, geography, the price per call in `price_cents` (for a free-tier capability, the price once your account's monthly free calls are used up; `null` only when the price is unknown, which does not mean free) and an explicit `is_free_tier` flag for capabilities. |
| `strale_execute` | No* | Execute any capability or solution by slug. Returns output data, cost, latency, and data provenance; a solution returns its per-step results. Takes an optional `idempotency_key` for retries (see [When no clear answer comes back](#when-no-clear-answer-comes-back)). With `dry_run` set to true it returns the price, runs nothing and charges nothing; version 0.3.1 and older ignore `dry_run`, so there the call runs and is charged. *Free-tier capabilities work without an API key. With one, calls after your account's monthly free calls are charged only when the call sets `max_price_cents`, or you set `STRALE_MAX_PRICE_CENTS` to a value other than `200`. Older versions, 0.3.1 included, send a €2.00 maximum with each call that sets none, so there those calls are charged, and a tool that costs more than €2.00 is refused. A version has the change when its description of `max_price_cents` says that a free tool has no default. Solutions need an API key or an x402 payment. |
| `strale_execute_batch` | Yes | Runs one paid capability over up to 100 inputs in one request, with one quote. Every input is validated first; completed items are charged, failed and unstarted items are not. Takes `max_total_price_cents`, an optional `idempotency_key` and `dry_run`. Not offered by the Claude connector. |
| `strale_methodology` | No | Explains testing modes, source context and transaction retrieval. |
| `strale_trust_profile` | No | Reads current public test results for a tool or bundle: badge, tested flag, recent pass rate and last-tested time where available. Use the catalogue for inputs, limitations and sources. |
| `strale_balance` | Yes | Returns your wallet balance in EUR cents and EUR. |
| `strale_transaction` | No* | Returns a past execution record by transaction ID. *Anonymous free-tier lookups return redacted metadata only. Authenticated callers can read their own retained inputs, outputs, provenance and error details; paid transaction lookup requires authentication. |

The local stdio server does not offer `strale_web3_assurance`; the hosted `/mcp` lists it only when it is enabled on the server.

Search uses the same pricing fields for ordinary search, category filters and local fallback results. `price_formatted` is the display version of `price_cents`; the older `price` field remains as a compatibility alias. Use `is_free_tier` to identify tools with free calls. Anonymous free-tier calls remain subject to the monthly per-IP allowance. Bundle prices are integer EUR cents, or `null` when unavailable.

### When no clear answer comes back

When the connection to Strale is lost, or the answer does not come from Strale, such as a gateway error, a paid call may still have run and been charged. `strale_execute` and `strale_execute_batch` then return an error with an `idempotency_key`. Call the same tool again with the same inputs and that key to collect the result without a second charge. A key works for 90 days, or until you delete the transaction or close the account. If the original call is still running, the answer is `request_in_progress`: wait two seconds and repeat. A slow tool is paid for up front and answers `executing` with the same kind of key: repeat the call with it after a few seconds to get the result.

If your MCP client stops waiting first, it never sees that error or its key. Many clients give up after about 60 seconds, and a bundle or a batch can take longer. Strale's MCP server then remembers the call: when the client makes the same call again while the first one is running, or within 10 minutes after it ended, it gets the first call's answer and nothing is charged again. The call after that is a new one. The hosted server does this for calls with the same credentials at the same address. This has limits. A restart of the server clears it, which for the hosted server includes each release, and it keeps up to 500 unseen answers, fewer when they are large; the hosted server shares that room between all accounts. Once the first call has ended, it works only if the client said in time that it stopped waiting: the current TypeScript and Python MCP SDKs do, version 1 of the Python SDK does not, and a client that gives up just as the answer is sent can be too late.

If your code makes the calls, send your own new, unique `idempotency_key` with each paid call and repeat the call with the same inputs and key. That is safe with every client and server. A new key always starts a new charged call. Use each key for one call only: with the same inputs it returns the earlier result, not a fresh check.

One exception to all of this: posts written by other people, such as those `hacker-news-search` returns, are sent once and not kept by Strale. If that answer does not reach you, a repeat returns a record of the call without the posts. It is not charged again, but to read the posts you need a new call at the normal price. Only the local server, which runs on your own machine, can still hand over an answer your client did not wait for.

## Trust Data

Testing modes vary by tool. Read the current test and availability signals with `strale_trust_profile`; use the catalogue for source context and limitations.

## Solutions (bundled workflows)

Strale offers available solutions that chain multiple capabilities:

- **KYB Essentials** (available countries) — Quick company verification: registry + VAT + sanctions + LEI. About €1.50.
- **KYB Complete** (available countries) — Full compliance: registry, PEP, adverse media, digital presence + risk narrative. From €2.50.
- **Invoice Verify** (available countries) — Fraud detection: company verify, payment validation, sender analysis + risk narrative. From €2.50.

The exact price differs by country; `strale_search` returns it in `price_cents`. Send that price as `max_price_cents`: if the price has gone up since, the call is refused and nothing is charged. Without it, the limit is the listed price at the moment of the call. Versions up to and including 0.3.1 refuse a bundle that costs more than €2.00 until `max_price_cents` is set to its price or more.

```
Agent: strale_search(query: "kyb essentials united kingdom")
→ Returns: kyb-essentials-uk | €1.50 | 4 checks

Agent: strale_execute(slug: "kyb-essentials-uk", inputs: { company_number: "00445790" })
→ Returns: { output: { solution_slug: "kyb-essentials-uk", status: "completed", steps: { ... }, step_count: 4 },
             price_cents: 150, transaction_id: "..." }
```

## Try It

After connecting, ask your agent:

- "Use Strale to validate the email hello@strale.io"
- "Use Strale to check the DNS records for github.com"
- "Search Strale for KYB solutions"
- "Run a KYB check on a UK company"

The first three need no API key. Running a KYB or Invoice bundle needs one.

## Usage Workflow

```
1. strale_ping          → Verify the connection is working
2. strale_search        → Find capabilities matching your needs
3. strale_trust_profile → (Optional) Read current public test and availability signals for a tool or bundle
4. strale_execute       → Run the capability with the required inputs
5. strale_transaction   → (Optional) Retrieve an execution record where accessible for this rail
6. strale_balance       → Check remaining balance
```

### Example

```
Agent: strale_search(query: "uk company")
→ Returns: uk-company-data | price shown in results | Input: company_number or company_name (string)

Agent: strale_execute(slug: "uk-company-data", inputs: { company_number: "00445790" })
→ Returns: { output: { company_name: "TESCO PLC", company_number: "00445790", status: "active", ... },
             price_cents: <catalogue price>, latency_ms: ..., provenance: { source: "api.company-information.service.gov.uk", fetched_at: "..." } }
```

## Development

```bash
# Build
npm run build --workspace=packages/mcp-server

# Run in development (with tsx)
npm run dev --workspace=packages/mcp-server
```

## How it works

1. Server starts and fetches capabilities and solutions from the Strale API
2. The meta-tools are registered: ping, getting_started, search, execute, execute_batch, methodology, trust_profile, balance, transaction
3. Agents use `strale_search` to discover capabilities with input requirements and pricing
4. `strale_execute` sends `POST /v1/do` with `capability_slug` and `inputs` for a capability, and `POST /v1/solutions/{slug}/execute` with `inputs` for a solution
5. The response (output, price, latency, provenance) is returned as structured text
6. Async capabilities (>10s) return a transaction ID for polling
7. Errors (insufficient balance, degraded capability, etc.) are returned with helpful messages

## API Reference

Full API documentation: [strale.io/docs](https://strale.io/docs?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)

How tools are tested: [strale.io/security](https://strale.io/security?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)

## Contributing

Issues and pull requests are welcome. Please open an issue first to discuss significant changes.

Report bugs or request capabilities at: [github.com/strale-io/strale/issues](https://github.com/strale-io/strale/issues)

---

## Try for Free

These free-tier capabilities work without an API key or signup, within a monthly per-IP allowance:

- `email-validate` — verify email deliverability
- `dns-lookup` — DNS record lookup
- `json-repair` — fix malformed JSON
- `url-to-markdown` — convert any URL to markdown
- `iban-validate` — validate international bank account numbers

With an API key your account has its own monthly allowance; each call after it costs the tool's normal price.

For all available capabilities, [sign up](https://strale.io/signup?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) for paid access; trial eligibility is determined at signup.

## x402 pay-per-use access

Eligible Strale tools are also available via [x402](https://x402.org) — the HTTP-native payment protocol for AI agents. Pay per request with USDC on Base mainnet. No signup or API key needed.

- Catalog: https://api.strale.io/x402/catalog?src=npm-readme
- Protocol: USDC on Base (eip155:8453)
- Discovery: https://api.strale.io/.well-known/x402.json

## Resources

- 📖 [Documentation](https://strale.io/docs?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- 💡 [Examples](https://github.com/strale-io/strale-examples) — copy-paste examples for every integration
- 💰 [Pricing](https://strale.io/pricing?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- 🔍 [How tools are tested](https://strale.io/security?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- 🔒 [Security](https://strale.io/security?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)

## License

MIT — see [LICENSE](../../LICENSE)
