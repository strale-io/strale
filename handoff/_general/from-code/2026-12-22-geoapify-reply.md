Intent: record Geoapify's written yes to per-call resale (DQ-49) from the 2026-12-22 morning inbox sweep.

- OUTBOX row `geoapify-resale-confirmation` closed with the reply: all three questions answered yes (per-call resale on the Free plan without a written agreement; JSON attribution field enough; 90-day retention fine).
- DQ-49 notes the reply; the remaining steps are Petter creating the free Geoapify account and setting `GEOAPIFY_API_KEY` in Railway. The switch itself is on main (#1203) and turns on when the key is set.
- After the key is set: verify a live `address-geocode` call returns Geoapify provenance and the `attribution` field, set env-manifest `set_in` to railway, and open the follow-up that removes the Nominatim path.
- Reply archived in docs/operations/vendor-permissions/2026-12-22-geoapify.md; vendor-terms Geoapify findings updated, resale stays `unverified` until Petter accepts by setting the key, then flip it to `permitted` with basis `written_permission`.
- DQ-49 item 3 (whether the Privacy page needs a Geoapify sub-processor line) is still open.
- The Geoapify follow-up scheduled task for 2026-12-29 is disabled: the reply came.
