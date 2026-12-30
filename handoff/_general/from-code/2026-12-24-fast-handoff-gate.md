Intent: make the handoff gate and the project context check fast enough not to hold up every commit, push and session stop.

- `scripts/handoff/handoff-check.mjs`: `surveyBranches` settles most branches in four git calls. Before, each of about 170 branches cost a `git rev-list` and a `git cherry`. A branch is ruled out only when one of its commits changes a set of paths that no commit on main changes; every other branch still goes to `git cherry`.
- `scripts/git-blobs.mjs`: reads many committed files through one `git cat-file --batch`. The decision-record and M2 register checks use it instead of one `git show` per file.
- Measured in a cloud container with 173 branches: pre-push gate 26.9 s to 1.3 s, `check-project-context.mjs --json` 33.9 s to 5.1 s, output identical to main's in both.
- Next: nothing owed. The gate's rules and messages are unchanged.
