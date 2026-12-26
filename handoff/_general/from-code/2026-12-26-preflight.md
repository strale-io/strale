# `npm run preflight` before a push

Most failed pull request runs stop at a cheap check that nobody ran locally.
`npm run preflight` runs those side by side in about half a minute: the register
checks and source lints of the `gates` job, read from ci.yml so new ones are
included, and the ten guard tests that failed most often. It adds nothing to CI
and replaces nothing there.
