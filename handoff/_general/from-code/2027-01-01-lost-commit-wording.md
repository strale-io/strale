Intent: never say "not charged" about a call whose last commit succeeded while its acknowledgement was lost.

An error from the write that ends a call does not say that nothing was written. `confirmedEnd`
(`apps/api/src/lib/do/late-call.ts`) reads the record before anyone is told what the call cost.
When the record cannot be read, the answer says that the charge is not known and where to look.
Single calls, jobs, batches, bundles and the x402 routes use it. `test-support/lossy-database.ts`
breaks the connection after a commit; `routes/lost-commits.integration.test.ts` runs every route on it.

Open, older and not changed here: the `postgres` driver (3.4.8) throws outside any promise when a
connection breaks between two statements of a transaction, and that ends the whole API process
(`Cannot read properties of null (reading 'write')`). Seen with the driver alone.

## Resume

- Done: code, tests, a fault planted for each route, and the live run in the pull request.
- Left: review, CI, merge.
