Intent: Audit Phase 1, item 1.4 "One truth for descriptions" — make what we tell agents and buyers match what the API does.

## What changed
- OpenAPI: the async 202 answer of POST /v1/do now has its own schema (`DoAcceptedResponse`), built by one pure function shared with the handler; contract test added.
- /v1/pricing and the welcome text derive price range and counts from the servable catalogue instead of literals.
- 9 manifests whose example output was an error or stub now carry a real successful example; startup block 0163 overwrites the stored bad copy (guarded on failure text). New CI check `check-example-outputs.mjs` with a ratchet list of 9 pre-existing offenders.
- 9 manifests had the invalid `cost_class: paid_per_call`; now `paid_prepaid`. `check-cost-class-coherence.mjs` enforces the enum; block 0163 classifies the DB rows that have none.
- Fetch user agents name strale.io via `lib/user-agent.ts` (strale.dev before).
- website-to-company: removed the AU route (the target capability is deactivated and takes an ABN, not a name).
- `packages/strale-capabilities/capabilities.json` regenerated from the public catalogue (297 capabilities). Not published, no version bump.
- Already fixed on main: sanctions-check price in lib/do/upgrade.ts (#31).

## Evidence
Test run (11 files, 672 tests, all passing): archive/receipts/2026-12-21-test-run-descriptions.json

## Not verified
- Block 0163 SQL was tested through a recording executor, not against a real Postgres.
- Nothing checked in production yet; CI had not run when this was written.

## Next steps
- After deploy, check read-only: GET /v1/pricing price_range, /openapi.json 202 schema, capability pages for the 9 tools.
- Three files still name strale.dev in a user agent (cz-company-data, eurostat-data, linkedin-url-validate): they hold baselined silent catches; move them together with fixing those catches.
- Petter decides: publish the packaged catalogue to npm; whether to add an ABN-based AU route.
