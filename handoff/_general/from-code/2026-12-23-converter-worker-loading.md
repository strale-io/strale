Intent: the page converter's worker is not stopped while it is loading.

On Node 22, stopping a worker thread that is still loading its imports can end the whole process instead of just the worker. No 22.x release fixes it; it is gone from 24.9.0. There is no sign that it has happened in production.

## What changed

In `apps/api/src/capabilities/lib/`:

- `readability-worker.ts` says once that it is ready, when its imports are loaded and it is listening.
- `readability-convert.ts`: every path that stops a worker goes through `ConverterThread`, which waits for that message. If the 8 s limit passes while the worker is still loading, the caller is refused as busy (`ConversionBusyError`: unbilled, retryable, no cooldown), and so is every page queued or arriving until the worker has loaded. Then the worker is stopped and the 5 s exit watchdog starts. No second worker runs beside the first.
- A worker that has not loaded 30 s after it was due to stop is stopped anyway, with the log line `readability-worker-load-timeout`.
- `stopConversionWorkers` waits in the same way, for at most 30 s plus the 5 s watchdog. Only tests and `scripts/robustness/r1-adversarial-case.mts` call it; the API's shutdown does not.
- A limit that passes after loading behaves as before.

New log lines: `readability-worker-slow-load` (the limit passed while loading) and `readability-worker-load-timeout`.

## Evidence

- `archive/receipts/2026-12-23-test-run-converter-worker-loading-before.json`: the tests on this branch with the two source files of `main` (1467fd83): 12 of 41 fail.
- `archive/receipts/2026-12-23-test-run-converter-worker-loading-after.json`: the same tests on this branch, all 41 pass.
- After the review: `archive/receipts/2026-12-23-test-run-converter-worker-loading-review-1-planted.json` has two faults planted (ready posted before the imports; the load timer no longer keeping the process up), and only the two new tests fail. `archive/receipts/2026-12-23-test-run-converter-worker-loading-review-1.json`: all 43 tests in the file pass without them.
- `archive/receipts/2026-12-23-sweep-converter-worker-loading-real-stops.json`: 960 real workers stopped on Node 22.24.0, none before it was ready, no process failure. At the earlier rate of about 1 in 440, that would happen by chance about 11% of the time, so the order of events in the tests is the stronger evidence.

## What remains

- A worker still loading 30 s after it was due to stop is stopped while loading. The slowest load in the 960 took 1.9 s.
- A worker that never loads now holds the converter for up to 43 s (8 s limit, 30 s wait, 5 s watchdog), against 13 s before.
- If the main thread is blocked for about 7 s, the ready message is read late, and a slow page can be refused as busy instead of too complex.
- The API's shutdown ends the process without waiting for the converter, so it can still end a worker that is loading.
- **Longer term:** move CI and the Docker image to Node 24 together, before support for Node 22 ends on 2027-04-30. Node 24.9.0 or later does not have the fault.

## Next

Independent review: PASS WITH NITS at 6e09989a, rounds: 1; its points are addressed in tests and comments. The change since then is to be checked, then merge. After the deploy, look for the two log lines above; none is expected.
