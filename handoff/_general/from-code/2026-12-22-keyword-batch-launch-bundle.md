Intent: Items 6 and 7 of the 2026-12-22 research triage (DEC-20261220-B layer 3): a batch keyword-rank tool and a website-launch-check bundle.

What changed (draft PR on branch claude/keyword-batch-launch-bundle):
- New capability `keyword-rank-batch` (€0.20 flat; up to 10 keywords for one domain). It is a new slug because price is a column on the capabilities row and x402 quotes the same column. The ranking logic moved into `apps/api/src/capabilities/lib/keyword-rank.ts`, so the single tool and the batch tool give the same answer for the same results page. `keyword-rank-check` behaves as before; its body reads are now bounded.
- Billing is all or nothing. A call that answers every keyword is billed. If any keyword stays unanswered after one retry (429/5xx/opaque redirect), the call throws, is not billed, and names the keywords that failed. After a definite failure no new searches start. Pool of 5, 13 s budget inside the 15 s sync wall.
- External cost is recorded as 3 cents: 10 searches cost about 1.2 cents, or about 2.4 cents with a retry on every keyword.
- New solution `website-launch-check` (€0.75; its eight components sum to €0.59) in `apps/api/src/db/solution-catalogue.ts`. Step 1, uptime-check, is gated on status "down", so an unreachable site is not charged.
- Startup block 0177 (ledger M117): puts the bundle on x402 once its seeded row is active and both sibling web bundles (page-seo-check, competitor-read) are on x402. It then ledgers itself, so a later delisting is never undone.

Tests: archive/receipts/2026-12-22-test-run-keyword-batch-launch-bundle.json. The tests fail when the batch's all-or-nothing guard is removed (archive/receipts/2026-12-22-test-run-keyword-rank-batch-guard-perturbed.json) and when block 0177's sibling and ledger guards are removed (archive/receipts/2026-12-22-test-run-block-0177-guards-perturbed.json).

Needs a DB or production (not done here):
- keyword-rank-batch:
  - run `onboard.ts --discover --manifest ../../manifests/keyword-rank-batch.yaml` (live Serper call plus a DB write);
  - run `validate-capability.ts`, `checkReadiness`, and `smoke-test.ts`;
  - decide whether to list it and put it on x402.
- website-launch-check: run `seed-solutions.ts` (with `--dry-run` first). Block 0177 then flips x402 on the next boot.
- After deploy, query `solutions.x402_enabled` for website-launch-check and both siblings, plus block 0177's boot outcome.

For Petter:
- The Serper permission record says "one search per request". The batch makes up to 10 searches per request. I read this as still processed results in Strale's schema, not raw access resold. Confirm or overrule.

Follow-ups:
- Add keyword-rank-batch to the monitors allowlist at 20 cents once PR 1256 merges.
- Make uptime-check accept a bare host. Today a bare-host input fails step 1 without tripping the gate, so the call bills.
- Ledger ids: PRs 1256 and 1259 both claim M115. This PR uses M117 for block 0177.
