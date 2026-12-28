# The required CI check runs its parts side by side

`check` waited about 3 minutes for the image boot and then ran everything on one
runner, median 12.7 minutes. Its steps now live in two jobs that start at once:
`gates` (static checks, registers, docs-reading tests) and `api-tests` (the
apps/api suite over two runners). `check` keeps its name, because branch
protection requires it, and passes only if `classify`, `gates`, `api-tests` and
`image-boot-smoke` all passed. Every step that ran before still runs.
