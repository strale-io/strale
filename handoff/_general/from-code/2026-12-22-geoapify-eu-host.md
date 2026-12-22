Intent: move address-geocode and address-validate to Geoapify's EU endpoint, approved by Petter on 2026-12-22 at 16:56 CET.

## What changed
- `apps/api/src/capabilities/lib/geoapify.ts`: `GEOAPIFY_SEARCH_URL` is now `https://api-eu.geoapify.com/v1/geocode/search`. Geoapify's own page (https://www.geoapify.com/maps-geocoding-routing-apis-gdpr-compliant-application/) names this host as its "EU-focused service-processing configuration", and says the same key, path and parameters "generally continue to apply".
- `apps/api/src/lib/vendor-terms.data.json`: Geoapify's host is `api-eu.geoapify.com`, with a finding that records the approval and the limit.
- `apps/api/src/capabilities/address-geoapify.test.ts`: the expected host is updated.

Attribution, the key-unset refusal, timeouts, the body limit and the unbilled failure paths are unchanged.

## Limit (do not overstate)
The page says the endpoint covers processing inside Geoapify's service boundary and does not control the Internet route. Strale's API runs on Railway US East, so this is **not** end-to-end EU residency.

## Checks
- A keyless GET to the EU host answered 401 from BunnyCDN DE1, which costs nothing.
- Offline tests: address-geoapify, address-geocode input forms, vendor-terms, tos-blocklist, offline-contract and upstream-replay-contract pass.
- claims, env and vendors checks pass.

## After deploy
In Railway HTTP or logs, look for an address call that succeeds without an error. If none arrives, make at most one free call from a free-tier path; both tools are paid (EUR 0.02 and 0.03), so the free path may not exist, and then wait for organic traffic. A 401 or 403 from the EU host would mean the key does not work there: revert the URL constant.
