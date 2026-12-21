Intent: Audit Phase 1 item 1.3 — paid vendor answers are shape-checked, probes tell the truth, a refused key raises an alert, and one list maps each upstream to its capabilities.

## What changed
- Dilisense (sanctions, PEP, officer PEP, adverse media) and cobalt, einsearch, sec-api answers are checked against a loose schema (`lib/vendor-answer-shape.ts`). A wrong shape throws an unbilled "Upstream unavailable" error, logs field paths only, and alerts once per vendor and capability per 6h.
- First 401/403 from a paid vendor on a real call raises a critical alert (12h cooldown), whether or not the vendor has a `vendor_accounts` row. cobalt, einsearch, sec-api and openapi now report refusals.
- Probes: 404 no longer counts healthy for dilisense, cobalt, sec-api, browserless. Kept for nta-houjin, einsearch, esortcode, which really answer 404 unauthenticated (verified with unauthenticated curl, 2026-12-21).
- Upstream map: `getManifestUpstreamSlugs()` in `dependency-manifest.ts` is the only list; `upstream-health-gate.ts`, `event-triggers.ts`, `interrupt-sender.ts` read it. VIES now gates only vat-validate. Alchemy covers all seven capabilities, contract-verify-check included.
- Block 0165 seeds `vendor_accounts` for cobalt, einsearch, sec-api, openapi (status unknown, availability monitoring). No balance adapters: none of the four has a known free status endpoint, and a paid status call is spend.
- invariant-checker: labels 6a/6b are distinct; the bare catch now logs.

## Not done / for later
- Probes cannot detect a moved path on einsearch, esortcode, nta-houjin.
- openapi 403 on data calls is not treated as a key refusal.
- The four new vendors have no `vendor_capability_dependencies` rows, so a refusal alerts and marks the row but does not suspend capabilities.

next_action: Pre-merge review and prod check that the four vendor_accounts rows exist after deploy.

## Evidence
- Fail before (base sources, new tests): archive/receipts/2026-12-21-test-run-vendor-answers-fail-before.json
- Pass after: archive/receipts/2026-12-21-test-run-vendor-answers-pass-after.json

## Follow-up (master review)
A plain-fetch vendor (cobalt, einsearch, sec-api, openapi) is now blocked only after 3 key refusals within 15 minutes (in-memory count); the first only alerts. The openapi token endpoint is alert-only, never blocks. Receipts: archive/receipts/2026-12-21-test-run-vendor-key-refusal-fail-before.json and ...-pass-after.json.
