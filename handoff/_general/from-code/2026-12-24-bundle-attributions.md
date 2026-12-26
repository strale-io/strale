Intent: a bundle's answer carries the source notices its steps owe.

A single call returns its tool's `provenance`, and with it the notice the source's licence asks for. A bundle returned each step's output only, so the notices were lost.

**Now:** a bundle answers with `provenance: { source, fetched_at, attributions: [{ tool, attribution, license?, license_url? }] }`.

- Wallet: `result.provenance`, which is also what the hosted MCP server and the published clients pass on. x402 v1 and v2: `_meta.provenance`, as for a single tool. A2A runs no bundles.
- It is stored in `transactions.provenance` (null for bundles until now), so an idempotent replay, an x402 replay and `GET /v1/transactions/{id}` return it. Runs stored before this change have none.
- Each notice appears once per tool, in the bundle's step order, and only for a result the bundle shows: not for a failed or withheld step, and for a tool that ran twice only the last run's. A bundle whose steps owe none has no `provenance`, as before.
- `source` and `fetched_at` are there because the published Python client reads both from any provenance it finds. `fetched_at` is the oldest of the credited steps, or the time of the run when none of them gives one.
- The execution receipt ignores a bundle's `provenance`: read as one source it would claim a live fetch for the whole answer. A test pins that the receipt's digest does not change.
- Steps, charge, stored inputs and existing fields are unchanged. No migration.

**Code:** `apps/api/src/lib/source-notices.ts` (reads `attribution`, `data_attribution` and `tier_2_attribution`; a `license` that stands alone, as in `breach-exposure-check`; and the same keys inside `signals[].provenance`, as in `invoice-counterparty-check`), four small places in `solution-executor.ts`, and the two routes.

**Order:** this lands before pull requests 1347 (GLEIF's notice from `bank-bic-lookup`) and 1358 (the Austrian and Belgian central banks' credits). Both rely on it for the invoice bundles.

**Not covered:** a tool that states its notice in its output is already returned with the steps. A tool that states no notice in `provenance` adds none here either. `company-status` is one: it keeps no notice from the registers it calls, so a single call lacks it too. It is in no bundle.

**After deploy:** run one bundle with a register step and check that `result.provenance.attributions` is there, then repeat it with the same idempotency key.

Receipts: `archive/receipts/2026-12-24-test-run-bundle-attributions-old-code.json` (the first route tests on main's code, 8 of 11 fail), `archive/receipts/2026-12-24-test-run-bundle-attributions-2-old-code.json` (the review's tests on the code of 74472dbc, 3 fail) and `archive/receipts/2026-12-24-test-run-bundle-attributions-2.json` (this branch, all pass).
