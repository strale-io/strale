Intent: make this repository quicker for a new coding agent to find its way in, and measure whether it worked.

# Agent ergonomics (2026-12-27)

Fresh agents (Sonnet) were given the same tasks on `main` at 0b7ccdb: find a feature, trace a
call, place a new job, change a price, and so on. They nearly always got the answer right, so the
changes aim at what they named as misleading or slow:

- Searches returned mostly stored test output from `archive/receipts/`: `.ignore` hides it from ripgrep.
- Nothing said which API file does what, or that a live price is in the database:
  `apps/api/README.md`, whose paths are checked by `npm run instructions:check`.
- `npm run typecheck` failed on a fresh checkout until the TypeScript SDK was built.
- `npm run migrations:check -- --update` rewrote lines it should not touch.
- Comments named a function and a hosting state that no longer exist, and credited a job with a refund it does not make.

The last three are pull requests of their own, labelled AGENT ERGONOMICS. Before and after figures
are in the pull requests.
