Intent: record that Petter set GEOAPIFY_API_KEY and COBALT_API_KEY in Railway on 2026-12-22, which accepts both vendors' written resale permissions.

- Petter's words are archived in docs/operations/vendor-permissions/2026-12-22-geoapify-cobalt-acceptance.md.
- Production (from the Railway deploy list and logs): Petter's Railway deploy at 13:43 CET (commit 7ab2a24d) booted with both keys. Block 0170 logged "COBALT_API_KEY set; listed us-company-data-cobalt (1 first listing)"; the catalogue lists it at 250 cents and x402 at $2.70.
- `vendor-terms.data.json`: Geoapify and Cobalt move from `unverified` to `permitted`, basis `written_permission`, accepted_by petter on 2026-12-22, with evidence at docs/operations/vendor-permissions/2026-12-22-geoapify.md and 2026-04-21-cobalt.md.
- `config/vendors.yaml`: redistribution for both is now verified, outcome conditional; VENDORS.md regenerated.
- `config/env-manifest.yaml`: both keys `set_in: railway`.
- DECISION-QUEUE: DQ-50 closed; DQ-49 stays open for item 3 only (Privacy page processor line, Petter's call).
- Not yet verified: a live call on each. Neither tool has had a call since the restart. The address tools write no log line naming their upstream, and Cobalt's no-credit test parameter isn't confirmed from public docs (the CLI shows `--test complete`; the raw API name is unconfirmed). A refused key fails the call unbilled; the Cobalt cap slot is released on 401/403.
- Follow-up in flight: branch claude/geoapify-only-address-tools removes the Nominatim path (DQ-49). The Nominatim vendor row in config/vendors.yaml moves to retired, and Geoapify's lifecycle to active, once a live Geoapify call is verified.
