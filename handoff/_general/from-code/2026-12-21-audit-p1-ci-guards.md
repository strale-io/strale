Intent: audit Phase 1 item 1.5 — make CI fail when a shipped thing is broken (package tests, release gate, web shape check, test-file typecheck).

## What changed
- `ci.yml`: new `packages` job. Runs sdk-typescript, mcp-server, langchain (TS) tests and sdk-python, crewai-strale, composio-strale (pytest). Always reports; its steps run only when `packages/`, the lockfile or this workflow changed (always on main / merge queue). Safe to make required.
- `release-npm.yml`: typecheck + tests before publish; refuses a deprecated/private package; `semantic-kernel-strale` removed from dispatch options.
- `semantic-kernel-strale`: `"private": true`; dropped from root `typecheck`.
- `check-shape-contracts.mjs`: now compares `apps/api/.../audit.ts` with `apps/web/src/lib/audit-record.ts`. Missing file = failure, not a skip. `audit-shape-contract.yml` lost its private-repo checkout; weekly-drift no longer passes the old path.
- `tsconfig.test.json` + `scripts/check-test-typecheck.mjs` + `test-typecheck-baseline.json`: slice 1 (`src/lib` tests + test helpers), 40 errors baselined across 21 files; can only shrink.

## Evidence
Receipt: archive/receipts/2026-12-21-test-run-audit-p1-ci-guards.json. Fail-before/pass-after: shape check exit 1 with a field removed from web, 0 restored; test-typecheck exit 1 with one added type error, 0 restored.

## Not verified
- New CI jobs have not run on GitHub until the PR's CI finishes (PR body links the runs).
- Slices beyond `src/lib` still unenforced (139 errors elsewhere).
- Release workflow changes only exercised by reading and local snippet runs; no publish was run.

## Next steps (Petter / master)
- Petter: add `web` and `packages` as required checks (branch protection).
- Tags strale-mcp@0.2.11–0.2.13 are missing; back-filling is not done here.
- Phase 2: API publishes a site-facts JSON so `apps/web` stops regex-reading API source.
