# The MCP servers no longer stop at EUR 2.00

Intent: a tool or bundle that costs more than EUR 2.00 should run through the hosted MCP
server, the Claude connector and `strale-mcp` without the agent having to guess a maximum,
while a maximum that somebody did set still holds.

- With no `max_price_cents` on the call and no `STRALE_MAX_PRICE_CENTS` on the server, the limit
  is the price in the catalogue the server loaded. `priceLimit` in `packages/mcp-server/src/tools.ts`
  holds the whole order: caller, free tool, server, listed price, unknown price (refused).
- That limit is the price the server holds when the call runs, not the price the agent saw. So the tool
  texts ask the agent to send the price it saw as `max_price_cents`, and a paid search result carries
  that field. It is left out above an operator's limit, or when that limit cannot be read: a caller's maximum
  would override it.
- A price that rose after the catalogue was loaded is refused, uncharged, with both amounts.
- The local server loads the catalogue at start. If that failed, a call now tries once more (5 s),
  calls at the same moment share that try, and the next one comes 30 s after a failure at the earliest.
- A limit in `STRALE_MAX_PRICE_CENTS` that is not whole digits refuses paid calls that send no maximum.
- Free tools are unchanged: without a maximum somebody chose, they send 1 cent and are never paid for.
- The narrow servers (`/mcp/<name>`) now take `max_price_cents` for paid tools. It was dropped before.
- npm still serves 0.3.1, which uses EUR 2.00. The docs say so until the next release. After it,
  `MCP_LAST_VERSION_WITH_MAX_PRICE` in `apps/web/src/content/docs-facts.ts` can stay as it is.
- Same EUR 2.00 default, not touched: `apps/api/src/routes/a2a.ts`, `packages/ai-sdk-strale`,
  `packages/langchain-strale`, `packages/composio-strale`.
