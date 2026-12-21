# Package Examples & Framework Integrity Audit — 2026-12-21

- **Date:** 2026-12-21 (Europe/Stockholm)
- **Repository:** `strale-io/strale` (fresh clone at `29ed4c81ce34e8568199ca4f00f1a988ea0c79ce`)
- **Branch:** `google/package-examples-audit`
- **Scope:** Report-only audit of all 18 directories in `packages/`, plus repo-level docs (`README.md`, `docs/`) referencing published packages, checked against `docs/governance/protocols/DISTRIBUTION_PR_PREFLIGHT.md`, actual repo source, and currently published npm tarballs / PyPI wheels (read-only registry inspection). No code was modified, no packages were published, and no paid APIs were called.

---

## Executive Summary

1. **`node apps/api/scripts/check-framework-packages.mjs` exits 0** (`6 verified, 4 deprecated/skipped`), but it misses three real gaps:
   - `packages/langchain` (`straleio-langchain`) is not in `FRAMEWORK_RULES` at all.
   - `packages/composio-strale` has **no top-level `composio` import** in source (duck-typed on `composio: Any`) and **zero tests that import or run `composio`**.
   - `packages/crewai-strale` has **zero offline framework tests** (`tests/test_toolkit.py` is 100% skipped without `STRALE_API_KEY`, and one skipped test asserts the wrong return type).
2. **Broken code examples inside `packages/`:**
   - **`packages/mcp-server/README.md`** shows `strale_execute(slug: "kyb-essentials-se", ...)` returning `{ checks, disclaimer }`, but `executeCapability()` sends API-key calls to `POST /v1/do`, which rejects solution slugs with HTTP 400 (`apps/api/src/routes/do.ts:135-147`). The README also contradicts itself on whether `strale_search` returns individual tool prices, omits `strale_execute_batch` from its tool list, and `src/tools.ts:572` tells agents to pass `id` to `strale_transaction` when the schema requires `transaction_id`.
   - **`packages/crewai-strale/README.md`** claims `strale_search` discovers solutions (code only searches `GET /v1/capabilities`) and advertises keyless free-tier usage (code requires `api_key` in `StraleToolkit.__init__` and always sends `Authorization: Bearer`).
   - **`packages/google-adk-strale/DEPRECATED.md`**, **`packages/openai-agents-strale/DEPRECATED.md`**, and **`packages/pydantic-ai-strale/DEPRECATED.md`** all give a replacement `straleio` snippet calling `strale.execute("iban-validate", {...})` — **`Strale.execute()` does not exist** in `straleio` (only `Strale.do(DoRequest(...))`).
   - **`packages/semantic-kernel-strale`** (deprecated on npm at `0.1.4`; repo at `0.1.5`) has a broken `client.execute({ solution: "kyb-essentials-se", ... })` example (`solution` does not exist; `capabilitySlug` is required), claims `strale_search` finds solutions (it does not), has a JSDoc example importing from nonexistent `"@strale/semantic-kernel"`, and does not unwrap `/v1/do`'s `{ result, meta }` response envelope.
   - **`packages/strale-capabilities/README.md`** has stale inline comments claiming `iban-validate` has `name: "IBAN Validate"` and `price_cents: 0` — both repo and published `0.1.2` `capabilities.json` have `name: "IBAN Validation"` and `price_cents: 5`.
3. **Broken SDK examples in repo-level docs (`README.md`, `docs/`):**
   - Root **`README.md`**, **`docs/api-quickstart.md`**, **`docs/claude-md-snippet.md`**, and **`docs/ide-rules/strale-compliance.mdc`** all contain non-working `straleio` (Python and/or TypeScript) snippets: nonexistent default export (`import Strale from "straleio"`), wrong positional or camelCase arguments (`strale.do("eu-vat-validate", ...)` / `capabilitySlug` / missing `DoRequest` / missing `max_price_cents`), nonexistent methods (`dry_run()`, `dryRun()`), nonexistent response field (`matched_capability` instead of `would_execute`), nonexistent `solution` parameter, and nonexistent capability slug `"eu-vat-validate"` (actual slug: `"vat-validate"`).
4. **Published-artifact alignment (`DISTRIBUTION_PR_PREFLIGHT.md` §1 & §2):**
   - Every active npm and PyPI package matches its repo version (`strale-ai-sdk@0.1.0`, `strale-cli@0.1.0`, `straleio-langchain@0.1.2`, `strale-mcp@0.2.13`, `n8n-nodes-strale@1.0.0`, `straleio@0.1.4` npm, `strale-capabilities@0.1.2`, `composio-strale==0.1.6`, `crewai-strale==0.1.5`, `langchain-strale==0.2.0`, `straleio==0.1.5` PyPI). All three yanked PyPI packages (`google-adk-strale`, `openai-agents-strale`, `pydantic-ai-strale`) have 0 non-yanked versions; `strale-semantic-kernel` is deprecated on npm at `0.1.4`.
   - `DISTRIBUTION_PR_PREFLIGHT.md` §2 does not yet list three published npm packages (`strale-ai-sdk`, `strale-cli`, `strale-capabilities`).

---

## Script Output: `check-framework-packages.mjs`

Command run in fresh clone: `node apps/api/scripts/check-framework-packages.mjs` (exit code `0`):

