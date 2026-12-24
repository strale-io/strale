Intent: make a bundle give the same answer whatever the timing of its steps, by letting a step read the results of earlier groups only.

## What was wrong
Steps of one parallel group start together. Each first waits for a database check (`assertGuardedAllow`) and only then reads its inputs from the live results. A sibling that finished before that check gave it a value that it normally does not get. It showed as a test in `bundle-subject.billing.integration.test.ts` that failed now and then.

## What changed
`apps/api/src/lib/solution-executor.ts` copies the results before a group starts. The three places that read earlier results use the copy: the inputs, what the answer rests on, and whether a summary has something to summarise. Writes are unchanged.

## Which bundles referred to a step beside them
All 111 bundles in the repository and the 94 on the public API were read on 24 December 2026.
- In the repository: none.
- On the public API: only `repo-health-check`. Its dependency, licence and secret steps read the analysis that runs in the same group. PR 1331 (startup block 0196) puts the analysis first, so nothing about it is changed here.

A buyer could not get a wrong value. The licence step is the only one the analysis had a value for, and it normally runs without it. If its database check had taken longer than the whole analysis (several web requests and a model call), it would have checked the licence and the run would have read `completed` instead of `partial`, at the same price. The dependency and secret steps never got anything, because the analysis did not return those fields. Whether it ever happened was not looked up.

## Together with the open pull requests
- PR 1324 merges without a conflict, but its new line `missingName(inputMap, stepInput, completedSteps)` has to become `missingName(inputMap, stepInput, earlierSteps)`. Whichever lands second makes that change.
- PR 1343 and PR 1331 merge without a conflict and need no change. Gates look at a whole group after it has finished, so they keep the live results.

## Evidence
`archive/receipts/2026-12-24-test-run-bundle-step-order*.json`: the new tests on the old code (4 of 8 fail, three times out of three), ten runs of the test that failed now and then, and the related files.
