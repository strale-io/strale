Intent: build one new paid tool, `security-identifier-lookup` (€0.02), up to a draft PR. Not merged, not onboarded, not live. It was built together with `uk-tender-search`, which was split into its own pull request after review.

## What it does

It returns the FIGI, composite FIGI and share class FIGI for an ISIN, CUSIP, SEDOL, ticker or FIGI, from OpenFIGI without a key.

## Go-live, in order

1. Merge the PR.
2. Dispatch `onboard-capability.yml` for the slug; the founder approves the run in GitHub.
3. The test harness runs it, because `cost_class` is `free_unlimited`. After a green test week the promotion job lists it. There is no listing block.
4. Check the served catalogue and one paid call.

One known live input to try (it worked at the source on 2026-12-23): `{"id_type": "isin", "identifier": "US4592001014", "exchange_code": "US"}` gives FIGI `BBG000BLNNH6` and share class `BBG001S5S399`.

## Choices to know about

- OpenFIGI's grant covers FIGI identifiers only. The answer leaves out names, tickers, exchange codes and types.
- OpenFIGI allows 25 mapping requests a minute without a key. The tool sends at most 4 in 15 seconds, counted in the database. That is about 16 calls a minute; a free key would raise the limit if demand needs it.
- The failure-replay sweep has no database, so it now grants the OpenFIGI slot, as it already did for Cobalt's monthly cap.

## Not verified

- Onboarding, the database-backed readiness check and production behaviour.
- The tool end to end against the live API. Its limit needs a database, so the live replies were read with single requests and the tests replay them.

## Evidence

- `archive/receipts/2026-12-23-test-run-security-identifier-lookup.json`: after the split and with main merged in, the tool's tests, the failure-replay sweep, the source-terms tests and the manifest data-access tests.
- `archive/receipts/2026-12-23-test-run-new-tools-tender-securities-replay-fail-before.json`: the sweep before it granted the OpenFIGI slot. Six cases failed because the tool, with no database to count in, refused before any request.
