Intent: stop a stray unhandled promise rejection from killing the API, after the 2026-12-07 outage.

## What happened
- 2026-12-07 18:25 UTC (19:25 Stockholm) deployment ecf77b16 died on an unhandled rejection:
  `DOMException [TimeoutError]: The operation was aborted due to timeout` from an
  `AbortSignal.timeout()`. The stack has no app frames, so the source is not known.
- Railway did not restart the service. The master session restarted it by hand; the API was
  back at 18:37:53 UTC (about 12.5 minutes down).

## Fix
- `apps/api/src/lib/process-guards.ts`: an `unhandledRejection` listener that logs
  `process.unhandled_rejection` (name, message, stack, running count) and keeps serving.
  `uncaughtException` stays fatal on purpose.
- Installed first thing in `main()` in `apps/api/src/index.ts`.
- Test: `apps/api/src/lib/process-guards.test.ts`, including a real stray
  `AbortSignal.timeout` rejection reaching the guard.

## Follow-up
- Search Better Stack / Railway logs for `process.unhandled_rejection`. Each line's stack names
  the missing `.catch`; fix it at the source.
- Railway restart policy set to ON_FAILURE in the same session, so a real crash restarts.
