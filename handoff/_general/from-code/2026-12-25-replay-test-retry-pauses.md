Intent: the slowest CI test file stops waiting out production retry pauses.

`upstream-failure-replay-unrecorded.test.ts` runs every unrecorded network tool against upstreams that always fail, so each tool that retries also waited its full pause before the second try.

## What changed

- `apps/api/src/lib/sleep.ts`: the pause as a small helper. The shared retry, the robots.txt retry, VIES and the Openapi resolver use it, with the same delays.
- The sweep mocks that helper, so its retries run without waiting. No fake timers: timeout guards are untouched.
- `apps/api/src/lib/sleep.test.ts`: the helper really waits, and each of the four callers still asks for its delay.
- VIES's retrying `catch` now carries a `degraded-ok` reason, and its entry left `upstream-catch-baseline.json`. The catch keeps the error and it is thrown, as before; only the text the guard fingerprints had changed.

## What remains

- Other tools still pause with their own `setTimeout`. In this file only `company-fundamentals` does (under one second in total).
