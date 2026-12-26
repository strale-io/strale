Intent: make a bundle give the same answer whatever the timing of its steps, by letting a step read the results of earlier groups only.

## What was wrong
Steps of one parallel group start together. Each first waits for a database check (`assertGuardedAllow`) and only then reads its inputs from the live results. A sibling that finished before that check gave it a value that it normally does not get. It showed as a test in `bundle-subject.billing.integration.test.ts` that failed now and then.

## What changed
`apps/api/src/lib/solution-executor.ts` copies the results before a group starts. The three places that read earlier results use the copy: the inputs, what the answer rests on, and whether a summary has something to summarise. The copy is in step order, so `$all_results` reaches the next group in the same order every time. Writes are unchanged.

A step may read only the groups before its own, and `$all_results` may not leave out steps beside it. `lib/solution-step-groups.ts` holds that rule. The gate both seed scripts use, `scripts/validate-solution-graph.ts` and the seed test (now with the KYB bundles and `$all_results`) all apply it. Before, only the seed test looked at groups, and only at `$steps` in the main catalogue.

## Which bundles referred to a step beside them
All 111 bundles in the repository and the 94 on the public API were read on 24 December 2026.
- In the repository: none.
- On the public API: only `repo-health-check`. Its dependency, licence and secret steps read the analysis that runs in the same group. PR 1331 (startup block 0196) puts the analysis first, so nothing about it is changed here.

A buyer could not get a wrong value. The licence step is the only one the analysis had a value for, and it normally runs without it. If its database check had taken longer than the whole analysis (several web requests and a model call), it would have checked the licence and the run would have read `completed` instead of `partial`, at the same price. The dependency and secret steps never got anything, because the analysis did not return those fields. Whether it ever happened was not looked up.

## Together with the open pull requests
- PR 1324 merges without a conflict, but its new line `missingName(inputMap, stepInput, completedSteps)` has to become `missingName(inputMap, stepInput, earlierSteps)`. Whichever lands second makes that change. No present test fails without it, so it has to be checked by reading.
- PR 1331 needs changes together with PR 1315: it merges without a conflict, but two tests in `solution-step-basis.test.ts` fail and the npm-only audit in `repo-health-check` is skipped. `package_json`, `requirements_txt`, `licenses` and `endpoint_description` have to be sorted into something to check or a setting, and the list of steps that mix an earlier result with another value has to be updated. Whichever lands second does that and adds a test for an npm-only repository. Its bundles pass the new group rule.
- PR 1343, PR 1340 and PR 1353 merge without a conflict and need no change. Gates look at a whole group after it has finished, so they keep the live results.

## Evidence
`archive/receipts/2026-12-24-test-run-bundle-step-order*.json`: the new tests on the old code (4 of 8 fail, three times out of three), ten runs of the test that failed now and then, and the related files. `…-review-1-before.json` holds the four cases added after review, failing on the old gate and on an executor that reads the live results for what an answer rests on; `…-review-1.json` holds the related files.
