Intent: say in every customer text about repeating a call that posts written by other people are sent once and not kept.

PR #1546 follows #1540. It changes the REST API and SDK pages, the A2A error, the package READMEs and the error messages of the client packages. What a call costs or returns does not change. An error message names the exception only when the tool that was called is one whose posts are not kept; other tools keep their old text. The A2A error works the same way.

The two sentences #1540 had added to `packages/mcp-server/src/tools.ts`, about `idempotency_key` for one call and for a batch, are changed here. Every agent gets those texts with every request, so they no longer name the exception: they say that a repeat "returns what was recorded", which is true for every tool.

Left to do: nothing was published. npm and PyPI keep the old sentences until the next release of `strale-mcp`, `straleio` (both), `strale-cli`, `ai-sdk-strale`, `straleio-langchain`, `langchain-strale`, `crewai-strale` and `composio-strale`. Releases are Petter's. `n8n-nodes-strale` and `zapier-strale` say the same as before: they run only checks that return no posts, so they pass no tool name.

The tools are listed by slug as `ANSWERS_NOT_KEPT` in `packages/mcp-server/src/charge-safety.ts` and as `_ANSWERS_NOT_KEPT` in the Python packages. Whoever adds a tool to `apps/api/src/lib/not-kept-outputs.ts` adds it to those lists too; `apps/api/src/lib/not-kept-outputs.test.ts` fails until they match. PR #1541 adds such a tool, `public-posts-search`.

`packages/mcp-server/src/charge-safety.ts` is the file to edit; `packages/mcp-server/tests/charge-safety.test.mjs` fails when a TypeScript, n8n or Zapier copy differs, or when the Python copies in `langchain-strale`, `crewai-strale` and `sdk-python` differ from each other. `composio-strale` has its own text in `composio_strale/toolkit.py`; change it by hand.
