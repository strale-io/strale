Intent: put more of the listed web and developer tools on x402 (item 8 of the 2026-12-22 research triage, research PR #1232 §7.1).

## What happened

- Of the 72 tools listed in the web and developer groups, 70 are already on x402. The other two, `diff-review` (10 cents) and `workflow-security-audit` (3 cents), were listed on 2026-04-11 and never put on the rail. No block or decision names them.
- Startup block 0176 opens x402 for exactly those two slugs. It runs once and is ledgered as M115.
- Before it writes, the block re-checks the live row: visible, active, marketplace eligible, lifecycle in `X402_PAYABLE_LIFECYCLE_STATES`, no deactivation reason, not free tier, no personal data, `data_lookup`, and on the sync path.
- A row that fails any of those checks is left alone and is not retried on a later boot.
- The block writes one `capability_promotion` / `x402_opened` event per opened slug. That event is not a listing event, so it does not reset the quality-floor window.
- The block never closes x402 on anything.
- The research note's figure of "56 missing" is mostly tools that are dark, in excluded groups, free tier or deactivated. The PR body has the full list with a reason for each.

## Evidence

- Tests: `archive/receipts/2026-12-22-test-run-x402-enable-web-dev-tools.json`, 15 files, 574 passed, 0 failed. The run includes a real-Postgres PGlite test of the block.
- Mutation check: deleting the visible, personal-data and latency guards fails 3 PGlite cases.
- `npm run migrations:check` passes, and the `apps/api` typecheck is clean.

## After deploy

1. Run `curl -s https://api.strale.io/x402/catalog | jq -r '.capabilities[].slug' | grep -E '^(diff-review|workflow-security-audit)$'`. It should print both slugs.
   - The gateway cache refreshes within its TTL.
   - If a slug is missing, read the Railway log line for `0176_x402EnableWebDevTools`: the outcome names each skipped slug.
2. Production DB check (an operator with DB access): `SELECT slug, x402_enabled FROM capabilities WHERE slug IN ('diff-review','workflow-security-audit')`.

## Left open

- **Bazaar examples are missing for both tools.** Their input examples are withheld by the privacy screen as false positives: `@@` reads as an email address and YAML as a personal name. Neither tool has an output example. This belongs to the discovery-examples builder (`claude/x402-discovery-examples`).
- **Dark web and dev tools need a listing decision before x402.** Block 0099's CHECK forbids putting an invisible row on x402. The tools are `secure-random`, `cert-transparency-search`, `google-news-search`, `serp-related-questions` and `package-docs`. `email-pattern-discover` is also dark, but it processes personal data and stays off x402.
- **Anthropic vendor terms are recorded as "unknown".** `config/vendors.yaml` has no `vendor-terms.ts` record. `diff-review` resells model output the way the other 74 AI-generated tools on x402 already do.
