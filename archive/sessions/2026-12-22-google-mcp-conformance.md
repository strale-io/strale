# MCP Specification Conformance Audit

**Date:** 2026-12-22 (specification and codebase read on 2026-12-21)  
**Scope:** `apps/api/src/routes/mcp.ts`, `apps/api/src/routes/mcp-server-card.ts`, `apps/api/src/routes/ai-catalog.ts`, `apps/api/src/routes/oauth.ts`, `apps/api/src/lib/oauth.ts`, `apps/api/src/lib/oauth-clients.ts`, `apps/api/src/app.ts`, and `packages/mcp-server/` (checked at commit `db10acc`).  
**Reference specification:** Model Context Protocol `2026-07-28` (`https://modelcontextprotocol.io/specification/latest` → `https://modelcontextprotocol.io/specification/2026-07-28`, read 2026-12-21), previous revision `2025-11-25` (`https://modelcontextprotocol.io/specification/2025-11-25`, read 2026-12-21), and official extension SEP-2127 (`https://modelcontextprotocol.io/seps/2127-mcp-server-cards`, read 2026-12-21).

---

## Executive Summary

Strale's MCP servers are **well-structured for a 2025-era MCP server** (stateless Streamable HTTP, clean connector sanitization, strong OAuth 2.1 + PKCE + CIMD + RFC 9728 + RFC 8707 + RFC 9207 security primitives on `/mcp/connector`), but **do not conform to the latest MCP `2026-07-28` specification** and have concrete conformance bugs even against `2025-11-25`.

**Top issues (ranked most serious first):**

1. **SDK & protocol generation gap (P0):** Both `apps/api` and `packages/mcp-server` are pinned to legacy `@modelcontextprotocol/sdk` v1 (`1.27.1` locked; max protocol `2025-11-25`, v1.x maintenance window ends ~January 2027), missing every `2026-07-28` requirement (`server/discover`, per-request `_meta`, `resultType`, `ttlMs`/`cacheScope`, `Mcp-Method`/`Mcp-Name` header validation).
2. **Streamable HTTP transport violations (P0):** `GET` and `DELETE` on `/mcp*` return HTTP `400` instead of the required `405 Method Not Allowed`, and `Origin` header validation (DNS rebinding protection, a `MUST` in both `2025-11-25` and `2026-07-28`) is disabled while CORS is `*`.
3. **Zero `outputSchema` and zero `structuredContent` (P1):** None of the 10 meta-tools or ~39 narrow entry-point tools declare `outputSchema` or return `structuredContent`, even though all 361 capability manifests (including all 39 narrow entry-point capabilities) already define `output_schema`.
4. **Non-conformant Server Card and AI Catalog (P1):** `/.well-known/mcp.json` follows the superseded SEP-1649 draft and fails `ext-server-card` (SEP-2127) validation on required fields (`$schema`, reverse-DNS `name`, `description <= 100` chars, `remotes` vs `transport`, excluded primitives); `GET /mcp/server-card` returns `404`; and `/.well-known/ai-catalog.json` uses a custom `0.1` schema instead of AI Catalog `1.0`.
5. **Claude-only OAuth lock-in and missing `/oauth/*` CORS (P1):** OAuth 2.1 + RFC 9728 exists only on `/mcp/connector` (absent on `/mcp` and `/mcp/:entry`), hardcodes a `claude.ai`/`claude.com` allowlist that blocks ChatGPT, Cursor web, and other OAuth clients, lacks CORS middleware on `/oauth/*`, and omits `strale_transaction` from the connector 401 challenge gate.
6. **Broken search pagination & misleading `listChanged` capability (P2):** `strale_search` hardcodes `&limit=10` on the typeahead API call before `.slice(skip)`, so `offset >= 10` always returns `[]` even when `has_more: true`; `tools/list` ignores invalid cursors instead of returning `-32602`; and SDK v1 advertises `tools.listChanged: true` even though neither HTTP nor stdio ever emits change notifications.
7. **Lossy `inputSchema` conversion, missing icons/metadata, and read/write conflation (P2):** `buildInputSchema` strips JSON Schema constraints (`items`, nested `properties`, `pattern`, `minimum`/`maximum`, `format`) from 12 of 39 narrow tools; `strale_search` lists stale category names; `McpServer` omits `title`, `description`, `websiteUrl`, and `icons` everywhere; and `strale_execute` mixes free read-only lookups with wallet-debiting writes.
8. **Error-handling inconsistencies & async 202 dead-end on narrow servers (P2):** `executeCapability` and `executeBatch` lack `try/catch` and fetch timeouts; error payloads mix JSON and multi-line text; and async `202` responses return a `poll_url` with no MCP Tasks support and no polling tool on narrow entry points.

---

## Conformance Matrix at a Glance

| Area | Latest Spec (`2026-07-28`) | `2025-11-25` | Strale Status | Severity |
|---|---|---|---|---|
| Protocol version & SDK | `2026-07-28` (`@modelcontextprotocol/server@2.6.0`) | `2025-11-25` (`sdk@1.32.3`) | Locked at `@modelcontextprotocol/sdk@1.27.1` (`2025-11-25` max) | **P0** |
| Streamable HTTP (`GET`/`DELETE`, `Origin`, headers) | `405` on `GET`/`DELETE`; `Origin` check (`MUST`); `Mcp-Method`/`Mcp-Name` | `405` on `GET` (`MUST`); `Origin` check (`MUST`) | `400` on `GET`/`DELETE`; `Origin` check disabled (`false`); `Allow` header contradicts `400` | **P0** |
| `outputSchema` & `structuredContent` | Supported (`outputSchema` + `structuredContent` + text fallback) | Supported | **0 / 10** meta-tools, **0 / 39** narrow tools | **P1** |
| Server Card & AI Catalog | SEP-2127 (`GET <url>/server-card`, `ext-server-card` schema, AI Catalog `1.0`) | N/A | Custom SEP-1649 card at `/.well-known/mcp.json`; `GET /mcp/server-card` → `404`; custom `ai-catalog.json` `0.1` | **P1** |
| OAuth 2.1 / RFC 9728 / CIMD | OAuth 2.1, RFC 9728, RFC 8414, RFC 8707, RFC 9207 `iss`, CIMD (DCR deprecated) | Same (minus DCR deprecation) | Strong on `/mcp/connector`, but Claude-only allowlist, absent on `/mcp` & `/mcp/:entry`, no CORS on `/oauth/*`, misses `strale_transaction` | **P1** |
| Pagination (`tools/list` & `strale_search`) | Opaque `cursor`/`nextCursor`, `-32602` on invalid cursor; `ttlMs`/`cacheScope` | Opaque `cursor`/`nextCursor`, `-32602` on invalid cursor | `tools/list` fits 1 page but ignores invalid cursors; `strale_search` breaks on `offset >= 10` | **P2** |
| Tool definitions (titles, descriptions, `inputSchema`, annotations, icons) | `title`, `description`, `icons`, `inputSchema` (2020-12), `annotations` | Same | Good titles/hints on connector; lossy `buildInputSchema`; 0 `icons`; missing `Implementation` metadata; stale search categories; read/write mixed in `strale_execute` | **P2** |
| Error results (`isError` vs JSON-RPC) | `isError: true` for tool/validation errors; `-32602` for unknown tool | Same | `isError: true` used consistently, but missing `try/catch` + timeouts in `stralePost`, mixed formats, async 202 polling dead-end on narrow servers | **P2** |

