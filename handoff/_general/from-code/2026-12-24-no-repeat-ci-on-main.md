# Main no longer repeats the CI run the merge queue just finished

The merge queue tests the exact commit it puts on main. From 18 to 24 December
all 127 pushes to main carried a commit with a green merge-queue run, and CI
then ran everything again: 3,526 runner minutes. Both red runs among them were
repeats of a commit that had passed. The production deploy does not wait for
this run (Railway "wait for CI" is off on the service).

`classify` now looks up the merge-queue run for the same sha and skips the
repeat. If there is none, or the lookup fails, everything runs. The image build
still runs on main so its layer cache stays available to pull requests.
