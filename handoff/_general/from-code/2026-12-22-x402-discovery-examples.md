Intent: get CDP Bazaar to index more of the x402 inventory (branch `claude/x402-discovery-examples`, draft PR).

## What landed

- Five x402 POST tools now publish an input example, so their 402 challenge carries `extensions.bazaar` with `info.input.body`: cve-details, eth-address-validate, prompt-optimize (rows in `REVIEWED_PUBLIC_INPUT_EXAMPLES`, `apps/api/src/lib/x402-discovery-metadata.ts`), code-convert and structured-scrape (placeholder `health_check_input` replaced in `manifests/`). POST tools without an extension: 24 of 44 before, 19 after. All 19 left are deliberate exclusions (14 `processes_personal_data`, 5 compliance).
- `@x402/core` and `@x402/extensions` 2.10.0 -> 2.35.0. The facilitator client's new 90 s default deadline is pinned to 120 s (`FACILITATOR_TIMEOUT_MS` = `SETTLE_TIMEOUT_MS`) in `getFacilitator`.
- No migration block, no DB write.

## Solutions: finding, nothing changed

Read from `apps/api/src/db/solution-catalogue.ts`, `kyb-solution-builders.ts` and the seed scripts, and cross-checked against the slugs in the public `GET /x402/catalog` (88 solutions; 85 are defined in code, the other three are kyb-essentials-sg, kyb-complete-sg and invoice-verify-sg, live but no longer in the builders, and compliance-category so withheld regardless): every solution defined in code has an `example_input`, and it validates against its own input schema. None is withheld for a missing example. 3 publish; 74 are withheld by a component flagged `processes_personal_data`, 8 by a compliance or screening component (KYB families, company-data registries, whois-lookup, email-validate, iban-validate, pii-redact, sanctions-check, domain-reputation). These are deliberate, so step 2 of the brief had nothing to do. A guard test now pins "no listed catalogue solution lacks an example".

Eight solutions are blocked by exactly one component flag: email-audit and website-health (email-deliverability-check, `processes_personal_data`), web-extract-clean (pii-redact), competitor-snapshot (social-profile-check), gdpr-audit (gdpr-website-check, compliance), defi-protocol-risk and web3-protocol-health (domain-reputation, category `compliance`), payment-validate and sepa-readiness (iban-validate, and their own IBAN example). Whether those flags are right is a separate privacy review, not done here.

## Next

- After merge and deploy: unpaid `POST /x402/v2/cve-details` (and the other four) with `{}` must show `extensions.bazaar.info.input.body`; watch the facilitator's `[x402] extension responses:` log line, which 2.35 prints when CDP returns an EXTENSION-RESPONSES header.
- 147 of 227 GET tools publish no query example (49 placeholder health inputs, 7 missing). Their challenge still carries the extension without `queryParams`; a placeholder-cleanup batch could add more.

Receipt: `archive/receipts/2026-12-22-test-run-x402-discovery-examples.json`.