---

## Detailed Findings (Ranked Most Serious First)

### 1. [P0] Legacy SDK v1 (`1.27.1`) — No Support for MCP `2026-07-28` and Approaching v1 End-of-Maintenance

- **Codebase locations:**
  - `apps/api/package.json:33` (`"@modelcontextprotocol/sdk": "^1.27.0"`)
  - `packages/mcp-server/package.json:29` (`"@modelcontextprotocol/sdk": "^1.27.0"`)
  - `package-lock.json` (locks `node_modules/@modelcontextprotocol/sdk` to `1.27.1`)
  - `apps/api/src/routes/mcp.ts:20-21, 332-399, 417-423`
  - `packages/mcp-server/src/server.ts:12-13, 35-46`
- **Specification & sources (read 2026-12-21):**
  - `https://modelcontextprotocol.io/specification/2026-07-28`
  - `https://modelcontextprotocol.io/specification/2026-07-28/changelog`
  - `https://modelcontextprotocol.io/specification/2026-07-28/server/discover`
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning`
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http`
  - `https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching`
  - `https://github.com/modelcontextprotocol/typescript-sdk/blob/main/README.md`
  - `https://registry.npmjs.org/@modelcontextprotocol/server` (`latest: 2.6.0`, released 2026-12-17) and `https://registry.npmjs.org/@modelcontextprotocol/sdk` (`latest: 1.32.3`, released 2026-12-17)
- **What is missing or wrong:**
  - The current MCP specification is **`2026-07-28`**, which formally makes MCP **stateless** (removing sessions, `Mcp-Session-Id`, `initialize`/`notifications/initialized`, and `GET` streams) — directly aligning with Strale's stateless architecture.
  - Because Strale runs `@modelcontextprotocol/sdk@1.27.1` (v1.x max protocol version is `2025-11-25`), it implements **none** of the mandatory `2026-07-28` requirements:
    1. **`server/discover` RPC (`MUST`)**: Servers MUST implement `server/discover` returning `supportedVersions`, `capabilities`, `ttlMs`, `cacheScope`, and `_meta["io.modelcontextprotocol/serverInfo"]`.
    2. **Per-request `_meta` & `resultType` (`MUST`)**: Every `2026-07-28` request carries `io.modelcontextprotocol/protocolVersion` and `io.modelcontextprotocol/clientCapabilities` in `_meta`, and every result MUST carry `resultType: "complete"` (or `"input_required"`).
    3. **Caching hints on `tools/list` (`MUST`)**: `ListToolsResult` MUST include `ttlMs` (integer `>= 0`) and `cacheScope` (`"public"` or `"private"`).
    4. **Streamable HTTP request metadata headers (`MUST`)**: Clients send `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name`; servers MUST validate header-body consistency and return HTTP `400` with JSON-RPC `-32020` (`HeaderMismatch`) on mismatch, HTTP `400` with `-32022` (`UnsupportedProtocolVersionError`) for unsupported versions, and HTTP `404` with `-32601` for unknown methods. Additionally, `apps/api/src/routes/mcp.ts:420-421` (`Access-Control-Allow-Headers`) omits `Mcp-Method` and `Mcp-Name`.
    5. **Extensions capability negotiation**: `ServerCapabilities.extensions` is unavailable on v1.x without manual overrides.
  - Per the `2026-07-28` compatibility matrix (`versioning.md`), a **modern-only** `2026-07-28` client fails against a legacy-only server; a **dual-era** server works with both modern and legacy clients.
  - Per the TypeScript SDK README, v1.x (`@modelcontextprotocol/sdk`) only receives bug fixes and security updates *"for at least six months after the v2 release (2026-07-27)"* — that window closes around **2027-01-27** (~5 weeks from now). SDK v2 ships `@modelcontextprotocol/server@2.6.0` plus an official `@modelcontextprotocol/hono` adapter.

---

### 2. [P0] Streamable HTTP Violations: HTTP `400` on `GET`/`DELETE` and Disabled `Origin` Header Validation

- **Codebase locations:**
  - `apps/api/src/routes/mcp.ts:371-373` (transport instantiation without `enableDnsRebindingProtection` / `allowedOrigins`)
  - `apps/api/src/routes/mcp.ts:417-423` (`Access-Control-Allow-Origin: *`)
  - `apps/api/src/routes/mcp.ts:522-539` (`GET` / `DELETE` returning HTTP `400` with JSON-RPC code `-32000`)
  - `apps/api/src/routes/mcp.ts:541-546` (`405` fallback with `Allow: "GET, POST, DELETE, OPTIONS"`)
- **Specification & sources (read 2026-12-21):**
  - `https://modelcontextprotocol.io/specification/2025-11-25/basic/transports` (Security Warning lines 84-86; Listening for Messages lines 146-148; Session Management lines 225-226)
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http` (Security & Endpoint lines 63-67; Earlier Streamable HTTP Revisions lines 690-691)
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/index` (Error Codes lines 125-129)
  - `https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/src/server/webStandardStreamableHttp.ts` (`_enableDnsRebindingProtection` defaults to `false`)