```text
ok    ai-sdk-strale  (import found in packages/ai-sdk-strale/src/index.ts)
ok    composio-strale  (import found in packages/composio-strale/composio_strale/toolkit.py)
ok    crewai-strale  (import found in packages/crewai-strale/crewai_strale/toolkit.py)
skip  google-adk-strale  (DEPRECATED.md present — yanked, forwarding only)
ok    langchain-strale  (import found in packages/langchain-strale/langchain_strale/toolkit.py)
ok    n8n-nodes-strale  (import found in packages/n8n-nodes-strale/credentials/StraleApi.credentials.ts)
skip  openai-agents-strale  (DEPRECATED.md present — yanked, forwarding only)
skip  pydantic-ai-strale  (DEPRECATED.md present — yanked, forwarding only)
skip  semantic-kernel-strale  (DEPRECATED.md present — yanked, forwarding only)
ok    zapier-strale  (import found in packages/zapier-strale/index.js)

framework-packages check: 6 package(s) verified, 4 deprecated (skipped) — every active framework-named package imports from the framework it claims.
```

### Gaps in `check-framework-packages.mjs`
- **Missing rule for `packages/langchain` (`straleio-langchain`):** `FRAMEWORK_RULES` matches `langchain-strale` but omits `packages/langchain`.
- **No test check for most frameworks:** Only `n8n-nodes-strale` is checked for a framework-driving test (`test/node.test.js`). `composio-strale` and `crewai-strale` pass despite lacking offline framework tests.
- **Duck-typed match for `composio-strale`:** The rule accepts `composio.tools.custom_tool` without a top-level `from composio import ...`.

---

## Summary Matrix (All 18 `packages/` Directories)

| Package Dir | Published Name (Registry) | Repo / Published | Preflight List (§2) | Framework Import & Impl | Framework Test | Examples & Docs Status |
|---|---|---|---|---|---|---|
| `ai-sdk-strale` | `strale-ai-sdk` (npm) | `0.1.0` / `0.1.0` | Not listed | Yes (`ai`: `tool()`) | Yes (offline `generateText` loop) | Pass (1 minor snippet nit) |
| `cli` | `strale-cli` (npm) | `0.1.0` / `0.1.0` | Not listed | N/A (CLI) | N/A (offline CLI tests) | Pass |
| `composio-strale` | `composio-strale` (PyPI) | `0.1.6` / `0.1.6` | Approved (frozen) | Partial (duck-typed decorator; no `import composio`) | **No** (mocked registry only) | Exports pass; slug behavior unverified |
| `crewai-strale` | `crewai-strale` (PyPI) | `0.1.5` / `0.1.5` | Approved (frozen) | Yes (`crewai.tools.BaseTool`) | **Skipped offline** (all require `STRALE_API_KEY`; 1 stale assertion) | **Fail** (solutions + keyless claims contradict code) |
| `cursor-plugin` | `strale` (Cursor plugin) | `0.1.0` / N/A | N/A | N/A | None | Minor omission (`strale_execute_batch` not in README table) |
| `google-adk-strale` | `google-adk-strale` (PyPI) | `0.1.1` / yanked | Deprecated/yanked | N/A (source removed) | N/A | **Fail** (`DEPRECATED.md` calls nonexistent `strale.execute()`) |
| `langchain` | `straleio-langchain` (npm) | `0.1.2` / `0.1.2` | Approved (lists `0.1.1`) | Yes (`@langchain/core/tools`: `Tool`) | Yes (offline `tool.invoke()`) | Pass |
| `langchain-strale` | `langchain-strale` (PyPI) | `0.2.0` / `0.2.0` | Approved | Yes (`langchain_core.tools`: `BaseTool`, `BaseToolkit`) | Yes (offline fake chat model + `bind_tools`) | Pass (2 minor doc nits) |
| `mcp-server` | `strale-mcp` (npm) | `0.2.13` / `0.2.13` | Approved (lists `0.2.9`) | N/A (`@modelcontextprotocol/sdk`) | Unit tests mock `registerTool` | **Fail** (broken solution example, price contradiction, `id` vs `transaction_id` hint) |
| `n8n-nodes-strale` | `n8n-nodes-strale` (npm) | `1.0.0` / `1.0.0` | Approved | Yes (`n8n-workflow`: `INodeType`, `ICredentialType`) | Yes (offline `NodeHelpers` + workflow validation) | Pass |
| `openai-agents-strale` | `openai-agents-strale` (PyPI) | `0.1.1` / yanked | Deprecated/yanked | N/A (source removed) | N/A | **Fail** (`DEPRECATED.md` calls nonexistent `strale.execute()`) |
| `pydantic-ai-strale` | `pydantic-ai-strale` (PyPI) | `0.1.1` / yanked | Deprecated/yanked | N/A (source removed) | N/A | **Fail** (`DEPRECATED.md` calls nonexistent `strale.execute()`) |
| `sdk-python` | `straleio` (PyPI) | `0.1.5` / `0.1.5` | Approved | N/A (SDK) | N/A (header test only) | Package README passes; repo docs fail (see below) |
| `sdk-typescript` | `straleio` (npm) | `0.1.4` / `0.1.4` | Approved | N/A (SDK) | N/A (offline unit tests) | Package README passes (minor type nits); repo docs fail (see below) |
| `semantic-kernel-strale` | `strale-semantic-kernel` (npm) | `0.1.5` / `0.1.4` (deprecated) | Deprecated | Unofficial community port (`semantic-kernel`) | **Skipped offline** (never invokes `Kernel`) | **Fail** (broken `solution` arg, wrong `@strale/semantic-kernel` import, un-unwrapped `/v1/do` shape) |
| `skill` | Agent skill (`SKILL.md`) | N/A | N/A | N/A | None | Pass |
| `strale-capabilities` | `strale-capabilities` (npm) | `0.1.2` / `0.1.2` | Not listed | N/A (data catalog) | None | Minor mismatch (README comments vs actual `capabilities.json`) |
| `zapier-strale` | `zapier-strale` (private) | `0.2.0` / unpublished | N/A (unpublished) | Yes (`zapier-platform-core`: `defineApp`, `defineCreate`) | Yes (offline `createAppTester` + `validateApp`) | Pass |

