Intent: make this repository quicker for a new coding agent to find its way in, and measure whether it worked.

# Agent ergonomics (2026-12-27)

Fresh agents (Sonnet) were given the same tasks before and after: find a feature, trace a call,
place a new job, change a price, and so on. They nearly always got the answer right on `main`
already, so the changes aim at what they named as misleading or slow:

- Searches returned mostly stored test output from `archive/receipts/`: `.ignore` hides it from ripgrep.
- Nothing in `AGENTS.md` said that a live price is in the database, not in the manifest.
- `npm run typecheck` failed on a fresh checkout until the TypeScript SDK was built.
- `npm run migrations:check -- --update` rewrote lines it should not touch.
- Comments named a function and a hosting state that no longer exist, and credited a job with failing stuck calls, which it does not do.

The last three are pull requests of their own, labelled AGENT ERGONOMICS.

Tried and dropped: a page saying which API file does what (this branch's first commits). On two
tasks it was not written for, agents with the page were no faster than agents without it.