- **What is wrong:**
  1. **HTTP `400` instead of `405 Method Not Allowed` on `GET` and `DELETE`:**
     - In `2025-11-25`, a Streamable HTTP server *"MUST either return `Content-Type: text/event-stream` in response to this HTTP GET, or else return HTTP 405 Method Not Allowed, indicating that the server does not offer an SSE stream at this endpoint."* In `2026-07-28`, stateless servers *"SHOULD respond ... HTTP GET or DELETE to the MCP endpoint: respond with 405 Method Not Allowed."*
     - `mcp.ts:522-539` returns **HTTP `400`** with JSON-RPC code `-32000` (which `2026-07-28` also marks legacy — *"new implementations SHOULD NOT use codes from `-32000` to `-32019`"*). Clients that probe `GET /mcp` for server-initiated SSE streams specifically branch on `405` to suppress the GET stream; `400` is treated as a protocol failure.
     - Compounding this, `mcp.ts:544` returns `Allow: GET, POST, DELETE, OPTIONS` on unsupported methods, falsely advertising `GET` and `DELETE` as allowed when they always fail. It should be `Allow: POST, OPTIONS` and `GET`/`DELETE` should return `405` with `Allow: POST, OPTIONS`.
  2. **Missing `Origin` header validation (`MUST`):**
     - Both `2025-11-25` and `2026-07-28` state: *"Servers **MUST** validate the `Origin` header on all incoming connections to prevent DNS rebinding attacks. If the `Origin` header is present and invalid, servers **MUST** respond with HTTP 403 Forbidden."*
     - `mcp.ts:371-373` instantiates `WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined })` without enabling `enableDnsRebindingProtection` (which defaults to `false` in SDK v1.x), and `mcp.ts:418` unconditionally sets `Access-Control-Allow-Origin: *`. Even for a hosted HTTPS endpoint (where DNS rebinding is less severe than on `localhost`), sending `Access-Control-Allow-Origin: *` with no `Origin` check violates the transport `MUST` and allows arbitrary web pages to issue cross-origin POSTs (note: non-browser MCP clients omit `Origin`, so validating present `Origin` headers against an allowlist — or rejecting disallowed browser origins with `403` — does not break CLI/agent clients).

---

### 3. [P1] Zero `outputSchema` and Zero `structuredContent` Across Every MCP Server

- **Codebase locations:**
  - `packages/mcp-server/src/tools.ts:42` (`Capability.output_schema: unknown` — fetched and ignored)
  - `packages/mcp-server/src/tools.ts:351-356` (`ToolResult` interface omits `structuredContent`)
  - `packages/mcp-server/src/tools.ts:578-585, 646, 807-822, 882-900, 903-932, 1143-1163, 1247-1267, 1304-1319, 1456-1463, 1553-1560, 1648-1655` (all 10 meta-tools return `content: [{ type: "text", text: JSON.stringify(...) }]` only)
  - `packages/mcp-server/src/entry-points.ts:137-156` (all ~39 narrow capability tools omit `outputSchema` and return text-only results)
  - `manifests/*.yaml` (361 of 361 manifests — including all 39 of 39 narrow entry-point capabilities — already contain `output_schema`)
- **Specification & sources (read 2026-12-21):**
  - `https://modelcontextprotocol.io/specification/2026-07-28/server/tools` (lines 310-312, 503-637)
  - `https://modelcontextprotocol.io/specification/2025-11-25/server/tools`
  - `https://developers.openai.com/plugins/build/mcp-server`
- **What is missing:**
  - Introduced in `2025-06-18` and expanded in `2026-07-28` (SEP-2106: `outputSchema` supports full JSON Schema 2020-12 and `structuredContent` accepts any JSON value), tools that return structured JSON data should declare `outputSchema` and populate `structuredContent` alongside a serialized `TextContent` block for backward compatibility.
  - Every Strale meta-tool except `strale_methodology` returns a predictable JSON object (`strale_ping`, `strale_getting_started`, `strale_search`, `strale_balance`, `strale_trust_profile`, `strale_transaction`, `strale_execute_batch`, `strale_web3_assurance`, `strale_execute`), and every narrow capability tool in `entry-points.ts` already has a capability-specific `output_schema` in the catalog (`tools.ts:42`) that is fetched on startup and discarded.
  - Returning `outputSchema` + `structuredContent` (while keeping the `TextContent` fallback) gives Claude, ChatGPT, Cursor, and typed client SDKs schema-validated machine-readable responses without breaking older text-only clients. Note that per spec (`server/tools.md:519`), once `outputSchema` is declared on a tool, every non-error response from that tool **MUST** conform to that schema (so async `202` responses on `strale_execute` / narrow tools must either be modeled in the schema union or moved to MCP Tasks).

---

### 4. [P1] Server Card (`/.well-known/mcp.json`) and AI Catalog (`/.well-known/ai-catalog.json`) Do Not Conform to SEP-2127

- **Codebase locations:**
  - `apps/api/src/routes/mcp-server-card.ts:1-122` (comment cites `SEP-1649`; custom payload at lines 52-108)
  - `apps/api/src/routes/ai-catalog.ts:1-92` (custom `version: "0.1"` / `services` format at lines 22-71)
  - `apps/api/src/routes/mcp.ts:468-483` (`GET /mcp/server-card` falls into `/:entry` and returns `404`)
  - `apps/api/src/app.ts:750-751` (route mounts)
