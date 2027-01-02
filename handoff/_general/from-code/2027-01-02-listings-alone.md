Intent: do the marketplace and directory work that needs nobody's account.

- `/docs/mcp` has one-click install links for VS Code, Cursor and Replit.
- Our remote MCP config said `"type": "streamableHttp"`, which Claude Code skips. It now says
  `"http"` and names its clients; Cline keeps `streamableHttp`. npm shows this with the next
  `strale-mcp` release.
- `composio-strale` 0.2.0 (not released) runs a paid tool only when its price was approved. Merge PR
  1296 only after 0.2.0 is on PyPI.
- Every x402 tool whose 402 named no fields now names its inputs and outputs.
- Five submission texts are in `docs/release/directory-submissions/`; nothing was sent. The AI SDK
  registry pull request needs https://strale.io/docs/sdks#ai-sdk live first.
