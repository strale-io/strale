# strale-mcp: a repeated call after the client gave up is not charged twice

**Problem.** An MCP client that stops waiting (many do after about 60 seconds) never sees the answer or its `idempotency_key`. When it asked again, the local server sent a new key and the call was charged again. Same in 0.2.13 and 0.3.0.

**Change.** `packages/mcp-server/src/lost-answers.ts`, used by the stdio server for `strale_execute` and `strale_execute_batch` with an API key. An identical call made while the first is running, or within 10 minutes of an answer the client had stopped waiting for, gets the first call's answer. A call with its own `idempotency_key` is left alone, and an error for a call that charged nothing is not kept. At most 500 unseen answers are kept; a running call is never dropped.

**Not covered.** The hosted servers, which handle each request on its own; a restart of the local server; and a client that never says it stopped waiting (`notifications/cancelled`; the current TypeScript and Python SDKs do, version 1 of the Python SDK does not) and repeats after the first call ended; and a client that gives up just as the answer is sent.

**Not released.** npm users get it with the next `strale-mcp` version, which needs its own yes and version bump.
