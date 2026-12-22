Intent: put more of the listed web and developer tools on x402 (item 8 of the 2026-12-22 research triage, research PR #1232 §7.1).

## What happened

- Of the 72 tools listed in the web and developer groups, 70 are already on x402. The other two, `diff-review` (10 cents) and `workflow-security-audit` (3 cents), were listed on 2026-04-11 and never put on the rail. No block or decision names them.
- Startup block 0176 opens x402 for exactly those two slugs. It runs once and is ledgered as M116 (main's 0175 took M115; #1260 claims M117 and block 0177).
- Before it writes, the block re-checks the live row: visible, active, marketplace eligible, lifecycle in `X402_PAYABLE_LIFECYCLE_STATES`, no deactivation reason, not free tier, no personal data, `data_lookup`, and on the sync path.
- A row that fails any of those checks is left alone and is not retried on a later boot.
- The block writes one `capability_promotion` / `x402_opened` event per opened slug. That event is not a listing event, so it does not reset the quality-floor window.
- The block never closes x402 on anything.
- The research note's figure of "56 missing" is mostly tools that are dark, in excluded groups, free tier or deactivated. The PR body has the full list with a reason for each.

## Review round 1 (FAIL on e18619ab), fixed

- **workflow-security-audit alias amplification (high).** js-yaml shares aliased objects, so `steps: *S` across M jobs walked N x M steps (reviewer: 1000 x 1000, 37 KB, 6.1 s, 1.35 GB). Fix:
  - input over 64 KB is refused before parsing, as a `ResourceLimitError` refusal;
  - aliased jobs, step lists, env and permissions maps are audited once;
  - at most 2,000 steps are walked and 500 findings returned, with `truncated`, `truncation_reason` and `steps_audited` in the output.
  - While measuring, a second path turned up: the per-secret `echo.*REF` regex backtracked, and one 94 KB step took 60 s. It is now a linear pass, memoised per `run` string.
  - The reviewer's 1000 x 1000 case now takes 42 ms and 2 MB.
  - Fail-before receipt: `archive/receipts/2026-12-22-test-run-wsa-alias-bomb-fail-before.json` (7 of 11 fail unfixed). The golden findings captured from the old executor still match.
- **diff-review prompt bounds (medium).** `context` is cut to 2,000 characters and `focus` to 200, next to the diff's 12,000. `truncated_inputs` names the fields that were cut. Test: `diff-review.input-caps.test.ts`, which fails 6 of 6 unfixed.
- Both manifests now carry the new output fields and accurate limitations. The boot manifest-text sync writes the limitations to the DB. I did not run `validate-capability.ts`, which needs the DB.

## Evidence

- Tests:
  - first round: `archive/receipts/2026-12-22-test-run-x402-enable-web-dev-tools.json`;
  - after the review fixes: `archive/receipts/2026-12-22-test-run-x402-enable-web-dev-tools-review-fixes.json`, 22 files, 1668 passed, 0 failed.
  - Both runs include a real-Postgres PGlite test of the block.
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

## Review round 2 (FAIL on fb087b8f), fixed

`workflow-security-audit` is already live on the wallet rail, so these reach production with the deploy.

- **Memory bomb under 1 KB:** only strings from the YAML are interpolated, each cut to 200 characters.
- **False "low":** every detected finding is counted. 500 findings (768 KB) are returned, most severe first. Past the 2,000-step cap, `incomplete` is true and `risk_level` is `unknown` unless a critical finding was seen.
- **`on: pull_request_target` in string or list form** was never flagged; it is now.
- **Repeated work:** `uses` and `run` are analysed once each; dedupe is per role.
- **Found while fixing:** `js-yaml` joins a list used as a mapping key into one string while parsing (41 KB of input, 96 MB a key). Such keys are now refused.
- Tests: `workflow-security-audit.hostile.test.ts`, 22 cases, all failing against fb087b8f (`archive/receipts/2026-12-22-test-run-wsa-review2-fail-before.json`). Pass-after: `archive/receipts/2026-12-22-test-run-wsa-review2-pass-after.json`.
