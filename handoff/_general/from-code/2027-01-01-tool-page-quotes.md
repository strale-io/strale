Intent: make the commands people copy from tool pages work when an example input holds an apostrophe.

- `apps/web/src/lib/snippets.ts` put the request body between single quotes as it was, so an apostrophe ended the quote early and the shell refused the command. All generated curl commands (tools, bundled checks, x402) now go through one quoting function.
- `apps/web/test/snippets.test.ts` runs the generated commands in a real shell and reads back what curl would get.
