Intent: remove the public Nominatim path from address-geocode and address-validate now that GEOAPIFY_API_KEY is set in Railway (DQ-49), so neither tool can resell Nominatim results again.

Branch `claude/geoapify-only-address-tools`, cut from origin/main 7ab2a24d. No PR opened yet: the master session opens it after an independent review.

What changed
- Both executors call Geoapify only. The Nominatim fetch path, its one-per-second throttle, the relaxed-query retry (Nominatim-only) and the old cache key are gone. `requireGeoapifyKey()` in `capabilities/lib/geoapify.ts` throws "Address lookups are unavailable: GEOAPIFY_API_KEY is not configured on this server." before any fetch or cache read when the key is unset or blank. The failure taxonomy reads that as `config` (our fault) and `outcomeFromError` as unbilled.
- The geocode cache key is now `geoapify:<normalized address>`, and a hit is served only if its `source` is Geoapify. A Nominatim entry under the old bare key, or under the new key, is never served. The cache is in-process, so a deploy clears it anyway; the source check is the second guard.
- Manifests: `data_source` "Geoapify (OpenStreetMap and open address data)", `upstream_vendor: geoapify`, `known_rate_limit` 3,000 a day (Geoapify free plan). Limitations rewritten: daily and per-second limits shared by both tools, and match quality coming from Geoapify's ranking. These reach production through the boot-time manifest text sync (`lib/manifest-text-sync.ts`), which writes `data_source` and limitations for capabilities that are not report-only. Both tools qualify, so no startup-migration block is needed (#1203 changed the same text without one).
- `free-upstreams.ts` labels now read Geoapify. vendor-terms: the Nominatim record has `capabilities: []`, its policy quote was re-read from the page today (HTTP 200), and `nominatim.openstreetmap.org` is in `PROHIBITED_UPSTREAM_HOSTS`. vendors.yaml: osm-nominatim is retired as of 2026-12-22, and VENDORS.md was regenerated.
- env-manifest: GEOAPIFY_API_KEY is `required_in: [production]`. `set_in` is now `[railway]` as well, because `env:check` refuses `required_in: production` with `set_in: none`. Another PR makes the same change, so expect an identical-line overlap there.
- Upstream replay fixtures: the two Nominatim recordings were deleted, and `MIN_RECORDED` went from 32 to 30, with the reason in the test and in the fixtures README. Re-recording on Geoapify needs a live key and a recorder that redacts the `apiKey` query parameter; raise the floor back to 32 then.
- The refusal pattern "Address lookups are limited to about one per second" stays in `capability-refusal.ts`, so stored refusals from that throttle still read as refusals.

Still open
- No live Geoapify call was verified from this session (no production access). After deploy: one `address-geocode` and one `address-validate` call, checking Geoapify provenance and the `attribution` field.
- Geoapify's vendor-terms resale verdict (`unverified` to `permitted`), the geoapify vendors.yaml state (`evaluating` to `active`) and closing DQ-49 were left to the PR that records Petter's acceptance.
- Neither tool has a `dependency-manifest.ts` provider entry with `credentialsRequired`, so an unset key is refused at execution (unbilled), not before payment. Adding one would also add health probes.
- `quota_cap` 240 and `cost_class` free_quota in the DB were left as they are (not text-synced; 240 is still under the 3,000-a-day ceiling).
