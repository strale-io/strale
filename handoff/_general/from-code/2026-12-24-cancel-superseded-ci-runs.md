# CI cancels the run on a pull request's previous commit

In 18 to 24 December, 157 of 754 pull request runs were still going when a newer
commit replaced them. They used 1,835 runner minutes after that point. `ci.yml`
now has a `concurrency` group per pull request. Runs on main and in the merge
queue are never cancelled.
