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

The deploy log should show `mcp-http-catalog-loaded` and then
`mcp-http-prewarm-done` just after start, with no `mcp-http-catalog-load-failed`.
