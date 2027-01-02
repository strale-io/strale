# How we check Strale as a customer

Used by the `verify` skill, which holds the method (`.claude/skills/verify`, the same in `.agents`: a
copy of wow-core's `skills/verify` at 034f1005; change it there, then copy it again).

## Start it

- **Needs:** Linux (a cloud session), Node 22, the PostgreSQL 16 server programs
  (`/usr/lib/postgresql/16/bin`, or `--pg-bin <dir>`; no Docker), and a checkout with no `.env`
  file.
- **Commands**, from the repository root:

```sh
npm ci && (cd apps/web && npm ci)
env -i PATH="$PATH" HOME="$HOME" node scripts/verify/up.mjs      # --no-web: API only
env -i PATH="$PATH" HOME="$HOME" node scripts/verify/up.mjs --stop
```

- **Variables:** none to set. The script builds a fresh environment for the app:
  `DATABASE_URL` and `DATABASE_URL_TEST` (its own local `strale_verify_test`), `AUDIT_HMAC_SECRET`
  (random), `FRONTEND_URL`, `API_BASE_URL`, `STRALE_BASE_URL`, `PORT`, `X402_WALLET_ADDRESS`
  (`0x…dEaD`), `X402_NETWORK=base-sepolia`, `X402_FACILITATOR=legacy`,
  `X402_FACILITATOR_URL=http://127.0.0.1:9` (nothing listens there).
- **One run, one place:** `--state /tmp/strale-verify --db-port 55471 --api-port 3471
  --web-port 4471` (the defaults). The API process also takes `api-port + 1`.
- **Ready when:** the script prints "Strale is up" (about 20 s);
  `http://127.0.0.1:3471/health/ready` answers `{"status":"ok","db":"ok"}`; website on
  `http://127.0.0.1:4471`.
- **Quick look** at the main pages (`docs/verify-pages.json`, about 10 s):
  `node .claude/skills/verify/scripts/pages.mjs`.
- **Safe to write because:** the database is created by the script on 127.0.0.1; there is no
  Stripe, mail, model, Browserless or vendor key; and every Node process it starts,
  child processes and workers included, refuses connections off this machine
  (`[verify] blocked outbound: <host>` in `api.log`).
- **Stand-ins:** `edge.mjs` adds the client address Railway would add and serves the built site as
  Cloudflare Pages would (only `/audit/<id>` of `_redirects` is copied).
- **Stop and reset:** `--stop` prints "stopped" and the ports refuse. Every start makes a new
  database and site build.

## Who to be

| Test user or key | Stands for | How to get in |
|---|---|---|
| no key | a visitor, or an x402 agent | just call, or open the site |
| first customer (Åsa Öberg) | a developer paying from a wallet | sign up at `/signup`; keep the key, it has €2.00 |
| second customer | someone else | sign up again with another made-up address |

## Flows

Website steps at desktop and 390 px. Prices are in cents; an x402 price is cents × 1.08 in USD.

| Flow | What the customer wants | Start and steps | They must end up with | Runs when |
|---|---|---|---|---|
| `signup` | A key and a first answer | Front page → sign up → copy the key → "Run it" → paste one of the copied calls into a terminal → open a suggested tool. `/tools/iban-validate` → run the prefilled Swedish example. As an agent: a keyless free call, `POST /v1/signup`, then its `first_call` as given | "Balance: €2.00 in free credits." and the address used; leaving before copying the key asks first; `valid` true, country SE, bank code 500, "The call was free. Your balance is €2.00."; the copied call answers the same; the key is still on the page after opening a tool, and in no address or storage; same address again is refused | `apps/api/src/routes/auth.ts`, `apps/api/src/lib/trial-eligibility.ts`, `apps/api/src/lib/account-service.ts`, `apps/web/src/pages/signup.astro`, `apps/web/src/scripts/signup.ts`, `apps/web/src/scripts/first-call.ts`, `apps/web/src/lib/first-call.ts`, `apps/api/src/lib/first-call.ts`, `apps/web/src/scripts/try-it.ts` |
| `new-key` | A new key after losing the old one | `/signup` with a used address → **get a new key** → ask for a code. No mail is sent here, so add a code of your own: a row in `api_key_recovery_tokens` with the sha256 of the code. Enter it, then call `/v1/wallet/balance` with both keys | The same words for a known and an unknown address; the old key works until the code is used, then 401; new key 200 with the same balance; the code a second time: "That code did not work." | `apps/api/src/lib/key-recovery.ts`, `apps/api/src/routes/auth.ts`, `apps/web/src/pages/new-key.astro`, `apps/web/src/scripts/new-key.ts` |
| `pay` | Pay the stated price and no more | `POST /v1/do` `skill-gap-analyze`, required TypeScript, Postgres, Kubernetes, Go; candidate TS, PostgreSQL, K8s; `Idempotency-Key`. First with `max_price_cents` 14, then 15, then 15 again with the same key. Then call `eu-ai-act-classify` (20) until refused, and open `/topup` with the key | 14: `budget_exceeded`, balance 200; 15: match 75, missing Go, balance 185; repeat: same transaction id, `idempotency_replay`, 185; 9 classify calls pass, the 10th: 402 `insufficient_balance`, balance 5; `/topup` shows €0.05; `/v1/wallet/transactions` sums to the balance | `apps/api/src/routes/do*.ts`, `apps/api/src/lib/do/**`, `apps/api/src/lib/wallet*.ts`, `apps/api/src/routes/wallet*.ts`, `apps/web/src/pages/topup.astro`, `apps/web/src/scripts/topup.ts`, `apps/api/src/lib/auth.ts`, `apps/api/src/routes/solution-execute.ts` |
| `not-charged` | A failed call costs nothing | On the second customer's key (balance 200): `incoterms-explain` with `incoterm` "DDX"; then without `incoterm`; then "FOB" | "You were not charged.", 200; the missing field named, 200; then price 3, balance 197 | `apps/api/src/routes/do*.ts`, `apps/api/src/lib/do/**`, `apps/api/src/lib/wallet*.ts`, `apps/api/src/lib/execution-outcome.ts` |
| `find` | Find a tool and see its price | `/tools` → search "iban", "invoices", "AI act", nonsense, å ä ö (at 390, press Enter) → open a tool → Back. Open `/tools/skill-gap-analyze`. `POST /v1/suggest` "validate an IBAN". `GET /v1/capabilities` plain, with `?q=iban&fields=compact`, `?category=validation&limit=1`, `?category=payments` | 3 tools for "iban"; one flat list, best first (EU AI Act first for "AI act"); at 390 the count is in view; "No tool matches these filters."; Back keeps the search and the place; "€0.15 per successful call", "$0.162 USDC"; `iban-validate` suggested; total equals `/v1/platform/facts`; plain: every tool with its inputs, and no `total`; 3 short entries; 1 tool and `total` 44; 400 with the categories | `apps/api/src/routes/capabilities.ts`, `apps/api/src/routes/suggest.ts`, `apps/api/src/lib/suggest.ts`, `apps/api/src/lib/search/**`, `apps/web/src/pages/tools/**`, `apps/web/src/scripts/catalogue.ts`, `apps/web/src/lib/catalogue-search.ts`, `manifests/*.yaml` |
| `x402` | A price quote without an account | `POST /x402/skill-gap-analyze`, the same on `/x402/v2/`, then with a junk `X-PAYMENT`; `POST /v1/do` with no key | 402 with amount `162000` ($0.162); v2 also sends a `payment-required` header, network `eip155:84532`; junk: 402 "Payment verification failed"; no key: 402; no transaction recorded | `apps/api/src/routes/x402*.ts`, `apps/api/src/lib/x402*.ts` |
| `record` | Show what was done, and only to the owner | `GET /v1/transactions/<id>` as owner, second customer, no key. Open `meta.audit.compliance.shareable_url`; reload; change the token | Owner sees input, output, price 15; the others 404; the page shows "Compliance record" and the id; changed token: "This record could not be loaded"; `/v1/verify/<id>` says verified | `apps/api/src/routes/transactions.ts`, `apps/api/src/routes/audit.ts`, `apps/api/src/routes/verify.ts`, `apps/api/src/lib/audit*.ts`, `apps/web/src/pages/audit.astro`, `apps/web/src/scripts/audit.ts` |
| `check-a-list` | Check a spreadsheet of emails, IBANs or websites | Switched off: on your own copy only, make `CHECK_A_LIST_LIVE` 1 before the start, and 0 again after. `/check-a-list` with a key → upload a semicolon CSV of IBANs with a duplicate, a blank row and an empty cell → price → start → stop → continue → reload → download. Then more than 300 rows through `POST /v1/lists?check=iban&max_total_price_cents=` and `kill -9` the API midway; the same with two accounts' lists of four email addresses whose DNS is slow (a local stand-in preloaded after `no-outbound.mjs`), then a third account's list | (Different values − free calls left) × €0.05 as the maximum, and exactly that charged; every row answered, the duplicate twice, one transaction per value; email: the cheaper of €0.03 each after the free calls and €0.15 per 100, so six addresses on a new account cost €0.00; the third list finishes within two minutes and the killed ones after about 16, at €0.00; deleting works while calls hang and with the switch off; switched off: 404 on the page and the routes. Without the stand-in, email and website rows cannot be answered here and must cost nothing | `apps/api/src/lib/lists/**`, `apps/api/src/routes/lists.ts`, `apps/api/src/jobs/check-lists.ts`, `apps/web/src/switched-off/check-a-list.astro`, `apps/web/src/scripts/check-a-list.ts`, `apps/web/src/lib/check-a-list.ts` |
| `mcp` | The same from an MCP client | `POST /mcp`: `initialize`, `strale_search` "iban", `strale_execute` a free tool, a paid one without and with a key, `max_price_cents` 1 | Free call answers; paid without key: "Authentication required"; with key the balance drops 15; cap 1: `budget_exceeded`, balance unchanged | `apps/api/src/routes/mcp*.ts`, `packages/mcp-server/src/**` |

## Always try

- Empty form, wrong key, very long search, å ä ö, the same button twice, back and reload.
- A second customer asking for the first one's transaction.

## Cannot be checked here

- Stripe checkout, top-up and auto top-up (`/topup` "Continue to payment" answers 500), and a real
  x402 payment: a Stripe or x402 change is `blocked` here.
- Welcome and recovery emails; tools that call a vendor, registry, model or browser; Cloudflare
  redirects and headers.

## Good to know

- One client address for everyone: 3 sign-ups a minute, 5 free credit grants before a restart, 2
  requests for a new key and 10 codes per five minutes.
  `/v1/audit` and `/v1/verify` allow 10 a minute, so wait a minute after a burst of calls.
  Wallet and transaction calls: 5 a second per key.
- The catalogue is seeded from `manifests/`, with no test history, so counts and "tested" labels
  differ from production. Bundles come from the solution builders.
- The site build fails if a guide or use case names a tool that is off sale.
- Logs: `/tmp/strale-verify/api.log`, `seed.log`, `web.log`.