---

## Detailed Findings by Package

### 1. `packages/ai-sdk-strale` (`strale-ai-sdk`, npm `0.1.0`) — PASS (1 minor nit)
- **Exports checked (`src/index.ts` & published `dist/index.d.ts`):** `straleTools`, `straleSearch`, `straleExecute`, `CLIENT_ID`, `StraleToolsOptions`, `StraleSearchInput`, `StraleExecuteInput`, `StraleToolResult`.
- **Examples checked (`README.md`):**
  - Lines 25–37: `import { straleTools } from "strale-ai-sdk"`, `straleTools()`, and mentions of `straleSearch()` / `straleExecute()` match exported names, options (`apiKey`, `x402Fetch`, `fetch`, `baseUrl`, `maxPriceCents`, `timeoutMs`), and return shapes (`{ ok, ... }`, `{ ok: false, error_code, message, fix? }`, `{ ok: true, rail: "x402", slug, output, meta }`, `status: "executing"` + `transaction_id`).
  - Minor nit (lines 64–70): The x402 snippet omits `import { straleTools } from "strale-ai-sdk";` (assumed from the snippet above).
- **Framework check:** Imports `{ tool, type Tool } from "ai"` in `src/index.ts:1` and constructs tools via `tool({ description, inputSchema, execute })`.
- **Framework test:** `tests/tool-loop.test.ts` imports `{ generateText, isStepCount } from "ai"` and `{ MockLanguageModelV4 } from "ai/test"` and drives the full AI SDK tool-calling loop offline.
- **Preflight note:** Published on npm (`0.1.0`), but not yet listed under "Approved" in `DISTRIBUTION_PR_PREFLIGHT.md` §2.

### 2. `packages/cli` (`strale-cli`, npm `0.1.0`) — PASS
- **Entry point checked (`package.json` & published tarball):** `bin.strale = "dist/cli.js"`; no library exports.
- **Examples checked (`README.md`):** Every subcommand (`search`, `tools`, `run`, `balance`, `help`, `<command> --help`, `version`), flag (`--limit`, `--category`, `--full`, `--max-price-cents`, `--input`, `--timeout`, `--wait`, `--idempotency-key`, `--dry-run`), JSON error shape, and exit code table (`0`–`6`) matches `src/main.ts` (exit code table parity is enforced by `test/cli.test.mjs:319-326`).
- **Preflight note:** Published on npm (`0.1.0`), not yet listed in `DISTRIBUTION_PR_PREFLIGHT.md` §2.

### 3. `packages/composio-strale` (`composio-strale`, PyPI `0.1.6`) — FRAMEWORK TEST GAP
- **Exports checked (`composio_strale/__init__.py` & published `0.1.6` wheel):** `__all__ = ["register_strale_tools", "StraleToolkit"]`.
- **Examples checked (`README.md` & `toolkit.py` docstrings):**
  - `from composio_strale import register_strale_tools`, `register_strale_tools(composio, api_key="sk_live_...")`, `register_strale_tools(composio)`, and docstring `StraleToolkit(api_key=...).register(composio)` match actual exports and signatures.
  - **Unverified at runtime:** README lines 26 & 33 pass `slug="STRALE_SEARCH"` and `slug="STRALE_EXECUTE"` to `composio.tools.execute(...)`, while `toolkit.py` decorates functions named `strale_search`, `strale_execute`, `strale_balance` with `@composio.tools.custom_tool(toolkit="strale")`. Because `composio` is not installed/run in tests, whether `composio>=0.7.0` derives `STRALE_SEARCH` vs `STRALE_STRALE_SEARCH` (or similar) is **unverified**.
- **Framework check:** `composio_strale/toolkit.py` does **not** import from `composio` anywhere (`composio: Any` is accepted as an argument and `@composio.tools.custom_tool(toolkit="strale")` is called on it). `pyproject.toml` declares `composio>=0.7.0`.
- **Framework test:** **FAIL (missing).** None of `tests/test_toolkit.py`, `tests/test_search.py`, or `tests/test_client_header.py` imports `composio`. All registration tests pass a fake `Mock(tools=Registry())`.

