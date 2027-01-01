# strale-capabilities

Local catalog of available [Strale](https://strale.io?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1) capabilities — IBAN validation, VAT checks, company data across supported countries, sanctions screening, SSL certificate checks, and more.

Use this package to explore the Strale capability catalog offline, build tool selectors, or integrate capability metadata into your AI agent setup.

## Installation

```bash
npm install strale-capabilities
```

## Usage

```js
const strale = require("strale-capabilities");

// Total count
console.log(strale.totalCount); // size of the snapshot this release was built from

// Find by slug
const iban = strale.find("iban-validate");
console.log(iban.name);        // "IBAN Validation"
console.log(iban.price_cents); // catalogue price; free-tier tools cost it only after your monthly free calls

// Filter by category
const compliance = strale.byCategory("compliance");
console.log(`${compliance.length} compliance capabilities`);

// Keyword search
const vatTools = strale.search("VAT");
vatTools.forEach((c) => console.log(`  ${c.slug} — ${c.description}`));

// All categories
console.log(strale.categories);
```

## API

| Export | Type | Description |
|--------|------|-------------|
| `capabilities` | `Capability[]` | Full array of all capabilities |
| `categories` | `string[]` | All category slugs |
| `totalCount` | `number` | Total capability count |
| `generatedAt` | `string` | ISO timestamp of catalog snapshot |
| `find(slug)` | `Capability \| null` | Find capability by slug |
| `byCategory(category)` | `Capability[]` | Filter by category |
| `search(query)` | `Capability[]` | Keyword search in name/description/slug |

### Capability Shape

```ts
interface Capability {
  slug: string;          // e.g. "iban-validate"
  name: string;          // e.g. "IBAN Validation"
  description: string;   // What it does
  category: string;      // e.g. "validation"
  price_cents: number;   // Catalogue price in EUR cents (free-tier tools carry one too)
  input_schema: object;  // JSON Schema for inputs
}
```

## Categories

| Category | Examples |
|----------|----------|
| **compliance** | sanctions-check, pep-check, adverse-media-check |
| **validation** | iban-validate, vat-validate, vat-format-validate, lei-lookup, swift-validate |
| **financial** | exchange-rate |
| **web-intelligence** | ssl-check, dns-lookup |
| **web-scraping** | url-to-markdown |
| **data-extraction** | pdf-extract, web-extract, npm-package-info, github-repo-compare |
| **security** | header-security-check, cve-lookup |
| **monitoring** | uptime-check, port-check, ssl-certificate-chain, redirect-trace |

Full list at [strale.io/tools](https://strale.io/tools?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1).

## Using Capabilities

This package is a **catalog** — it tells you what's available. To actually _execute_ capabilities, use:

- **[strale-mcp](https://www.npmjs.com/package/strale-mcp)** — MCP server for Claude, Cursor, Windsurf
- **[straleio](https://pypi.org/project/straleio/)** — Python SDK
- **REST API** — `POST https://api.strale.io/v1/do?src=npm-readme`
- **MCP endpoint** — `https://api.strale.io/mcp?src=npm-readme` (Streamable HTTP)

## Free Tier

These free-tier capabilities work without an API key, within a monthly per-IP allowance (with a key: per account, then the normal price): `email-validate`, `dns-lookup`, `json-repair`, `url-to-markdown`, `iban-validate`.

## How tools are tested

Testing modes vary by tool. Inspect current test signals, source context and limitations before use. See [strale.io/security](https://strale.io/security?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1).

## Regenerating the Catalog

```bash
npm run generate
```

Fetches the latest capabilities from the Strale API and writes `capabilities.json`.

## Links

- [Homepage](https://strale.io?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- [Documentation](https://strale.io/docs?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- [Capabilities](https://strale.io/tools?src=npm-readme&utm_source=npm-readme&utm_medium=listing&utm_campaign=distribution-d0-d1)
- [GitHub](https://github.com/strale-io/strale)
- [MCP Server Card](https://api.strale.io/.well-known/mcp.json)
