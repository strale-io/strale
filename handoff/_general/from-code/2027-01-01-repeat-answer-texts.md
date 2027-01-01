Intent: say in every customer text about repeating a call that posts written by other people are sent once and not kept.

PR #1546 follows #1540. It changes the REST API and SDK pages, the A2A error and the source text of the client packages. What a call costs or returns does not change.

Left to do: nothing was published. npm and PyPI keep the old sentences until the next release of `strale-mcp`, `straleio` (both), `strale-cli`, `ai-sdk-strale`, `straleio-langchain`, `langchain-strale`, `crewai-strale` and `composio-strale`. Releases are Petter's. `n8n-nodes-strale` and `zapier-strale` say the same as before: they run only checks that return no posts.

`packages/mcp-server/src/charge-safety.ts` is the file to edit; `packages/mcp-server/tests/charge-safety.test.mjs` fails when a TypeScript or Zapier copy differs. The Python copies are compared only between `langchain-strale` and `crewai-strale`, so change `sdk-python` and `composio-strale` by hand.
