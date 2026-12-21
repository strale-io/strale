Intent: build the us-carrier-check capability (US motor carrier verdict from FMCSA open data) under DEC-20261221-B, on branch claude/us-carrier-check. No PR opened: the master session reviews, opens and merges.

# us-carrier-check — 2026-12-21

## What was built

- **Executor** `apps/api/src/capabilities/us-carrier-check.ts`. It makes keyless per-call reads of FMCSA open data on data.transportation.gov (DEC-20261023-A, preferred lane):
  - Company Census File `az4n-8mr2`;
  - Motus operating authority `inys-ebih`, falling back to `b7hi-urve` only when `inys-ebih` has no row;
  - Out of Service Orders `p2mt-9ige`.

  The frozen legacy datasets (`6eyk-hxee` and the rest) are not read.
- **Manifest** `manifests/us-carrier-check.yaml`:
  - company-data category, price €0.05, free_unlimited upstream;
  - algorithmic, live-fetch, data_lookup;
  - preferred / direct_api.
  - It has no visible or x402 fields, following officer-pep-screen (dark launch per DEC-20260812-A).
- **Free upstream:** `FREE_UPSTREAMS` now lists `us-carrier-check`.
- **Tests:** `apps/api/src/capabilities/us-carrier-check.test.ts`, using recorded rows and no network.

## Verdict rules (as built)

- **exists** is true when the USDOT number is in the census, the authority data or the out-of-service data. An unknown number is `exists: false`, an answer and not an error.
- **active** means census status A and no out-of-service order in force. It is null when there is no census row yet.
- **Changed after review (5cb1b436 and the commit after it):** a "Mexico Domiciled Private Motor Carrier" authority is its own class, `private_carrier`, and never counts as for-hire: an active one gives `may_haul: null`, `for_hire_authority: none_active` and a reason saying it covers the carrier's own goods only. When an order is in force beside an active carrier authority, a reason says the sources disagree and to confirm with FMCSA. A docket lookup throws `UpstreamUnavailableError` when Motus found nothing and a Motus leg failed, instead of falling back to the census. A negative USDOT number, as a number or a string, is refused.
- **may_haul** means an *active motor-carrier* authority and no order in force.
  - This narrows the brief's "≥1 active Motus authority". A broker or freight-forwarder authority only lets the holder arrange transport, so broker-only gives `false` with a reason (`for_hire_authority: broker_or_forwarder_only`).
  - Private, exempt and intrastate-only carriers with no authority get `may_haul: null` and a reason saying FMCSA authority is not needed for them.
  - A census-classified interstate for-hire carrier with no authority on file gets `false`.
- **An order is in force** while its `rescind_date` is empty. An order in force overrides census-active and active authority; this is the RR TRUCKING 3071582 case.
- **Lookups by docket and name:**
  - An MC/MX/FF docket resolves through Motus, or the census when Motus has nothing and every Motus leg answered, to one verdict. When the docket maps to several USDOT numbers, the result is candidates.
  - A company name always returns candidates, never a verdict.
- **Personal data:** the census `$select` is an allow-list, so officer names, e-mail, phone, cell phone, fax and street address are never requested or returned. A sole trader's legal name is returned as published.
- **Upstream failures:** every leg the verdict reads must answer. Otherwise the call throws `UpstreamUnavailableError`, which is unbilled. A 429 from the shared keyless pool is retryable.

## Evidence

- Tests after the review fixes: `archive/receipts/2026-12-21-test-run-us-carrier-check-review-fixes.json`. The earlier receipt below is from before them.
- Tests: `archive/receipts/2026-12-21-test-run-us-carrier-check.json` covers the executor tests and the free-upstreams test. A mutation check also ran: when out-of-service orders are ignored, or a phone field is let through, the OOS and PII tests fail.
- Checks, offline structure validation and the live known answer: `archive/receipts/2026-12-21-check-us-carrier-check-onboarding.json`. The live run used USDOT 239039 (FedEx Freight), made 4 upstream calls and took 299 ms. It returned:
  - exists true, active true, may_haul true;
  - MC121805 motor carrier and broker authority, both Active;
  - no orders;
  - census data as of 2026-12-19 07:22 Swedish time. The census trails the authority data by about two days, as the manifest's freshness limitation says.

## Not done, and why

- `scripts/validate-capability.ts` and `scripts/onboard.ts --dry-run` both need a database. The first needs `DATABASE_URL`; the dry run asks for a production write credential. No database was used in this session. The DB-free gates (`validateManifest`, `validateCapabilitySchema`, `validateCapabilityStructure`) pass on the manifest.
- `checkReadiness`, the smoke test and `onboard.ts --discover` still have to run where a database is available, before the row exists in production.
- No dependency-manifest provider or `config/vendors.yaml` row was added, matching other free open-data capabilities. Add one if a health probe for data.transportation.gov is wanted.
- No reference-data row: the capability reads live datasets and holds no hard-coded data.
- No sweep-denylist entry: there is no per-call cost.
- DEC-20261221-B is cited by id only. Its record (`docs/strategy/2026-12-21-founder-approvals.md`) is on branch `claude/trusting-goldberg-cjgehu`, not yet on main.
