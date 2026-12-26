# Checking Strale as a customer

Intent: give any agent a way to start Strale locally and do the customer's tasks before calling work done.

Added `docs/VERIFY.md` (seven flows) and `scripts/verify/` (starts a throwaway local copy). All seven
flows were run on 7525cf9 plus these files. Stripe checkout and a real x402 payment could not be run.

The `verify` skill is a copy of wow-core's `skills/verify`, and `docs/verify-pages.json` lists the pages its
quick look opens. Reviewed in pull request 1380.

Next: copy the skill again when wow-core changes it.

The seed script puts bundles on sale only after asking `lib/solution-activation.ts`, as every other path must.
