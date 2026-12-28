Intent: the tested way back for the officer-pep-screen price, €0.60 to €0.25. Not for merging unless the price has to go back.

**What it holds.** Startup block 0207 (ledger M147) sets `capabilities.price_cents` from 60 to 25 for officer-pep-screen, once, and only while it is exactly 60. The seven KYB Complete component sums follow, each 35 lower: no 131, uk 128, de 141, fr 131, at 126, es 126, gr 126. They do not go back to the frozen 195, which never matched the steps. The manifest, the bundle builder and the strale-capabilities snapshot say the same. No bundle's own price changes.

**To use it.** Only after #1314 is merged and live, since this branch contains it.
1. Merge `origin/main` into `claude/officer-pep-price-back` and push.
2. Open the pull request, get a fresh review, merge. The block runs when the API boots.
3. Check: `GET https://api.strale.io/v1/capabilities/officer-pep-screen` shows `price_cents: 25`, and `GET https://api.strale.io/v1/solutions/kyb-complete-de` shows price 250 with component sum 141. Then start the `web-daily-rebuild` workflow.

If it is merged before #1314, the price moves to 60 and back to 25 in the same boot, and #1314 then has no effect.

**Tests.** `startup-migration-0207.pglite.test.ts` and `officer-pep-price.pglite.test.ts`; receipt `archive/receipts/2026-12-28-test-run-officer-pep-price-back.json`.

**Do not use** `POST /v1/admin/reprice` for this price: it also recomputes the price of every bundle that contains the tool.
