Intent: Phase 1 item 1.6, recovery gaps on the money paths (x402 unknown settlements, bundle Idempotency-Key, spendable balance, x402 browser preflight).

## What changed
1. x402 unknown settlements: the reconciler now asks Base (read-only public RPC, `X402_CHAIN_RPC_URL` optional) whether the payment authorization was spent. Spent: recover the row (existing path). Expired unspent: close as failed, nothing charged. Otherwise re-check next tick; after 12 checks it escalates to a person. At most 10 chain lookups per tick. Migration block 0164 stores payer, nonce, valid-before and check counters on `x402_settlement_intents`.
2. Bundles (`/v1/solutions/:slug/execute`): Idempotency-Key now handled as on `/v1/do`: checked under the wallet lock across all rows, 409 `request_in_progress`, 400 for keys over 255, 409 when the key belongs to another call or a batch, 23505 becomes 409. A failed run keeps its key; a retry gets the original failure; run again needs a new key.
3. `GET /v1/wallet/balance` and dry_run (`/v1/do`, `/v1/do/batch`) add `available_cents` and `held_cents`; `wallet_sufficient` and `X-Credits-Remaining` on `/balance` use spendable money. Raw `balance_cents` kept.
4. x402 CORS: preflight was answered by app.ts with GET and Content-Type only. Both places now share `lib/x402-cors.ts`.

## Evidence
Receipt: archive/receipts (kind test-run, topic recovery-gaps). Fail-before recorded for items 1, 2, 3 and 4 (old code fails the new tests).

## Not verified
- No live chain call was made; the RPC is mocked in tests. A real Base RPC call from production is unverified.
- Post-capture `wallet_balance_cents` in `/v1/do` responses and batch bodies stay raw.
- Automatic x402 refund policy: not built (needs Petter).

## Next
Review the PR, merge, then check production: `\d x402_settlement_intents` shows the new columns.