### 4. `packages/crewai-strale` (`crewai-strale`, PyPI `0.1.5`) — FAIL (doc mismatches + no offline framework test)
- **Exports checked (`crewai_strale/__init__.py` & published `0.1.5` wheel):** `__all__ = ["StraleClient", "StraleToolkit", "StraleTool", "StraleSearchTool", "StraleBalanceTool", "StraleGenericInput"]`.
- **Examples & doc claims checked (`README.md`):**
  - Imports and signatures in Quick start / Filter by category / Use with CrewAI (`from crewai_strale import StraleToolkit`, `StraleToolkit(api_key="sk_live_...")`, `toolkit.get_tools()`, `toolkit.get_tools(categories=["finance", "compliance"])`) match `__init__.py` and `toolkit.py`.
  - **Mismatch 1 (`README.md:71`):** States `"available solutions are available, including KYB Essentials, KYB Complete, and Invoice Verify across available countries. Use strale_search to discover them."` In `crewai_strale/toolkit.py:151-177`, `StraleSearchTool._run` only searches `self.capabilities` loaded from `GET /v1/capabilities`; it never fetches or returns solutions.
  - **Mismatch 2 (`README.md:79-102`):** Advertises free-tier capabilities with `"no API key needed"`, but `StraleToolkit.__init__(self, api_key: str, ...)` (`toolkit.py:215-219`) requires `api_key` with no default or env fallback, and `StraleClient` (`client.py:30`) unconditionally sets `Authorization: Bearer {api_key}`.
  - **Preflight §3 wording note:** Repo root `README.md:95` describes `crewai-strale` as `"drop-in BaseTools"`, a restricted phrase under `DISTRIBUTION_PR_PREFLIGHT.md` §3 unless verified end-to-end on a stock install.
- **Framework check:** Real. `crewai_strale/toolkit.py:9` has `from crewai.tools import BaseTool`, and `StraleTool`, `StraleSearchTool`, `StraleBalanceTool` subclass `BaseTool`.
- **Framework test:** **FAIL offline.** `tests/test_toolkit.py` imports the `BaseTool` subclasses and calls `.run(...)`, but **every test class is gated by `@needs_api_key`** (`pytest.mark.skipif(not API_KEY)`), so zero framework tests run offline. Only `tests/test_client_header.py` runs offline, and it only imports `crewai_strale.client.StraleClient`. Additionally, `tests/test_toolkit.py:64-65` asserts `isinstance(json.loads(result_str), list)`, which contradicts `StraleSearchTool._run` returning a JSON object `{"total_matches", "offset", "has_more", "results"}`.

### 5. `packages/cursor-plugin` (`strale`, Cursor plugin) — MINOR OMISSION
- **Files checked:** `.cursor-plugin/plugin.json`, `mcp.json`, `rules/strale-tools.mdc`, `README.md`.
- **Findings:** `mcp.json` (`https://api.strale.io/mcp?src=cursor`) and `rules/strale-tools.mdc` match the hosted MCP server. Minor omission: `README.md:16-26` lists 9 tools and omits `strale_execute_batch` (which is registered on `/mcp` in non-connector mode). No automated tests exist in this directory.

### 6. `packages/google-adk-strale` (`google-adk-strale`, PyPI `0.1.1`, yanked) — FAIL IN `DEPRECATED.md`
- **Registry status:** All PyPI releases yanked (`non_yanked_versions=[]`). Source package directory removed; `DEPRECATED.md` and forwarding `README.md` remain.
- **Broken example (`DEPRECATED.md:30-34`):**
  ```python
  from straleio import Strale

  strale = Strale(api_key="sk_live_...")
  result = strale.execute("iban-validate", {"iban": "DE89370400440532013000"})
  ```
  `straleio.Strale` has **no `.execute()` method** (raises `AttributeError`). The actual API is `strale.do(DoRequest(capability_slug="iban-validate", inputs={"iban": "..."}, max_price_cents=...))`.
- **Unverified third-party snippet (`DEPRECATED.md:16-18`):** `from google.adk.tools.mcp_tool import MCPToolset, SseServerParams` — not verified at runtime here (`google-adk` is not installed); note also that `https://api.strale.io/mcp` is Streamable HTTP rather than legacy SSE.

