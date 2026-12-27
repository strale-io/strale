# apps/api: which file does what

For finding the right file, not for rules: those are in `AGENTS.md`. Paths are under
`apps/api/src/` unless they start at the repository root. `npm run instructions:check`
fails when a path named here does not exist. Trust the code over this page, and fix the page.

## A call, from request to charge

| Step | File |
|---|---|
| Routes, middleware, allowed browser origins | `app.ts`; boot order in `index.ts` |
| `POST /v1/do`: checks, choice of tool and payment | `routes/do.ts` |
| Running and charging one tool | `lib/do/dispatch.ts`: `executeSync` (wallet), `executeAsync` (wallet, answers 202), `executeFreeTierAuthenticated` (free tool, with key), `executeFreeTier` (no account: free tools **and** x402 payments on `/v1/do`) |
| Same-key replays, the account's hourly spend sum | `lib/do/idempotency.ts` |
| `POST /v1/do/batch` | `routes/do-batch.ts`, `lib/do/batch.ts` |
| Bundles ("solutions"), also when named in `/v1/do` | `routes/solution-execute.ts`; the steps run in `lib/solution-executor.ts` |
| `/x402/*` | `routes/x402-gateway-v2.ts`; price conversion and settlement in `lib/x402-gateway.ts` |
| Hosted MCP, A2A | `routes/mcp.ts` (tools come from `packages/mcp-server/src/tools.ts`), `routes/a2a.ts` |
| Paid monitors | `lib/monitors/dispatch.ts` sends each run through `routes/do.ts` in-process |
| Did it work, and may we charge | `lib/execution-outcome.ts` |
| Balance changes, held money | `lib/wallet-service.ts`, `lib/wallet-reservations.ts` |
| Money left behind by a restart | `jobs/reservation-reconciler.ts` (wallet), `jobs/settlement-reconciler.ts` (x402) |
| Free calls without a key | `lib/free-tier-allowance.ts`; the number is in `lib/platform-facts.ts` |

Each of these builds its answer by hand. A new field in the answer means changing all of them,
the replays, `openapi.ts` and the SDKs in `packages/`.

## Where a fact lives

| Fact | Source of truth | How a change goes live |
|---|---|---|
| A live tool's price, free status, on or off sale | the database (`lib/capability-field-authority.ts` says which side owns each column) | a new startup migration. The manifest is read only when the tool is first added; change it too. Example: `startup-migrations/blocks/0193-reprice-pep-check.ts` |
| A tool's name, description, schemas, limitations | `manifests/<slug>.yaml` | copied to the database after each deploy by `lib/manifest-text-sync.ts`, **except** compliance and screening tools (`lib/manifest-publication-policy.ts`): those need Petter's yes and a migration |
| x402 price | worked out from the price in cents on every request | nothing to change |
| The website | built from the live API | at its next build, once a day |
| Bundles | the database; first definitions in `db/solution-catalogue.ts` and `db/kyb-solution-builders.ts` | a new startup migration, and the definition |
| Database changes | `startup-migrations/blocks/` | steps in the header of `lib/startup-migrations.ts` |

## Work that runs by itself

| What | File |
|---|---|
| Jobs with a period of an hour or more | `jobs/`, registered with `lib/job-coordinator.ts`. A new one goes in `jobs/migrated-jobs.ts` (the full list, despite its name), `index.ts` and `lib/job-watch-contract.json` |
| Scheduled tests of the tools | `jobs/test-scheduler.ts`, `lib/test-runner.ts`. They never take a tool off sale |
| Off sale because customers' calls fail, and back on | `jobs/quality-floor.ts`, `jobs/capability-promotion.ts` |
| Off sale because of a vendor | `lib/vendor-control-tower.ts` |
| Alert mail and digests | `lib/interrupt-sender.ts`, `lib/digest-sender.ts`, `lib/daily-digest/send.ts` (the last two both export a `sendDigestEmail`) |

## Tools

One file per tool in `capabilities/`, one manifest in `manifests/`, matched by slug in
`capabilities/auto-register.ts`. An address the caller supplies is fetched only through
`lib/safe-fetch.ts`. A failed source must throw, not answer empty (`lib/upstream-result.ts`). Vendors are listed in
`lib/dependency-manifest.ts`.
