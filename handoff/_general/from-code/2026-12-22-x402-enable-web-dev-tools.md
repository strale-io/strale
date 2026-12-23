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


## Parser swap (follow-up to review round 2): no more prototype patch

The round-2 guard replaced `Array.prototype.toString` and the typed-array `toString` around the js-yaml `load`. `workflow-security-audit` now parses with `yaml` (eemeli) v2 and patches nothing.

- `parseDocument` runs with `schema: "core"` (YAML 1.2 even under `%YAML 1.1`, so `on:` stays the string "on"), `merge: true` and `resolveKnownTags: false`. Parse errors and unresolved tags are `Invalid YAML`.
- The node tree is checked before `toJS`: no list or mapping as a key (also through an alias), no repeated key, at most 100 levels, 5,000 anchors and aliases, and 10,000 nodes of `<<` expansion, and no merge of a mapping into itself.
- `uniqueKeys` is off. The library's check is quadratic and accepts `1` and `"1"` together; the tree check is linear and refuses what js-yaml refused.
- `maxAliasCount` is -1. Aliases share one object, the library's counter would refuse a step anchor reused over 100 times, and counting scans the whole document per alias. The limit of 5,000 is ours: the library resolves aliases quadratically (21,000 took 4.8 s, 10,000 took 1.4 s).
- **Behaviour differences from js-yaml:** an unquoted date stays a string (js-yaml built a Date), so it can now appear as a step name; `!!binary`, `!!set` and `!!timestamp` are refused; the new anchor and alias limit refuses inputs that were accepted before. The golden findings are unchanged.
- **Dependency:** `yaml` `^2.8.1` added to `apps/api`; the lockfile only loses its `dev` mark on 2.9.0. The Dockerfile's `deps` stage runs `npm ci --omit=dev` with `apps/api/package.json`, so it ships. That same install, run on copies of the manifests and lockfile with `--ignore-scripts`, succeeds and installs yaml 2.9.0. The Docker image itself was not built here. `js-yaml` stays; other code uses it.
- **Timings** (hostile inputs through the executor): the slowest is about 0.5 s (aliases at the limit); the others are at or under about 0.3 s.
- **Tests:** new `workflow-security-audit.yaml-parser.test.ts`, including a check that neither prototype is assigned during or after a call. Against ceb6646a, 9 of its cases fail (`archive/receipts/2026-12-22-test-run-wsa-yaml-parser-fail-before.json`). The golden, merge-bomb, hostile and alias-bomb tests pass unchanged. Pass-after, with diff-review, startup-migration and manifest suites: `archive/receipts/2026-12-22-test-run-wsa-yaml-parser.json`. `tsc --noEmit` on `apps/api` is clean.

## Review round 3 (FAIL on d2a1eb87), fixed

All in `workflow-security-audit`, which is already live on the wallet rail.

- **Event loop (high):** `yaml`'s scalar folding (`foldLines`) is quadratic in a whitespace run; 62,000 spaces took 10 to 13 s. Runs of more than 1,000 spaces or tabs are now refused before parsing. At the bound, the worst inputs measured take 0.4 to 0.9 s on the build machine. No other quadratic path turned up in the block-scalar resolver, lexer or parser across the adversarial shapes now in the tests.
- **Lone CR (high):** a comment swallowed the next line, so a trigger could vanish and the result read "low". CRLF and CR are normalised to LF after the byte cap. U+2028, U+2029 and U+0085 are unchanged: js-yaml 4.3.2 did not treat them as line breaks either.
- **Refusals counted (medium):** every refusal is now a `CapabilityRefusalError` whose message opens `'workflow' …`. A parser message that quotes a word the string classifier would read as our failure is replaced by a generic one.
- **Nits:** C0 control characters are refused; a stack overflow is reported as the depth limit; the manifest says non-standard indentation may be refused.
- Tests: `workflow-security-audit.input-limits.test.ts`. Against d2a1eb87, 34 of 55 fail (`archive/receipts/2026-12-22-test-run-wsa-input-limits-fail-before.json`). Pass-after, 15 files and 470 tests: `archive/receipts/2026-12-22-test-run-wsa-input-limits-pass-after.json`.

## Review round 5 (FAIL on 5519e0a2), fixed

It replaces what round 3 says about the 1,000-space bound and about U+2028, U+2029 and U+0085.

- **CI red (high):** the silent-catch guard could not see that `refuseYaml` throws. The catch now does `throw yamlRefusal(e)`.
- **Unicode line breaks (medium):** U+0085, U+2028 and U+2029 are refused. GitHub's parser breaks lines on them and `yaml` does not, so a comment could hide a trigger.
- **Whitespace bound:** lowered from 1,000 to 100 spaces or tabs.
- **Parse-error floods (low):** parsing now stops at the first error (`parseStrict`). It replaces the composer's `onError`, which the library's types do not expose; if a later `yaml` stops calling it, the `doc.errors` check still refuses the input, only slower.
- Receipts: `archive/receipts/2026-12-23-test-run-wsa-round5-fail-before.json` and `archive/receipts/2026-12-23-test-run-wsa-round5-pass-after.json`.

## After #1261 merged

Merged `origin/main` (93a9581a, block 0178/M118); 0176 runs before 0178 and the
ledger's `known_overlaps` carry both sides. `yaml` is pinned to 2.9.0 in
`apps/api/package.json`, because the strict parse replaces a callback the
library does not type. A second YAML document is now refused with
"'workflow' must be a single YAML document."