- **Specification & sources (read 2026-12-21):**
  - `https://modelcontextprotocol.io/seps/2127-mcp-server-cards` (Final, Extensions Track; supersedes issue #1649)
  - `https://github.com/modelcontextprotocol/ext-server-card/blob/main/schema.json`
  - `https://github.com/modelcontextprotocol/ext-server-card/blob/main/docs/discovery.md`
- **What is wrong or missing:**
  1. **Location, media type, and HTTP headers:**
     - `ext-server-card/docs/discovery.md` explicitly marks `.well-known/mcp*` as **not recommended** for individual server cards and reserves `GET <streamable-http-url>/server-card` (`https://api.strale.io/mcp/server-card`, plus `/mcp/connector/server-card` and `/mcp/<entry>/server-card`). Currently `GET /mcp/server-card` hits `mcpRoute.all("/:entry")` (`mcp.ts:468`) and returns **HTTP `404`** (`"Unknown MCP entry point"`).
     - Server cards **SHOULD** serve `Content-Type: application/mcp-server-card+json` (respecting `Accept`), `Cache-Control: public, max-age=3600` (currently `300` at `mcp-server-card.ts:118`), `ETag` with `If-None-Match` → `304 Not Modified`, and CORS headers including `Access-Control-Allow-Headers: Content-Type, If-None-Match` and `Access-Control-Expose-Headers: ETag` (`publicCors` at `app.ts:276-280` omits both `If-None-Match` and `Expose-Headers: ETag`).
  2. **Server Card JSON schema violations (`ext-server-card/schema.json`):**
     - **Missing required `$schema`:** Must be `"https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json"` (`schema.json:233-237, 291`). Absent in `mcp-server-card.ts:52-108`.
     - **Invalid `name`:** `"strale"` (`mcp-server-card.ts:53`) fails the required reverse-DNS regex `^[a-zA-Z0-9.-]+/[a-zA-Z0-9._-]+$` (`schema.json:256-261`; should match registry name e.g. `"io.github.strale-io/strale"` or `"io.strale/strale"`).
     - **`description` too long:** `mcp-server-card.ts:55` renders ~119 characters, exceeding `maxLength: 100` (`schema.json:245`).
     - **Wrong transport property name:** Uses `transport: [...]` (`mcp-server-card.ts:56-61`) instead of `remotes: [...]` (`schema.json:263-269`), and omits `supportedProtocolVersions` and optional `headers` (`KeyValueInput` for `Authorization`) on the remote object (`schema.json:171-184`).
     - **Missing standard metadata fields:** Omits `title`, `icons`, `websiteUrl`, and `repository` (currently placed under non-standard `links` at `mcp-server-card.ts:82-89`).
     - **Disallowed primitive fields & un-namespaced custom keys:** Includes `tools: "dynamic"`, `resources: []`, `prompts: []` (`mcp-server-card.ts:69, 80-81`) even though SEP-2127 explicitly excludes primitives from Server Cards (`sep-2127.md:133-138`), and places Strale-specific keys (`authentication`, `scoped_servers`, `products`, `links`, `contact`, `metadata`) at the top level instead of inside reverse-DNS namespaced `_meta` (e.g., `io.strale/...`).
  3. **AI Catalog (`/.well-known/ai-catalog.json`) mismatch:**
     - `apps/api/src/routes/ai-catalog.ts:22-71` returns `{ version: "0.1", publisher, services: [{ id, type: "mcp", server_card: "https://api.strale.io/.well-known/mcp.json", ... }] }` with `Content-Type: application/json`.
     - `ext-server-card/docs/discovery.md:30-73` specifies `Content-Type: application/ai-catalog+json`, `specVersion: "1.0"`, and `entries: [{ identifier: "urn:air:strale.io:mcp:strale", type: "application/mcp-server-card+json", url: "https://api.strale.io/mcp/server-card" }]` (plus entries for each narrow server). As written, any compliant AI Catalog crawler finds zero MCP Server Cards on `api.strale.io`. (Keeping `/.well-known/mcp.json` as a backward-compatible alias while adding `/mcp/server-card` and updating `ai-catalog.json` avoids breaking legacy crawlers.)

---

### 5. [P1] OAuth 2.1 Conformance Gaps: Claude-Only Client Allowlist, Missing OAuth on `/mcp` & `/mcp/:entry`, Missing `/oauth/*` CORS, and `strale_transaction` Auth Leak

- **Codebase locations:**
  - `apps/api/src/lib/oauth-clients.ts:24-29, 33, 62, 139-161`
  - `apps/api/src/routes/oauth.ts:48-61, 109-111, 166-175, 259-299`
  - `apps/api/src/lib/oauth.ts:36-105, 259`
  - `apps/api/src/routes/mcp.ts:262-321, 512-515`
  - `apps/api/src/app.ts:341, 355, 737-738`
  - `packages/mcp-server/src/tools.ts:1512-1537`
  - `apps/api/src/routes/transactions.ts:194-213`
- **Specification & sources (read 2026-12-21):**
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization`
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/authorization-server-discovery`
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/client-registration`
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization/security-considerations`
- **What Strale already gets right (on `/mcp/connector`):**
  - OAuth 2.1 + PKCE `S256` only (`oauth.ts:104-106`, `lib/oauth.ts:116-121`), RFC 8414 metadata (`/.well-known/oauth-authorization-server`), RFC 9728 Protected Resource Metadata (`/.well-known/oauth-protected-resource/mcp/connector`), RFC 8707 `resource` binding validated at token exchange and request time (`mcp.ts:310`), RFC 9207 `iss` parameter on authorization redirects (`routes/oauth.ts:118`) advertised via `authorization_response_iss_parameter_supported: true` (`lib/oauth.ts:91`), CIMD advertised and supported (`lib/oauth.ts:90`), DCR fallback (note: DCR is now deprecated in `2026-07-28` PR #2858 in favor of CIMD, so supporting CIMD first is ahead of the curve), refresh token rotation with reuse detection (`lib/oauth.ts:310-337`), RFC 7009 revocation (`routes/oauth.ts:313-323`), and `offline_access` omitted from PRM `scopes_supported` and `WWW-Authenticate` per spec (`authorization.md:339-341`).
- **What is wrong or missing:**
  1. **Hardcoded Claude-only allowlist blocks all other hosted OAuth clients:**
     - `oauth-clients.ts:24-29` restricts CIMD fetches to `CIMD_ALLOWED_HOSTS = new Set(["claude.ai", "claude.com"])`, and DCR (`registrableRedirectUri`, `oauth-clients.ts:139-161`) allows only `https://claude.ai/api/mcp/auth_callback`, `https://claude.com/api/mcp/auth_callback`, and `http` loopback URIs.
     - Hosted non-Claude clients (ChatGPT, web IDEs, Smithery, Glama) cannot connect via CIMD or DCR.
  2. **No MCP OAuth / RFC 9728 on `/mcp` or `/mcp/:entry`:**
     - `oauthWellKnownRoute` (`routes/oauth.ts:57-60`) only serves `/.well-known/oauth-protected-resource/mcp/connector` — not `/.well-known/oauth-protected-resource` (root), not `/.well-known/oauth-protected-resource/mcp`, and not `/mcp/<entry>`.
     - `mcp.ts:512-515` only invokes `connectorAuthGate` when `connector === true`. Clients like Cursor, VS Code, and ChatGPT that support native MCP OAuth sign-in cannot auto-authenticate against `https://api.strale.io/mcp` or the three narrow servers; users must manually configure `Authorization: Bearer` headers. (Note: keeping anonymous x402 hand-off on `/mcp` is a deliberate product choice for autonomous agents — if Strale wants OAuth on `/mcp` or `/mcp/:entry`, it should either offer OAuth-enabled variants or document `/mcp/connector` vs `/mcp` clearly.)
  3. **No CORS middleware on `/oauth/*`:**
     - `app.ts:341` applies `publicCors` to `/.well-known/*`, so discovery documents are browser-readable, but `app.ts:737` mounts `/oauth` (`POST /oauth/token`, `POST /oauth/register`, `POST /oauth/revoke`) with **zero CORS headers** and no `OPTIONS` handler. Browser-based MCP clients (MCP Inspector, web clients) fail CORS preflight when exchanging tokens or registering.
  4. **`strale_transaction` bypasses connector 401 OAuth challenge and leaks signup text:**
     - `connectorProtectedCall` (`mcp.ts:262-285`) only challenges `strale_balance` and paid `strale_execute`. An unauthenticated user on `/mcp/connector` who calls `strale_transaction` for a paid transaction never triggers Claude's OAuth 401 sign-in flow: `/v1/transactions/:id` returns `404` (`transactions.ts:204-213`), and `tools.ts:1518-1520` returns HTTP `200` with `isError: true` and `"If this was a paid transaction, provide an API key to look it up."` (and if `/v1/transactions/:id` ever returns `401`, `tools.ts:1533` returns `"API key required... Get a free key at https://strale.io/signup"` — bypassing `CONNECT_ACCOUNT_FIX` and breaking connector content rules).
  5. **Minor OAuth spec deviations:**
     - **CIMD HTTP caching (`client-registration.md:56`):** Spec says authorization servers **SHOULD** cache CIMD metadata respecting HTTP cache headers. `oauth-clients.ts:33, 62` uses a fixed 10-minute `CIMD_CACHE_TTL_MS` and ignores `Cache-Control` / `Expires`.
     - **Canonical URI case sensitivity (`authorization.md:238`):** Spec says implementations **SHOULD** accept uppercase scheme and host components in `resource`. `routes/oauth.ts:109, 290` and `lib/oauth.ts:259` use exact `!== CONNECTOR_RESOURCE` string equality.
     - **Consent UX (`routes/oauth.ts:166-172`):** Consent requires users to already have an `sk_live_...` API key and paste it into a password box rather than signing in directly (which creates friction for Claude/ChatGPT directory reviewers and first-time users).
     - **Token endpoint `401` without `WWW-Authenticate` (`routes/oauth.ts:272-274`):** Sending `client_secret` in the form body returns HTTP `401` (`invalid_client`) without a `WWW-Authenticate` header (RFC 6749 §5.2 restricts `401` to HTTP Basic auth failures; `400` is cleaner for disallowed form-body `client_secret`).

---

### 6. [P2] Pagination Bug in `strale_search`, Unvalidated `tools/list` Cursors, and False `tools.listChanged: true` Capability

- **Codebase locations:**
  - `packages/mcp-server/src/tools.ts:1059-1074, 1141-1155` (`strale_search` offset pagination)
  - `apps/api/src/routes/mcp.ts:336` and `packages/mcp-server/src/server.ts:41-43` (`capabilities: { tools: {} }`)
  - Upstream SDK v1.x `McpServer` (`https://raw.githubusercontent.com/modelcontextprotocol/typescript-sdk/v1.x/src/server/mcp.ts`)
- **Specification & sources (read 2026-12-21):**
  - `https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/pagination` (lines 100-119)
  - `https://modelcontextprotocol.io/specification/2026-07-28/server/tools` (lines 53-80, 242-259)
- **What is wrong:**
  1. **Broken `offset` pagination in `strale_search`:**
     - On the primary path (`!category`, `tools.ts:1073`), `strale_search` fetches `/v1/suggest/typeahead?q=...&limit=10` (hardcoded `limit=10`, `offset` is never sent to the API), then slices the 10-item array with `const page = results.slice(skip)` (`tools.ts:1141`), while reporting `has_more: data.total > skip + page.length` (`tools.ts:1154`). Whenever `data.total > 10` and a client requests `offset: 10` to fetch page 2, `results.slice(10)` returns `[]` (`showing: 0`) while still claiming `has_more: true`!
     - Additionally, `offset` is validated only as `z.number().optional()` (`tools.ts:1059`), so negative numbers (e.g., `-1`) return the last item via `Array.prototype.slice(-1)` instead of failing validation.
  2. **`tools/list` cursor handling:**
     - Current per-server tool counts are small (broad: 10, connector: 8, `company-check`: 28, `eu-vat-check`: 7, `web-reader`: 5), so returning all tools in one page without `nextCursor` is valid under the spec (and deterministic ordering is preserved because registration order is fixed, satisfying the `2026-07-28` deterministic-order `SHOULD`).
     - However, SDK v1.x `McpServer`'s `ListToolsRequestSchema` handler takes zero arguments and ignores `params.cursor`, rather than rejecting invalid cursors with `-32602` (`pagination.md:119`: *"Invalid cursors SHOULD result in an error with code -32602 (Invalid params)"*).
  3. **False `capabilities.tools.listChanged: true`:**
     - Although `mcp.ts:336` and `server.ts:41-43` pass `capabilities: { tools: {} }`, SDK v1.x's `McpServer.registerTool()` automatically registers `capabilities: { tools: { listChanged: true } }`. Neither the stateless HTTP server (which closes immediately after each POST and rejects GET) nor the stdio server (which fetches the catalog once at startup and never refreshes) can emit `notifications/tools/list_changed`. Clients that rely on `listChanged: true` to skip polling will never see catalog updates.

---

### 7. [P2] Tool Definitions: Lossy `inputSchema` Conversion, Missing Icons & Server Metadata, Stale Categories, and Read/Write Conflation

- **Codebase locations:**
  - `packages/mcp-server/src/tools.ts:250-306` (`jsonSchemaPropertyToZod` / `buildInputSchema`)
  - `packages/mcp-server/src/tools.ts:788-793` (`annotations.title` only in connector mode)
  - `packages/mcp-server/src/tools.ts:804, 836, 941, 960, 1051-1062, 1280, 1342, 1579-1628`
  - `packages/mcp-server/src/entry-points.ts:39, 137-156`
  - `apps/api/src/routes/mcp.ts:332-337` and `packages/mcp-server/src/server.ts:35-40` (`McpServer` info)
  - `packages/mcp-server/server.json:1-37` and `packages/mcp-server/entry-points/*/server.json`
  - `apps/api/src/web3-assurance/routes.ts:48-55`
- **Specification & sources (read 2026-12-21):**
  - `https://modelcontextprotocol.io/specification/2026-07-28/server/tools` (lines 293-319, 675-686)
  - `https://modelcontextprotocol.io/specification/2026-07-28/basic/index` (`icons` lines 464-514; JSON Schema 2020-12 lines 255-326)
  - `https://modelcontextprotocol.io/specification/2026-07-28/schema` (`Implementation`, `Tool`, `ToolAnnotations`)
  - `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json`
- **What is wrong or missing:**
  1. **Lossy `inputSchema` conversion on narrow entry points (`tools.ts:250-306`):**
     - `jsonSchemaPropertyToZod` converts `array` to `z.array(z.unknown())` (dropping `items`), `object` to `z.record(z.unknown())` (dropping nested `properties`/`required`), and drops `minimum`, `maximum`, `minLength`, `maxLength`, `pattern`, `format`, `default`, `additionalProperties`, `oneOf`/`anyOf`, and non-string `enum`s.
     - Auditing all 39 narrow entry-point manifests confirms **12 of 39** (`uk-company-data`, `us-company-data`, `french-company-data`, `spanish-company-data`, `belgian-company-data`, `austrian-company-data`, `norwegian-company-data`, `finnish-company-data`, `estonian-company-data`, `canadian-company-data`, `japanese-company-data`, `sanctions-check`) have JSON Schema keywords that are silently stripped before reaching MCP clients.
  2. **Weak parameter schemas & stale category list on meta-tools:**
     - `strale_execute.max_price_cents` (`tools.ts:960`) is `z.number().optional()` (allows floats and negative/zero values), whereas `strale_execute_batch.max_total_price_cents` (`tools.ts:1018-1021`) properly uses `z.number().int().positive()`.
     - `strale_search.category` (`tools.ts:1051-1058`) lists 12 hardcoded categories in its description (`company-data, compliance, validation, data-extraction, developer-tools, web3, security, domain-intel, recruiting, sales, legal, text`). Checking all 361 `manifests/*.yaml` shows 22 actual categories (`agent-tooling`, `company-data`, `competitive-intelligence`, `compliance`, `content-writing`, `data-extraction`, `data-processing`, `developer-tools`, `document-extraction`, `file-conversion`, `finance`, `financial`, `media`, `monitoring`, `security`, `text-processing`, `trade`, `utility`, `validation`, `web-intelligence`, `web-scraping`, `web3`). Five advertised categories (`domain-intel`, `recruiting`, `sales`, `legal`, `text`) do not match any manifest `category:` value, while major categories like `finance`, `document-extraction`, and `web-scraping` are omitted.
     - `strale_web3_assurance` (`tools.ts:1579-1668`) is registered on broad `/mcp` and stdio even though `POST /v1/web3-assurance` is switched off by default and returns `503` (`web3-assurance/routes.ts:48-55`), and it is annotated `readOnlyHint: true, destructiveHint: false` (`tools.ts:1583`), which will be incorrect once billing is added.
     - Zod v3 + SDK v1.x serializes schemas as Draft-07 (`$schema: "http://json-schema.org/draft-07/schema#"`). Draft-07 is still permitted when `$schema` is explicitly included, but JSON Schema `2020-12` is now the recommended default (`basic/index.md:263-266`; SDK v2 + Zod v4 emits `2020-12` natively).
  3. **Read/write conflation on `strale_execute` (`tools.ts:941`):**
     - `strale_execute` executes both free read-only lookups (`iban-validate`, `dns-lookup`, `email-validate`) and paid wallet-debiting calls, so it is annotated `readOnlyHint: false, destructiveHint: true`. This causes clients (Claude, ChatGPT, Cursor) to show destructive-action confirmation prompts on free read-only checks, and Anthropic's Claude Directory review guidelines explicitly flag catch-all tools that mix read-only and state-changing operations. (Splitting or adding a dedicated `readOnlyHint: true` free-tool executor — or relying on narrow entry points, which already set `readOnlyHint: true` on free tools at `entry-points.ts:144-145` — resolves this.)
  4. **Inconsistent `annotations.title`:**
     - `tools.ts:792-793` only populates `annotations.title` when `opts.connector === true`. Broad `/mcp`, stdio, and narrow `/mcp/:entry` (`entry-points.ts:144-146`) omit `annotations.title`, even though `ToolAnnotations.title` is part of the core spec and clients/directories (including Claude's directory validator, per `tools.ts:788-791`) check it.
  5. **Missing `Implementation` metadata and zero `icons` (SEP-973):**
     - `mcp.ts:333` and `server.ts:36-39` instantiate `McpServer` with only `{ name, version }`, omitting `title` (despite `EntryPoint.title` already existing at `entry-points.ts:39`), `description` (added in `2025-11-25`), `websiteUrl`, and `icons` (SEP-973).
     - None of the tool definitions (`tools.ts`, `entry-points.ts`), `mcp-server-card.ts`, or the four MCP Registry `server.json` files (`packages/mcp-server/server.json` and `packages/mcp-server/entry-points/*/server.json`) include `icons` (`2025-12-11/server.schema.json:438-444`). The four `server.json` files also omit `remotes[].headers` declaring the optional `Authorization: Bearer` header (`server.schema.json:544-550`), and `packages/mcp-server/server.json` uses the valid `2025-12-11` schema (latest released version per `registry/docs/reference/server-json/CHANGELOG.md`, read 2026-12-21).

---

### 8. [P2] Error-Handling Gaps, Missing Fetch Timeouts, and Async `202` Dead-End on Narrow Servers

- **Codebase locations:**
  - `packages/mcp-server/src/tools.ts:216-246` (`stralePost` has no `AbortSignal.timeout`)
  - `packages/mcp-server/src/tools.ts:468-550` (`executeCapability`: no `try/catch` around `stralePost`; async `202` polling text at lines 478-494; mixed JSON vs plain-text errors)
  - `packages/mcp-server/src/tools.ts:614-642` (`executeBatch`: no `try/catch` around `stralePost`; mixed error format)
  - `packages/mcp-server/src/entry-points.ts:120-161` (no polling tool registered for async `202` results)
  - `apps/api/src/routes/mcp-entry-points.test.ts:120-122` (unknown tool returns `isError: true` instead of `-32602`)
  - Minor doc drift: `apps/api/src/routes/mcp.ts:4` ("229 tools"), `packages/mcp-server/README.md:78, 238`, `packages/mcp-server/llms-install.md:48-49`
- **Specification & sources (read 2026-12-21):**
  - `https://modelcontextprotocol.io/specification/2026-07-28/server/tools` (Error Handling lines 741-790)
  - `https://modelcontextprotocol.io/extensions/tasks/overview`
- **What is wrong:**
  1. **Good baseline:** Tool execution errors in `tools.ts` consistently set `isError: true` (including invalid slugs, missing auth, insufficient balance, 429 rate limits, and 4xx/5xx API failures), enabling LLM self-correction per SEP-1303 and `2026-07-28/server/tools.md:764-790`.
  2. **Unhandled fetch errors & missing timeouts:** Unlike `strale_trust_profile` (`tools.ts:1409`, 15s timeout + `try/catch`) and `strale_transaction` (`tools.ts:1508`, 15s timeout + `try/catch`), `straleGet` (`tools.ts:208`) and `stralePost` (`tools.ts:238`) set no `AbortSignal.timeout`, and `executeCapability` (`tools.ts:468`) and `executeBatch` (`tools.ts:614`) do not wrap `stralePost` in `try/catch`. A hung upstream request can hold the HTTP worker until proxy timeout, and network errors rely on SDK v1.x's generic catch block.
  3. **Inconsistent error payloads:** Within the same tool (`strale_execute`), pre-flight errors return structured JSON (`tools.ts:422, 431, 440, 506, 981`) while API `>= 400` errors return formatted plain text (`tools.ts:536-549`), and `strale_balance`/`strale_trust_profile`/`strale_transaction`/`strale_web3_assurance` return raw prose strings. Standardizing on one predictable structure improves agent recovery.
  4. **Async `202` polling dead-end on narrow entry points:** When `/v1/do` returns `202 Accepted`, `executeCapability` (`tools.ts:478-494`) returns `{ status: "executing", transaction_id, poll_url }` as text. Narrow entry points (`entry-points.ts`) do not expose `strale_transaction` (or MCP Tasks `io.modelcontextprotocol/tasks`), so an MCP-only client without raw HTTP access has no tool to fetch the completed result.
  5. **Unknown tool error code (SDK v1.x quirk):** `2026-07-28/server/tools.md:745-762` specifies that calling an unknown tool is a **Protocol Error** (JSON-RPC `-32602`), not a Tool Execution Error (`isError: true`). SDK v1.x `McpServer` catches its own `McpError(InvalidParams, "Tool ... not found")` and converts it to `isError: true` (as observed in `mcp-entry-points.test.ts:121-122`). Upgrading to SDK v2 should be checked for spec-compliant `-32602` behavior.
  6. **Documentation drift in `packages/mcp-server/`:**
     - `apps/api/src/routes/mcp.ts:4` claims *"Exposes the same 229 tools as the stdio MCP server"* (actually 10 meta-tools).
     - `packages/mcp-server/README.md:78` states *"`strale_execute` and `strale_balance` require authentication"* (contradicting line 162, which notes free-tier `strale_execute` works without an API key), and line 238 omits `strale_execute_batch`.
     - `packages/mcp-server/llms-install.md:48-49` warns that a placeholder `Authorization` header breaks free tools, contradicting `apps/api/src/routes/mcp.ts:403-407` and `apps/api/src/routes/mcp-connector.test.ts:240-265` (which explicitly ignore placeholder tokens).

---

## Newer MCP Features Rewarded by Directories & Major Clients (Claude, ChatGPT, Cursor)

Verified against official docs and the MCP Extension Support Matrix (`https://modelcontextprotocol.io/extensions/client-matrix`, `https://modelcontextprotocol.io/extensions/apps/overview`, `https://developers.openai.com/plugins/build/mcp-server`, read 2026-12-21):

| Feature | Spec / Extension | Rewarded By | Relevance to Strale |
|---|---|---|---|
| **Dual-era `2026-07-28` + `2025-11-25` (`server/discover`, `ttlMs`/`cacheScope`, stateless `_meta`)** | Core `2026-07-28` (`@modelcontextprotocol/server@2.6.0`) | All modern clients & gateways; enables prompt-cache reuse and zero-handshake latency | **High.** Strale is already stateless — moving to SDK v2 + `@modelcontextprotocol/hono` gives spec-native statelessness, `ttlMs`/`cacheScope`, and avoids v1.x EOL (~Jan 2027). |
| **`outputSchema` + `structuredContent`** | Core `2025-06-18` → `2026-07-28` (SEP-2106) | **ChatGPT** (Apps SDK), **Claude**, **Cursor**, typed SDK clients | **High.** All 361 manifests already have `output_schema`; wiring `outputSchema` + `structuredContent` (with text fallback) unlocks validated outputs and UI widgets. |
| **MCP Apps (`io.modelcontextprotocol/ui`)** | Stable extension (`ext-apps`, `ui://` sandboxed HTML) | **Claude (web & Desktop)**, **ChatGPT** (Apps SDK widgets), **Cursor**, **VS Code Copilot**, **Goose** | **High differentiation.** Ideal for high-value Strale outputs: interactive KYB/company dossiers, sanctions/PEP screening cards, invoice verification reports, and wallet/pricing previews directly inside chat. |
| **Standardized `icons` (light/dark) & `Implementation` metadata** | Core `2025-11-25` (SEP-973) & `server.json` `2025-12-11` | **Claude**, **Cursor**, **VS Code**, **MCP Registry**, directories | **Quick win.** Add SVG/PNG `icons` (light + dark), `title`, `description`, and `websiteUrl` to `McpServer`, tools, Server Cards, and `server.json`. |
| **Multi-client OAuth 2.1 (CIMD + RFC 9728 + RFC 9207 `iss` + CORS)** | Core `2026-07-28` Auth | **Claude Directory** (required), **ChatGPT Directory** (required), **Cursor** (native Connect UI), **VS Code** | **High.** Strale already built 90% of this for `/mcp/connector`; widening CIMD/DCR beyond `claude.ai`/`claude.com` (with safe domain/SSRF policy + CORS on `/oauth/*`) unlocks ChatGPT and Cursor one-click connect. |
| **MCP Tasks (`io.modelcontextprotocol/tasks`)** | Beta (destined for Core, SEP-2663) | Long-running agent clients & frameworks (growing host adoption) | **Medium–High.** Clean replacement for Strale's ad-hoc `202` `poll_url` text response on >10s capabilities and `strale_execute_batch`. |
| **SEP-2127 Server Cards + AI Catalog `1.0`** | Beta extension (`ext-server-card`) | Emerging domain-level auto-discovery (Goose, registries, IDE autoconfig) | **Medium.** Serves `GET /mcp/server-card` + `/mcp/<entry>/server-card` (`application/mcp-server-card+json`) and upgrades `/.well-known/ai-catalog.json` to `1.0`. |
| **Skills over MCP (`io.modelcontextprotocol/skills`)** | Beta extension (`ext-skills`) | **ChatGPT** (partial support per `client-matrix.md:47`), coding agents | **Medium.** Strale already publishes `/SKILL.md` (`apps/api/src/routes/skill.ts`); exposing workflow skills as MCP resources lets MCP clients discover KYB / compliance workflows natively. |
| **Clean read/write tool separation & non-directive descriptions** | Directory policy (Claude, ChatGPT) | **Claude Connectors Directory**, **ChatGPT Apps Directory** | **High for directory approval.** Keep `/mcp/connector` non-directive (already tested in `mcp-connector.test.ts`), and consider separating free read-only execution from paid wallet-debiting execution. |
| **Directory-specific extras (ChatGPT)** | OpenAI directory guidelines | **ChatGPT Apps Directory** | Requires `/.well-known/openai-apps-challenge` domain verification, public privacy policy, non-MFA/non-API-key-paste reviewer demo login, and test cases. |

---

## Prioritized Remediation Order

1. **Immediate quick fixes (before SDK v2 migration):**
   - Return HTTP `405 Method Not Allowed` with `Allow: POST, OPTIONS` on `GET`/`DELETE` in `apps/api/src/routes/mcp.ts:522-546`.
   - Enable `Origin` validation (returning `403` for disallowed browser origins while allowing absent `Origin` for non-browser clients) in `apps/api/src/routes/mcp.ts`.
   - Fix `strale_search` pagination bug (`tools.ts:1073, 1141`: forward `offset` / increase fetch window, and enforce `.int().min(0)` on `offset`; also `.int().positive()` on `max_price_cents` and update the stale `category` description).
   - Add CORS middleware for `/oauth/*` (`apps/api/src/app.ts`) and handle `strale_transaction` auth cleanly in connector mode (`apps/api/src/routes/mcp.ts:262-285`, `tools.ts:1526-1537`).
   - Add `try/catch` + `AbortSignal.timeout` to `stralePost` / `executeCapability` / `executeBatch`.
   - Populate `title`, `description`, `websiteUrl`, and `icons` on `McpServer`, `annotations.title` on all endpoints, and `icons` + `remotes[].headers` in `server.json`.
2. **High-value conformance & client-reward upgrades:**
   - Migrate from `@modelcontextprotocol/sdk@1.27.1` to `@modelcontextprotocol/server@2.6.0` + `@modelcontextprotocol/hono` (and Zod v4 / Standard Schema) for dual-era `2026-07-28` + `2025-11-25` support (`server/discover`, `resultType`, `ttlMs`/`cacheScope`, `Mcp-Method`/`Mcp-Name`, JSON Schema 2020-12, accurate `listChanged: false`, spec-compliant `-32602` on unknown tools/invalid cursors).
   - Add `outputSchema` and `structuredContent` (with `TextContent` fallback) to all meta-tools and narrow entry-point tools (and preserve full JSON Schema constraints in `entry-points.ts` instead of lossy `jsonSchemaPropertyToZod`).
   - Implement SEP-2127 `GET /mcp/server-card` (+ `/mcp/<entry>/server-card`) conforming to `ext-server-card/schema.json` and upgrade `/.well-known/ai-catalog.json` to AI Catalog `1.0` (keeping `/.well-known/mcp.json` as a legacy alias if needed).
   - Generalize OAuth 2.1 client support beyond `claude.ai`/`claude.com` (with SSRF-hardened CIMD + cache-header compliance) and expose RFC 9728 metadata for all OAuth-capable endpoints so ChatGPT and Cursor can connect natively.
3. **Differentiating extensions:**
   - Adopt **MCP Tasks** (`io.modelcontextprotocol/tasks`) for async `202` capabilities and `strale_execute_batch`.
   - Build **MCP Apps** (`io.modelcontextprotocol/ui`) views for flagship KYB, company profile, and sanctions screening results in Claude, ChatGPT, and Cursor.

---

## Caveats & Verification Notes

- **Static code and specification audit only:** No live HTTP requests were sent to production `api.strale.io`, no `.env` or production database was accessed, and no tests were executed against production. Findings about runtime responses (such as SDK v1.x's `McpServer` setting `listChanged: true`, ignoring `cursor`, defaulting `_enableDnsRebindingProtection` to `false`, and wrapping unknown-tool errors as `isError: true`) were verified directly against the upstream `@modelcontextprotocol/sdk` `v1.x` source (`https://github.com/modelcontextprotocol/typescript-sdk/tree/v1.x`, read 2026-12-21) and Strale's own route/unit tests (`apps/api/src/routes/mcp-connector.test.ts`, `mcp-entry-points.test.ts`).
- **Directory policies evolve frequently:** Specific Claude Connectors Directory and ChatGPT Apps Directory review heuristics (e.g., reviewer demo account expectations, screenshot counts, domain verification tokens) were gathered from public documentation and secondary developer guides on 2026-12-21 (moderate confidence for non-primary guide details; high confidence for all normative `modelcontextprotocol.io`, `ext-server-card`, `registry`, `typescript-sdk`, and `developers.openai.com` primary sources).
- **MCP `2026-07-28` client adoption:** While `2026-07-28` is the official `/specification/latest` revision and `@modelcontextprotocol/server@2.6.0` is the stable TypeScript SDK release line as of 2026-12-21, many deployed MCP clients still negotiate `2025-11-25` or `2025-03-26`. Any upgrade should preserve **dual-era** (`2026-07-28` + `2025-11-25`) compatibility rather than dropping `initialize`.
