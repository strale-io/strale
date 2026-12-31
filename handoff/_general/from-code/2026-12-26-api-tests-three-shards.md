# The API tests run on three machines

`api-tests` ran as two shards of 200 to 265 s of tests each and was the slowest
part of CI. With installs down to about 5 s, a third machine is cheap. Each
test file still runs exactly once; `scripts/ci/boot-workflow.test.mjs` fails if
a shard is left out.
