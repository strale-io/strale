Intent: never say "not charged" about a call whose last commit succeeded while its acknowledgement was lost.

An error from the write that ends a call does not say that nothing was written. `confirmedEnd`
(`apps/api/src/lib/do/late-call.ts`) now reads the record before anyone is told what the call cost.
When the record cannot be read, the answer says that the charge is not known and where to look.
It is used by the single call, jobs, batches, bundles and the x402 routes.

Stacked on `claude/late-call-tests` (PR 1545).

## Resume

- Done: the code, and `apps/api/src/routes/lost-commits.integration.test.ts` with its broken
  connection in `src/test-support/lossy-database.ts`. 23 of its tests passed; the last one
  ("takes only its own write for a recorded one") had not been run when this was written.
  20 affected route test files passed, `do.async.test.ts` after a correction.
- Left: the remaining x402, wallet, list and monitor test files, planted faults for each rail, the
  live run from `docs/VERIFY.md`, `npm run preflight`, a draft pull request with base
  `claude/late-call-tests`.
- Next command, from `apps/api` with `DATABASE_URL_TEST` pointing at a local database:
  `npx vitest run src/routes/lost-commits.integration.test.ts`
