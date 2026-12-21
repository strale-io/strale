Intent: upgrade sharp, hono, @modelcontextprotocol/sdk past their advisories; drop proven-unused deps; restrict decoded image formats.

- sharp 0.35.3 -> 0.35.6 (apps/api); c2pa-node's nested 0.34.3 replaced via root `overrides` (sharp 0.35.6; c2pa-node uses it for thumbnails only). One sharp in the tree.
- hono 4.13.5 -> 4.13.27; /v1/internal/* 401 coverage already in routes/internal-auth.test.ts.
- @modelcontextprotocol/sdk 1.27.1 -> 1.32.3 (apps/api, packages/mcp-server). No version bumps, nothing published.
- Removed: @x402/evm, @x402/hono, p-limit (apps/api), esbuild (mcp-server), zapier-platform-schema (zapier-strale). Root esbuild kept (apps/web browser tests import it). Added bs58 ^6.0.0 to apps/api.
- image-resize and OCR engine now refuse SVG/HEIF/AVIF input from the header (tests added).
- Not fixed: remaining audit findings (axios, fast-uri, handlebars etc.) are outside this lane.
