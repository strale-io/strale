Intent: build hong-kong-company-data, a lookup in the Hong Kong Companies Registry's open data, as the founder approved on 24 December 2026.

# Hong Kong company lookup

- The approval, with the question and the answer as given, is in `docs/strategy/2026-12-24-hong-kong-register-approval.md`. It covers the liability clause of the DATA.GOV.HK terms for this one source.
- Still the founder's: merging, the personal-data label (the manifest proposes "address") and the launch.
- The register answers a search without a match and a request it does not accept with the same HTTP 400 page. A "no match" is therefore stated only after searches with a known answer got one: 21318567 (CLP Holdings, by number or by name) and, for a number, 75698252 on the list of foreign companies. If one of them leaves the register, every "no match" becomes an uncharged supplier failure, and `KNOWN` in the executor needs another company.
- The foreign list can be searched by number only. Its name search gave the 400 page for all five names tried.
- The register shows 100 companies at most for a name and does not say that it cut. A cut list is never read as complete.
- 15 live reads were made on 24 December, all that were allowed. Not tried live: a name with "&" or a dot in the search, a second hundred.

## Before launch

The database has a row for this slug from an early seed (deactivated, 80 cents, category data-extraction). `onboard.ts` skips a slug that exists, and its backfill does not write price or lifecycle. The launch needs a start-up block that sets the price to 5 cents and lists the tool. It is not part of this change.

After launch: `company-status-check` lists the countries it does not cover from the live tools. Add Hong Kong there (`EXCLUDED_COUNTRIES` in `apps/api/src/lib/company-status/routing.ts`, with its test snapshot); this source gives no company status.

Tests: `archive/receipts/2026-12-24-test-run-hong-kong-company-data.json`.

`risk-narrative-generate` says in its summary that this register gives no company status, on the model route and on the fallback: `archive/receipts/2026-12-24-test-run-hong-kong-narrative-status.json`. The Slovenian register has no status either and gets no such sentence yet.
