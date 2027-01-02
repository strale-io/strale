Intent: do the marketplace and directory work that needs nobody's account.

- `/docs/mcp` has one-click install links for VS Code, Cursor and Replit.
- Our remote MCP config said `"type": "streamableHttp"`, which Claude Code skips. It now says
  `"http"` and names its clients; Cline keeps `streamableHttp`. npm shows this with the next
  `strale-mcp` release.
- `composio-strale` 0.2.0 (not released) runs a paid tool only when its price was approved. Merge PR
  1296 only after 0.2.0 is on PyPI.
- The x402 field lists are their own change, on `feat/x402-field-list`.
- `cz-company-data`, `eurostat-data` and `linkedin-url-validate` now name strale.io, not strale.dev,
  in their User-Agent.
- Five submission texts are in `docs/release/directory-submissions/`; nothing was sent. Three
  hold an instruction for Petter's browser agent (DEC-20270102-N): gold-402 now, Gemini when this is on
  `main`, and the AI SDK registry when https://strale.io/docs/sdks#ai-sdk is live. Tell Petter the same
  day. Merge after the change that records DEC-20270102-N.
