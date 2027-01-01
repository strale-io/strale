Intent: make the commands people copy from tool pages work when an example input holds an apostrophe.

- `apps/web/src/lib/snippets.ts` put the request body between single quotes as it was. One apostrophe made the shell refuse the command; a pair vanished without an error, as in the code examples on five tool pages. All curl commands with an example input (tools, bundled checks, x402, the docs pages and the front page) now go through one quoting function.
- `apps/web/test/snippets.test.ts` runs the generated commands in a real shell and reads back what curl would get.
