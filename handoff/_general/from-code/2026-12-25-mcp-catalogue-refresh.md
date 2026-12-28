Intent: no caller of the hosted MCP server should wait for a routine reload of its tool catalogue.

## What lands

`apps/api/src/routes/mcp.ts` no longer fetches the two trust batches: nothing
read them (`registerStraleTools` declares both parameters and never uses them).
An expired copy is served while one shared reload runs, and every caller who
arrives during that reload gets the old copy, not only the one who started it.
That copy can be up to 30 minutes old after a quiet spell, older while reloads
keep failing. A copy older than 30 minutes makes callers wait for the reload, a
failed reload is not retried for 30 seconds while a copy exists, and a load that
hangs is dropped after 30 seconds.

The start-up warm-up moved from module import to the `serve()` callback in
`index.ts`. At import it asked this server's own API before it listened, so it
failed and still logged `mcp-http-prewarm-done`.

The published `strale-mcp` package is unchanged. Its stdio server still makes
the same unused trust fetches at start.

## After deploy

The warm-up only fills memory, so only the start-up log shows that it ran.
Whoever merges reports these on the pull request:

1. `GET /health` shows the merged commit.
2. The first `mcp-http-catalog-loaded` line after `Strale API running` has a
   `capabilities` number equal to the number of entries in
   `GET /v1/capabilities`. `mcp-http-prewarm-done` follows it, and there is no
   `mcp-http-catalog-load-failed`.
3. `strale_ping` on `/mcp` reports the same non-zero `capabilities_available`.
   This does not show that the warm-up ran: a ping loads an empty cache itself.
