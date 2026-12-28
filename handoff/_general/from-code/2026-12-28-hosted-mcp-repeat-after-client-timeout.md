# Hosted MCP: a repeated call after the client gave up is not charged twice

**Problem.** A client that stops waiting for a paid call never sees the answer or its `idempotency_key`. When it asked again, the hosted endpoints ran and charged the call again. strale-mcp 0.3.1 fixed this for the local server only. Reproduced on `/mcp`, `/mcp/connector` and `/mcp/<entry>`, both for a client that sends `notifications/cancelled` and for one that closes the connection.

**Change.** `apps/api/src/lib/hosted-lost-answers.ts` uses the rules of `strale-mcp/lost-answers` for the hosted endpoints. An answer is found only with the credential and at the endpoint of the call it belongs to. A `notifications/cancelled` arrives as a POST of its own and is matched to the running call. The narrow entry points now use the same rules.

The kept answers now also have a total size limit (32 million characters), and an answer leaves memory once it is collected.

A closed connection no longer logs an unhandled rejection. It logs `mcp-http-client-left` instead, which shows how often clients leave.

**Not covered.**

- A deploy or restart, which clears what is remembered.
- More than one replica: the store is in memory. Production ran one on 2026-12-28.
- A connector client whose OAuth access token was renewed between the two calls (tokens last an hour).
- A client that neither says that it stopped waiting nor closes the connection (version 1 of the Python SDK), when it repeats after the first call ended.
- A client that gives up just as the answer is sent, or whose `notifications/cancelled` is refused by the limit of 60 requests a minute.
- An answer dropped to make room: all accounts share 500 answers and 32 million characters.

**Behaviour to know about.** A key that was revoked in the meantime gets the API's refusal, not the kept answer. Identical calls made at the same time wait for each other; when they fail without a charge, they run one after another.

**After deploy.** Check that `/mcp` answers and that a normal call works. What Claude does when it stops waiting has not been tried.