### 7. `packages/langchain` (`straleio-langchain`, npm `0.1.2`) — PASS (missing from checker)
- **Exports checked (`src/index.ts` & published `0.1.2` `dist/index.d.ts`):** `StraleFallbackTool`, `StraleFallbackToolOptions`.
- **Examples checked (`README.md`):** `import { StraleFallbackTool } from "straleio-langchain"`, constructor options (`apiKey`, `maxPrice`, `capabilitySlug`, `baseUrl`), and return JSON shapes (`{ capability_used, price_cents, output, provenance }` and `{ error: true, error_code, message }`) all match `src/index.ts` and `straleio@^0.1.4`.
- **Framework check:** Real. Imports `{ Tool } from "@langchain/core/tools"` and `type { CallbackManagerForToolRun } from "@langchain/core/callbacks/manager"`; `StraleFallbackTool extends Tool`.
- **Framework test:** `tests/client-header.test.ts` constructs `StraleFallbackTool` and calls `await tool.invoke("fixture")` offline (runs `@langchain/core`'s `Tool.invoke` -> `_call`).
- **Tooling gap:** `apps/api/scripts/check-framework-packages.mjs` does **not** have a rule for `packages/langchain`.

### 8. `packages/langchain-strale` (`langchain-strale`, PyPI `0.2.0`) — PASS (2 minor doc nits)
- **Exports checked (`langchain_strale/__init__.py` & published `0.2.0` wheel):** `__all__ = ["StraleClient", "StraleToolkit", "StraleTool", "StraleSearchTool", "StraleExecuteTool", "StraleBalanceTool", "StraleGenericInput"]`.
- **Examples checked (`README.md` & `toolkit.py` docstring):**
  - `from langchain_strale import StraleToolkit`, `StraleToolkit(api_key="sk_live_...")`, `toolkit.get_meta_tools()`, `toolkit.get_tools()`, `toolkit.get_tools(categories=["finance", "compliance"])`, `max_price_cents` (1–2000, default 200), and `strale_execute` JSON fields (`ok`, `output`, `price_cents`, `provenance`, `transaction_id`) all match `0.2.0` in repo and on PyPI.
  - Note: `from langchain.agents import create_agent` (README line 16) is a third-party `langchain` 1.x API and was not executed in a live venv here (the package itself depends on `langchain-core>=1.0,<2`, not `langchain`).
  - Minor nit 1 (`README.md:11,13` vs `:22`): Heading says `"Quick start: two meta-tools"` and prose names `strale_search` and `strale_execute`, while `toolkit.get_meta_tools()` returns **three** tools (`strale_search`, `strale_execute`, `strale_balance`).
  - Minor nit 2 (`CHANGELOG.md:3`): Still reads `## 0.2.0 (unreleased)` although `0.2.0` is published on PyPI.
- **Framework check:** Real. Imports `BaseTool`, `BaseToolkit`, `ToolException` from `langchain_core.tools`; subclasses `BaseToolkit` and `BaseTool`.
- **Framework test:** Strong offline test in `tests/test_agent_loop.py` using `GenericFakeChatModel`, `AIMessage`, `HumanMessage`, `ToolMessage`, and `convert_to_openai_tool` from `langchain_core` with `responses` HTTP mocking.

### 9. `packages/mcp-server` (`strale-mcp`, npm `0.2.13`) — FAIL (broken solution example + doc contradictions)
- **Exports & entry points checked (`package.json`, `src/server.ts`, `src/tools.ts`, `src/entry-points.ts`, published `0.2.13`):**
  - `bin.strale-mcp = "dist/server.js"`; `exports`: `.` (`./dist/server.js`), `./tools` (`./dist/tools.js`), `./entry-points` (`./dist/entry-points.js`).
  - Registered meta-tools (10 in standard mode; 8 in connector mode): `strale_ping`, `strale_getting_started`, `strale_execute`, `strale_execute_batch`, `strale_search`, `strale_balance`, `strale_methodology`, `strale_trust_profile`, `strale_transaction`, `strale_web3_assurance`.
- **Broken example & mismatches:**
  1. **Broken solution execution example (`README.md:188-189`):**
     ```text
     Agent: strale_execute(slug: "kyb-essentials-se", inputs: { org_number: "5591674668" })
     → Returns: { checks: { company_exists: true, sanctions_clear: true, ... }, disclaimer: {...} }
     ```
     In `src/tools.ts:972-998`, `strale_execute` passes `{ isSolution: true }` to `executeCapability()`, which only uses `isSolution` to form the keyless x402 URL (`/x402/v2/solutions/${slug}`). With an API key, `executeCapability()` (`src/tools.ts:468-476`) unconditionally posts to **`POST /v1/do`** with `{ capability_slug: slug, inputs, max_price_cents }`. In `apps/api/src/routes/do.ts:135-147`, `POST /v1/do` **rejects active solution slugs with HTTP 400 `invalid_request`** (`"'kyb-essentials-se' is a solution (a bundle of checks), not a single capability. POST /v1/do runs capabilities only."`). Furthermore, on a successful capability call, `executeCapability()` (`src/tools.ts:582`) returns `{ output, ...meta }`, not top-level `{ checks, disclaimer }`.
  2. **Wrong parameter name in `next_steps` (`src/tools.ts:572`):** Returns ``Call strale_transaction with id "..."``, whereas `strale_transaction`'s `inputSchema` (`src/tools.ts:1488`) requires **`transaction_id`**, not `id`.
  3. **Self-contradiction on search pricing (`README.md:170` vs `:161`):** Line 170 says `"Capability discovery omits individual prices, so use is_free_tier to identify tools that run without payment."` Line 161 and `src/tools.ts:741-764` (`searchPricing`, DEC-20261219-A) both show individual `price_cents` on `strale_search` results.
  4. **Incomplete/inconsistent tool lists (`README.md:78, 238`):** Line 238 lists 9 meta-tools, omitting `strale_execute_batch`. Line 78 says `strale_execute` requires authentication, contradicting line 162 (`No*` — free-tier works without an API key) and `llms-install.md:30-37`.
- **`llms-install.md` checked:** Tool names (`strale_ping`, `strale_getting_started`, `strale_methodology`, `strale_trust_profile`, `strale_execute`, `strale_balance`) and example payload `{ "slug": "iban-validate", "inputs": { "iban": "DE89370400440532013000" } }` match `src/tools.ts`.
- **Tests checked:** `tests/tools.test.mjs`, `tests/entry-points.test.mjs`, `tests/search-contract.test.mjs` test tool registration and search contracts offline using a stub `{ registerTool }` object (not a live `McpServer` transport).

### 10. `packages/n8n-nodes-strale` (`n8n-nodes-strale`, npm `1.0.0`) — PASS
- **Entry points checked (`package.json` & published `1.0.0`):** `n8n.nodes: ["dist/nodes/Strale/Strale.node.js"]` (`class Strale implements INodeType`), `n8n.credentials: ["dist/credentials/StraleApi.credentials.js"]` (`class StraleApi implements ICredentialType`).
- **Docs & example workflows checked (`README.md`, `workflows/*.json`):** All 3 operations (`Company / Look Up`, `VAT Number / Check`, `Person / Screen Name`), input/output fields, error handling, and the 3 workflow JSON files match `Strale.node.ts` and `StraleApi.credentials.ts`.
- **Framework check:** Real. Imports types and classes (`NodeApiError`, `NodeConnectionTypes`, `NodeOperationError`, `INodeType`, `ICredentialType`) from `n8n-workflow`.
- **Framework test:** Strong offline test in `test/node.test.js` importing `NodeHelpers`, `NodeApiError`, `NodeOperationError` from `n8n-workflow` and validating all 3 `workflows/*.json` files against `NodeHelpers.getNodeParameters` and `NodeHelpers.getNodeParametersIssues`.

### 11. `packages/openai-agents-strale` (`openai-agents-strale`, PyPI `0.1.1`, yanked) — FAIL IN `DEPRECATED.md`
- **Registry status:** All PyPI releases yanked (`non_yanked_versions=[]`). Source removed; `DEPRECATED.md` and forwarding `README.md` remain.
- **Broken example (`DEPRECATED.md:32-36`):** Calls nonexistent `strale.execute("iban-validate", {"iban": "DE89370400440532013000"})` on `straleio.Strale` (same bug as `google-adk-strale/DEPRECATED.md`).
- **Unverified third-party snippet (`DEPRECATED.md:16-20`):** `from agents import Agent; from agents.mcp import MCPServerStreamableHttp` — not verified at runtime here (`openai-agents` not installed).

### 12. `packages/pydantic-ai-strale` (`pydantic-ai-strale`, PyPI `0.1.1`, yanked) — FAIL IN `DEPRECATED.md`
- **Registry status:** All PyPI releases yanked (`non_yanked_versions=[]`). Source removed; `DEPRECATED.md` and forwarding `README.md` remain.
- **Broken example (`DEPRECATED.md:34-38`):** Calls nonexistent `strale.execute("iban-validate", {"iban": "DE89370400440532013000"})` on `straleio.Strale` (same bug as `google-adk-strale/DEPRECATED.md`).
- **Unverified third-party snippet (`DEPRECATED.md:16-20`):** `from pydantic_ai import Agent; from pydantic_ai.mcp import MCPServerHTTP` — not verified at runtime here (`pydantic-ai` not installed).

### 13. `packages/sdk-python` (`straleio`, PyPI `0.1.5`) — PACKAGE README PASSES (repo docs fail)
- **Exports checked (`straleio/__init__.py` & published `0.1.5` wheel):** `Strale`, `DoRequest`, `DoResponse`, `DryRunResponse`, `Provenance`, `Capability`, `BalanceResponse`, `Transaction`, `TransactionDetail`, `StraleError`, 9 typed error subclasses, `Web3AssuranceClient`, `Web3AssuranceResult`, `strale_web3_guard`, `__version__`.
- **Examples checked (`packages/sdk-python/README.md` & `web3_assurance.py` docstring):**
  - Every import (`Strale`, `DoRequest`, `StraleError`, `InsufficientBalanceError`), constructor arg (`api_key`, `base_url`, `timeout`, `default_max_price_cents`, `poll_interval`, `max_poll_wait`), method (`do`, `balance`, `capabilities`, `capability`, `transactions`, `transaction`, context manager), and return attribute (`output`, `provenance`, `capability_used`, `would_execute`, `price_cents`, `wallet_sufficient`, `error_code`, `status_code`) matches `client.py`, `types.py`, `errors.py`, and published `0.1.5`.
  - `web3_assurance.py:118-127` docstring example (`from straleio.web3_assurance import strale_web3_guard`) matches signature (note: `fastapi` is imported lazily inside `strale_web3_guard` and is not declared in `pyproject.toml` optional dependencies).
- **Important:** Repo-level docs (`README.md`, `docs/api-quickstart.md`, `docs/claude-md-snippet.md`, and the 3 `DEPRECATED.md` files) have **broken `straleio` Python examples** — detailed in the Repo-Level Docs section below.

### 14. `packages/sdk-typescript` (`straleio`, npm `0.1.4`) — PACKAGE README PASSES (minor type nits; repo docs fail)
- **Exports checked (`src/index.ts` & published `0.1.4` `dist/index.d.ts`, `dist/client.d.ts`, `dist/errors.d.ts`):** `Strale`, `StraleError` + 9 subclasses, and exported types (`ApiKey*`, `StraleOptions`, `DoRequest`, `DoResponse`, `DoResult`, `DoMeta`, `DryRunResponse`, `DoBatch*`, `Provenance`, `Capability`, `BalanceResponse`, `Transaction`, `TransactionDetail`, `ErrorCode`, `ApiErrorResponse`).
- **Examples checked (`packages/sdk-typescript/README.md`):**
  - Every import (`Strale`, `DryRunResponse`, `StraleError`, `InsufficientBalanceError`), option, method (`do`, `balance`, `capabilities`, `capability`, `transactions`, `transaction`, `createApiKey`, `apiKeys`, `updateApiKey`, `revokeApiKey`), and error recovery property (`error.fix`, `error.retryable`, `error.nextStep`, `error.details`, `error.errorCode`, `error.statusCode`) matches both repo source and published `straleio@0.1.4`.
  - The README accurately notes the `do()` overload ordering issue (`client.ts:72-73`), requiring `as unknown as DryRunResponse` for `dry_run: true`.
- **Minor type/export nits:**
  1. `src/types.ts:236-250` (`ErrorCode` union) omits `"budget_exceeded"`, though `README.md:123` documents `budget_exceeded` as a common `errorCode` value (`err.errorCode === "budget_exceeded"` fails strict TS comparison).
  2. `Strale.reissueAuditToken()` returns `Promise<AuditTokenReissueResponse>`, but `AuditTokenReissueResponse` is not re-exported from `src/index.ts`.
  3. `Strale.doBatch()` is exported and tested in `0.1.4` (and referenced in `docs/api-quickstart.md:289`), but is not documented in `packages/sdk-typescript/README.md`.
- **Important:** Repo-level docs (`README.md`, `docs/api-quickstart.md`, `docs/claude-md-snippet.md`, `docs/ide-rules/strale-compliance.mdc`) have **broken `straleio` TypeScript examples** — detailed below.

### 15. `packages/semantic-kernel-strale` (`strale-semantic-kernel`, npm `0.1.4` deprecated / repo `0.1.5`) — FAIL (deprecated)
- **Registry status:** Deprecated on npm at `0.1.4` (`"Deprecated: built on an unofficial community port of Semantic Kernel (npm semantic-kernel), not a Microsoft package..."`). Repo `package.json` is `0.1.5` (unpublished).
- **Exports checked (`src/index.ts` & published `0.1.4`):** `createStralePlugin`, `StraleClient`, plus types `StralePluginResult`, `StraleClientOptions`, `Capability`, `ExecuteResult`, `BalanceResult`.
- **Broken examples & mismatches:**
  1. **Broken `solution` parameter (`README.md:106-109`):**
     ```typescript
     const result = await client.execute({
       solution: "kyb-essentials-se",
       inputs: { org_number: "5591674668" },
     });
     ```
     `StraleClient.execute()` (`src/client.ts:57-62`) requires `{ capabilitySlug: string; task?: string; inputs?: Record<string, unknown>; maxPriceCents?: number }` — it has **no `solution` parameter** and only posts `{ capability_slug }` to `/v1/do`.
  2. **Wrong package name in JSDoc (`src/plugin.ts:66`):** `@example` writes `import { createStralePlugin } from "@strale/semantic-kernel";` instead of `"strale-semantic-kernel"`.
  3. **Solutions search claim (`README.md:104`):** Claims `"Solutions are discoverable via strale_search"`, but `strale_search` (`src/plugin.ts:127-150`) only filters `capabilities` from `listCapabilities()`.
  4. **Return shape mismatch (`src/client.ts:80`):** `execute()` returns `(await resp.json()) as ExecuteResult` without unwrapping `/v1/do`'s `{ result, meta }` envelope, so `result.status` / `result.output` do not match the nested API response.
  5. **Keyless free-tier claim (`README.md:120`):** Claims free capabilities work without an API key, while `StraleClient` requires `apiKey: string` and always sends `Authorization: Bearer ${this.apiKey}`.
- **Framework check & test:** Imports `kernelFunction` from `semantic-kernel` (unofficial community port `afshinm/semantic-kernel-js`, not Microsoft's SDK). `tests/plugin.test.ts` is 100% skipped without `STRALE_API_KEY` and never instantiates `Kernel` or invokes a `kernelFunction`; `tests/client-header.test.ts` only tests `StraleClient`.

### 16. `packages/skill` (Agent skill — `README.md`, `SKILL.md`) — PASS
- Not an npm/PyPI package. Tool names (`strale_search`, `strale_execute`, `strale_trust_profile`, `strale_methodology`) and REST `/v1/do` fields (`capability_slug`, `inputs`, `max_price_cents`) match current server and API surfaces.

### 17. `packages/strale-capabilities` (`strale-capabilities`, npm `0.1.2`) — MINOR MISMATCH (no tests)
- **Exports checked (`index.js`, `index.d.ts`, published `0.1.2`):** `capabilities`, `categories`, `totalCount`, `generatedAt`, `find(slug)`, `byCategory(category)`, `search(query)`. All 7 exports and signatures match `README.md`.
- **Example comment mismatch (`README.md:23-24`):**
  ```js
  const iban = strale.find("iban-validate");
  console.log(iban.name);        // "IBAN Validate"
  console.log(iban.price_cents); // 0 (free tier)
  ```
  Both repo `capabilities.json` (generated `2026-11-06T11:19:46.184Z`) and published `0.1.2` `capabilities.json` (generated `2026-11-06T11:47:59.778Z`) return `name: "IBAN Validation"` and `price_cents: 5` (and omit `is_free_tier`).
- **Tests:** None.
- **Preflight note:** Published on npm (`0.1.2`), not yet listed in `DISTRIBUTION_PR_PREFLIGHT.md` §2.

### 18. `packages/zapier-strale` (`zapier-strale`, `private: true`, `0.2.0`, unpublished) — PASS
- **Exports checked (`package.json`, `index.js`, `lib/jobs.js`):** `.` (`index.js` -> `zapier.defineApp(...)`) and `./jobs` (`lib/jobs.js` -> `{ jobs, JobInputError }`).
- **Docs checked (`README.md`):** Clearly states `"The app is built locally and has not been published"`. All 5 actions (`lookup_company`, `check_eu_vat`, `check_iban`, `check_email`, `screen_name`), inputs, outputs, and test commands match the code.
- **Framework check:** Real. Uses `require("zapier-platform-core")`, `zapier.defineApp`, and `zapier.defineCreate`.
- **Framework test:** Strong offline suite in `test/app.test.js` using `zapier.createAppTester(App)` and `zapier-platform-core/src/tools/schema`'s `validateApp(App)`.

---

## Broken Package Examples in Repo-Level Docs

These files outside `packages/` document the published `straleio` SDKs and currently fail if copy-pasted:

| File & Lines | Language / Package | Exact Defect |
|---|---|---|
| `README.md:55` | TS (`straleio`) | `import Strale from "straleio";` — no default export exists; must be `import { Strale } from "straleio";` |
| `README.md:57-58` | TS (`straleio`) | `strale.do("eu-vat-validate", { vat_number: ... })` — `do()` takes one `DoRequest` object (`{ capability_slug, inputs, max_price_cents }`), not 2 positional args; `"eu-vat-validate"` slug does not exist (`manifests/vat-validate.yaml` is `"vat-validate"`); `process.env.STRALE_API_KEY` is `string \| undefined` |
| `README.md:73` | Python (`straleio`) | `strale.do("eu-vat-validate", {"vat_number": ...})` — `do()` takes a single `DoRequest(...)` object (raises `TypeError` with 2 positional args); `"eu-vat-validate"` slug does not exist |
| `README.md:95` | Docs (`crewai-strale`) | Uses preflight-restricted phrase `"drop-in BaseTools"` (`DISTRIBUTION_PR_PREFLIGHT.md` §3) |
| `docs/api-quickstart.md:64` | Python (`straleio`) | `s.do(capability_slug="vat-validate", inputs=...)` — `do()` takes a `DoRequest` object, not kwargs; `max_price_cents` is required |
| `docs/api-quickstart.md:70` | Python (`straleio`) | `s.do(solution="kyb-essentials-se", input=...)` — neither `solution` nor `input` exists; solutions are not supported by `straleio` |
| `docs/api-quickstart.md:74-75` | Python (`straleio`) | `s.dry_run(task=...)` does not exist on `Strale`; `preview.matched_capability` does not exist on `DryRunResponse` (actual field: `would_execute`) |
| `docs/api-quickstart.md:87-90` | TS (`straleio`) | `capabilitySlug` should be `capability_slug`; missing required `max_price_cents`; `apiKey: process.env.STRALE_API_KEY` fails strict TS |
| `docs/api-quickstart.md:95-98` | TS (`straleio`) | `solution` and `input` do not exist on `DoRequest`; solutions are not supported by `straleio` |
| `docs/api-quickstart.md:101-102` | TS (`straleio`) | `s.dryRun(...)` does not exist on `Strale`; `preview.matched_capability` does not exist on `DryRunResponse` (actual field: `would_execute`) |
| `docs/claude-md-snippet.md:43-45` | Python (`straleio`) | `client.do("capability-slug", {"param": "value"})` — wrong signature (expects `DoRequest`); also uses `os.environ` without `import os` |
| `docs/claude-md-snippet.md:50-52` | TS (`straleio`) | `strale.do('capability-slug', { param: 'value' })` — wrong signature (expects `DoRequest` object) |
| `docs/ide-rules/strale-compliance.mdc:68-98` | TS (`straleio`) | Missing `import { Strale } from "straleio"`; uses `capabilitySlug` instead of `capability_slug`; omits required `max_price_cents`; comments `company.output.provenance` instead of `company.provenance`; raw `/v1/do` snippets at lines 40 & 51 destructure top-level `output` instead of `result.output` |

---

## Verification Scope & Uncertainties

- **Verified directly:**
  - All 18 `packages/` source entry points (`__init__.py`, `__all__`, `index.ts`, `index.js`, `index.d.ts`, `package.json`, `pyproject.toml`, `README.md`, `DEPRECATED.md`, `CHANGELOG.md`, tests).
  - Live published npm tarballs and PyPI wheels (read-only registry inspection) for all published packages to verify that exported symbols and `.d.ts` / `__init__.py` match repo source.
  - `node apps/api/scripts/check-framework-packages.mjs` executed in the fresh clone.
  - `packages/strale-capabilities` runtime output against both repo and published `0.1.2` `capabilities.json`.
  - `apps/api/src/routes/do.ts` behavior for solution slugs.
- **Not verified at runtime (stated explicitly rather than guessed):**
  - End-to-end execution of third-party framework snippets (`composio` custom tool slug naming, `langchain.agents.create_agent`, `google.adk.tools.mcp_tool`, `agents.mcp.MCPServerStreamableHttp`, `pydantic_ai.mcp.MCPServerHTTP`, `semantic-kernel` `OpenAIChatClient`), because those external packages were not installed in a live environment and no paid APIs were called.
