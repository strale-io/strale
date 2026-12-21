Intent: move address-geocode and address-validate off the public Nominatim instance (its usage policy forbids reselling results) onto Geoapify, built on this branch and taking effect only when GEOAPIFY_API_KEY is set.

# Geoapify for the two address tools — 2026-12-21

Branch `claude/geoapify-address-tools` (built by a subagent; the master session reviews and opens the PR).

## What was built

- `apps/api/src/capabilities/lib/geoapify.ts`: one Geoapify forward-geocoding call (`/v1/geocode/search`, `format=json`, `limit=1`, `apiKey` param, `AbortSignal.timeout(10s)`). 401/403 throw a non-retryable `UpstreamUnavailableError`, 429 and 5xx a retryable one, timeouts/network/unparseable bodies the same via `fetchUnavailable`; all unbilled. No error quotes the URL, so the key cannot leak into a message. A result without coordinates or a body without `results` is an upstream failure, never `found: false`.
- `address-geocode.ts` and `address-validate.ts`: when `GEOAPIFY_API_KEY` is set they use Geoapify and map onto the existing output shape (every field name and type kept). New optional fields: `attribution` on both ("Powered by Geoapify (https://www.geoapify.com/); © OpenStreetMap contributors (https://www.openstreetmap.org/copyright)") and `confidence` on address-geocode (Geoapify `rank.confidence`). address-validate's existing `confidence` now comes from `rank.confidence` (same 0.3 validity line). `provenance.source` is `geoapify`. Geoapify-path input checks run before the call: address under 2 characters (and, on address-validate, over 500) and a `country_code` that is not two letters or a comma-separated list of them are refused. When the key is unset nothing changes: the Nominatim code path is untouched apart from a comment saying it must be removed after the key is set.
- Field mapping notes: `place_type` is Geoapify's `result_type` mapped onto Nominatim's vocabulary where an equivalent exists (see Review fixes); `match_type` in address-validate maps building → exact, street → interpolated, else approximate; `match_relaxed` is set when Geoapify reports a coarser match (`match_by_street`/`postcode`/`city_or_disrict`/`country_or_state`) instead of from Strale's own retry loop, so the Geoapify path makes one request per call.
- Registers: `GEOAPIFY_API_KEY` row in `config/env-manifest.yaml` (no `.env.example` change: only local-required rows are written); vendor-terms records for Nominatim (`prohibited`) and Geoapify (`unverified`, DQ-49); vendors `osm-nominatim` (active, to retire) and `geoapify` (evaluating) in `config/vendors.yaml` with `docs/project/VENDORS.md` regenerated; DQ-49 (`your_call`) in `docs/company/DECISION-QUEUE.md`; OUTBOX row `geoapify-resale-confirmation` (status `draft`, follow-up 2026-12-29); both manifests' `data_source`, the rate-limit limitation and address-validate's accuracy limitation reworded to be true in both states; `output_schema`/`output_field_reliability` declare `attribution` (and geocode `confidence`) as `common`; `free-upstreams.ts` labels.
- Not changed: Privacy/Terms pages and legal text (the sub-processor question is in DQ-49 for Petter); `STATIC_FACTS.vendors` (no geocoding entry exists); manifest descriptions ("from OpenStreetMap" stays true on Geoapify); `data_access.upstream_vendor: osm-nominatim`, `known_rate_limit`, `cost_class: free_quota` and `quota_cap: 240` (all Nominatim-derived; revise in the removal follow-up); dependency-manifest PROVIDERS (Nominatim had no probe, so none was added).

## Review fixes (independent review of 0e76e74c passed, five should-fixes applied)

1. `place_type` on the Geoapify path speaks Nominatim's vocabulary: `building` → `house`, `street` → `road` (`osmPlaceType` in `lib/geoapify.ts`); city, postcode, suburb, county, state and country are spelled the same in both; amenity, district and unknown pass through. Both manifests gain the limitation "while provenance.source is Geoapify, place_type and confidence/valid come from Geoapify's ranking; exact addresses may be judged valid more often than before".
2. address-validate's Geoapify path accepts a comma-separated `country_code` list ("gb,ie", spaces and case tolerated), sent as `filter=countrycode:gb,ie`, and refuses an address over 500 characters, as address-geocode does. Both refusals run before any fetch.
3. Both manifests' `data_source` now lead with the public Nominatim instance (what production runs) and name Geoapify as the provider once `GEOAPIFY_API_KEY` is set.
4. Tests added: Geoapify 500/502/503 and timeout, abort and network errors (all unbilled and retryable), the place_type mapping, country lists, the 500-character cap. The place_type, country-list and cap tests fail against 0e76e74c; the 5xx/timeout cases guard behaviour that was already right.
5. DQ-49 no longer says "merged dark": the switch is built on this branch, takes effect only when the key is set, and the email is in Petter's Outlook Drafts for him to send.

Tests after the fixes: archive/receipts/2026-12-21-test-run-geoapify-address-tools-review-fixes.json (12 files). `npx tsc --noEmit -p apps/api`, `vendor-terms:check`, `docs:test` and `check-manifest-guaranteed-consistency --strict` pass.

## Verified

- Tests: archive/receipts/2026-12-21-test-run-geoapify-address-tools.json (new `address-geoapify.test.ts` plus the address, replay-contract, vendor-terms, free-upstreams, data-access, manifest-completeness and public-descriptions suites). The new file's Geoapify-path tests fail against the pre-change executors; its key-unset tests fail against a variant that ignores the key check.
- `npx tsc --noEmit -p apps/api` clean; `env:check`, `vendors:check`, `vendor-terms:check`, `vendor-terms:test`, `docs:test`, `programs:check`, `claims:check`, `receipts:check`, `check-manifest-guaranteed-consistency --strict`, `check-fetch-timeout-coverage --strict`, `check-cost-class-coherence`, `check-platform-facts-drift` all pass.
- Not verified: any live Geoapify call (no key in this session, by design). Geoapify's pricing and terms were read through a page-to-text fetch on 2026-12-21; the Nominatim policy page answered HTTP 503, so its clause is recorded as quoted in the brief.

## Before the key is set

1. Petter sends the Outlook draft to info@geoapify.com (OUTBOX `geoapify-resale-confirmation`); the inbox routine watches for the reply (follow-up 2026-12-29).
2. On a yes, Petter sets `GEOAPIFY_API_KEY` in Railway. A no, or a paid-plan-only yes, goes back to DQ-49.

## After the key is set

1. Verify in production with one live call to each tool: `provenance.source` is `geoapify`, `attribution` is present, coordinates are right for the known_answer inputs.
2. Follow-up PR: delete the Nominatim path and throttle, add `nominatim.openstreetmap.org` to `PROHIBITED_UPSTREAM_HOSTS` with the vendor-terms record's capabilities emptied, retire `osm-nominatim` and make `geoapify` active in `config/vendors.yaml`, set `data_source` to Geoapify alone, drop the ranking-difference limitation's "while" clause, set `upstream_vendor: geoapify`, revisit `known_rate_limit`/`quota_cap` (Geoapify free plan: 3,000 credits a day, 5 requests a second), re-record the upstream fixtures (`scripts/record-upstream.ts`) on Geoapify, and move the env row to `required_in: [production]`, `set_in: [railway]`.
