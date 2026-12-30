Intent: record why `broken-link-check` could not read a single link on its first evening in production, and what to do before the next new tool.

# broken-link-check inside the API server (30 December 2026)

- Onboarded hidden on 30 December (19:15 Stockholm). Its known answer failed at onboarding and in the first scheduled test: "None of its 4 could be: ." for https://www.rfc-editor.org/rfc/rfc2606.html.
- Cause: `serve()` from `@hono/node-server` replaces the global `Response` (and `Request`) with its own class. `response instanceof Response` is then false for every `fetch()` answer. Tests and stand-alone scripts keep the native class, so nothing showed it.
- A page that also had a link with an unusable address could come back as a success with links missing from the counts. The tool was hidden the whole time. It now fails when the counts do not add up.
- Fix: strale-io/strale#1467. `global-response-instanceof.guard.test.ts` stops new uses.

## Next

1. After the merge and deploy: check that all five suites pass in production (`test-scheduler-tested` with `@capability_slug="broken-link-check"`).
2. The failed tests of this evening count in the promotion evidence (95 % pass rate): work out the earliest listing day again.
3. Before a new tool is called tested, run it once in a process where the server's listener is loaded (`getRequestListener` from `@hono/node-server`), or through the local stack in `docs/VERIFY.md`. This holds for the four approved tools too.
4. For the one-step launch (P-020): onboarding reported `ready=true` although the known answer had failed, and gave only "Execution was refused or unavailable." It should stop there and name the real error.
