Intent: an MCP caller that asks for a dry run or a price limit gets it, or is refused, and is never charged instead.

- `strale_execute` takes `dry_run` for tools and bundles, on the hosted server, the connector and the local server. Both go to `POST /v1/do`, because `POST /v1/solutions/{slug}/execute` has no dry run and would run the bundle.
- Misspelt `dry_run` and `max_price_cents` (`packages/mcp-server/src/near-miss.ts`) are refused on `strale_execute`, `strale_execute_batch` and the narrow servers. The MCP SDK drops undeclared arguments before a tool sees them, so the check sits in the input schema. Other unknown arguments are still dropped.
- The narrow servers have no dry run, so `dry_run` itself is refused there.
- JSON errors gain `error_code` and `message`, and keep `error`.

Open: the npm package needs its own release. Up to 0.3.1 it ignores `dry_run` and runs the call. `POST /v1/solutions/{slug}/execute` still ignores `dry_run` in its body. A `dry_run` put inside `inputs` is still passed on as an input.
